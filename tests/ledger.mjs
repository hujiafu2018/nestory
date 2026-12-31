import test from "node:test";
import assert from "node:assert/strict";
import { ledger } from "../ledger.mjs";
import { randomUUID as uid } from "node:crypto";
import { purchaseStage } from "../progress.mjs";
function setup(t, budget = 10000000) {
  const db = ledger(":memory:");
  t.after(() => db.close());
  const p = db.write("u", "projects", { name: "test", budget }, uid()).id;
  const read = () => db.snapshot("u", p);
  const w = (t, b, key = uid(), rev = read().revision) =>
    db.write("u", "projects/" + p + "/" + t, b, key, rev);
  const categoryId = w("categories", { name: "人工" }).id;
  const data = { name: "安装", categoryId };
  const expense = (confirmed = 600000) =>
    w("expenses", { ...data, plan: 800000, confirmed }).id;
  const pay = (expenseId, total, extra = {}, ...args) =>
    w(
      "batches",
      {
        kind: "payment",
        state: "posted",
        total,
        day: "2026-11-01",
        lines: [{ expenseId, amount: total }],
        ...extra,
      },
      ...args,
    );
  const refund = (expenseId, total, originalId, extra = {}, ...args) =>
    pay(
      expenseId,
      total,
      {
        kind: "refund",
        lines: [
          {
            expenseId,
            amount: total,
            allocations: [{ originalId, amount: total }],
          },
        ],
        ...extra,
      },
      ...args,
    );
  return { db, p, read, w, data, expense, pay, refund };
}
test("T01 project isolation", (t) => {
  const { db, p } = setup(t);
  for (const f of [() => db.snapshot("z", p), () => db.proof("z", p, "x")])
    assert.throws(f, { status: 404 });
});
test("T02 empty", (t) => {
  const { read } = setup(t, null);
  assert.equal(read().remaining, null);
  assert.equal(read().entries.length, 0);
});
test("T03 leaf and cycle", (t) => {
  const { w, data } = setup(t);
  const parentId = data.categoryId;
  const child = w("categories", { name: "child", parentId }).id;
  assert.throws(() => w("expenses", data), { status: 422 });
  assert.throws(
    () => w("categories/" + parentId, { name: "loop", parentId: child }),
    { status: 422 },
  );
});
test("T04 zero", (t) => {
  const { w, data, read } = setup(t);
  const { id } = w("expenses", data);
  assert.ok(read().incomplete);
  w("expenses/" + id, { ...data, reason: "赠送", confirmed: 0 });
  assert.equal(read().unpriced, 0);
});
test("T05 stale update", (t) => {
  const { w, expense, data, read } = setup(t);
  const id = expense(),
    r = read().revision;
  w("expenses/" + id, { ...data, reason: "更新" });
  assert.throws(() => w("expenses/" + id, data, uid(), r), { status: 412 });
});
test("T06 T07 T14 deposit pending refund forecast", (t) => {
  const { pay, expense, read, refund, w } = setup(t);
  const x = expense();
  pay(x, 200000);
  assert.equal(read().outstanding, 400000);
  const id = refund(x, 50000, read().entries[0].id, { state: "pending" }).id;
  assert.equal(read().netPaid, 200000);
  w("batches/" + id + "/post", {});
  const a = read();
  assert.deepEqual(
    [a.netPaid, a.outstanding, a.remaining, a.unallocated],
    [150000, 450000, 9400000, 9200000],
  );
});
test("T08 refund conflicts", (t) => {
  const { pay, expense, read, refund } = setup(t);
  const x = expense();
  pay(x, 100000);
  const { entries, revision } = read();
  refund(x, 70000, entries[0].id);
  assert.throws(() => refund(x, 70000, entries[0].id, {}, uid(), revision), {
    status: 412,
  });
  assert.throws(() => refund(x, 70000, entries[0].id), { status: 422 });
  assert.equal(read().netPaid, 30000);
});
test("T09 T11 multiple sources and void", (t) => {
  const { pay, expense, read, w } = setup(t);
  const x = expense();
  const { id } = pay(x, 30000);
  pay(x, 50000);
  pay(x, 60000, {
    kind: "refund",
    lines: [
      {
        expenseId: x,
        amount: 60000,
        allocations: read().entries.map((e) => ({
          originalId: e.id,
          amount: 30000,
        })),
      },
    ],
  });
  assert.equal(read().netPaid, 20000);
  assert.equal(read().allocations.length, 2);
  assert.throws(() => w("batches/" + id + "/void", { reason: "撤销" }), {
    status: 422,
  });
});
test("T10 idempotency", (t) => {
  const { pay, expense, read } = setup(t);
  const x = expense();
  const send = (n) => pay(x, n, {}, "same");
  send(100);
  send(100);
  assert.throws(() => send(101), { status: 409 });
  assert.equal(read().entries.length, 1);
});
test("T12 atomic", (t) => {
  const { pay, expense, read } = setup(t);
  const x = expense(),
    y = expense();
  assert.throws(
    () =>
      pay(x, 100000, {
        lines: [
          { expenseId: x, amount: 60000 },
          { expenseId: y, amount: 39900 },
        ],
      }),
    { status: 422 },
  );
  assert.equal(read().entries.length, 0);
});
test("T13 overpayment", (t) => {
  const { pay, expense, read } = setup(t);
  const x = expense(10000),
    y = expense(10000);
  assert.throws(() => pay(x, 12000), { status: 422 });
  pay(x, 12000, { reason: "待核实" });
  pay(y, 5000);
  assert.equal(read().overpaid, 2000);
  assert.equal(read().outstanding, 5000);
});
test("T15 precision", (t) => {
  const { pay, expense, read } = setup(t);
  const x = expense();
  pay(x, 10);
  pay(x, 20);
  assert.throws(() => pay(x, 0.1), { status: 422 });
  assert.equal(read().netPaid, 30);
});
test("T16 opening and plan", (t) => {
  const { pay, expense, read, w } = setup(t);
  const x = expense();
  assert.throws(() => pay(x, 1, { kind: "opening" }), { status: 422 });
  pay(x, 1, { kind: "opening", cutoff: "2026-10-01" });
  w("plans", { expenseId: x, amount: 100, day: "2027-01-02" });
  assert.equal(read().netPaid, 1);
});
test("B02-B04 compare, select, apply, replace", (t) => {
  const { w, read, data, expense } = setup(t);
  const id = w("purchases", { name: "窗帘" }).id;
  const send = (op, b, ...rest) => w("purchases/" + id + "/" + op, b, ...rest);
  const d = { day: "2026-10-01", name: "a", mode: "direct" };
  const a = send("offers", d).id;
  const b = send("offers", {
    ...d,
    mode: "parts",
    price: 101,
    qty: "2.5",
    unit: "米",
    shipping: 10,
    install: 3,
    discount: 1,
  }).id;
  const c = send("offers", { ...d, total: 0 }).id;
  assert.deepEqual(
    read().offers.map((x) => x.total),
    [null, 265, 0],
  );
  assert.throws(() => send("select", { offer: b }), { status: 422 });
  const select = (offer) => send("select", { offer, reason: "适合" });
  const apply = (offer, total, ...rest) =>
    send(
      "apply",
      { offer, total, category: data.categoryId, reason: "核实" },
      ...rest,
    );
  assert.throws(() => select(a), /未定价不能选定/);
  assert.throws(() => apply(a, null));
  select(b);
  assert.equal(read().expenses.length, 0);
  const rev = read().revision;
  apply(b, 265, "repeat", rev);
  apply(b, 265, "repeat", rev);
  assert.throws(() => apply(b, 265, "stale", rev), { status: 412 });
  select(c);
  assert.equal(read().outstanding, 265);
  assert.throws(() => apply(b, 265));
  apply(c, 0);
  assert.deepEqual(
    [read().expenses.length, read().forecast, read().entries.length],
    [1, 0, 0],
  );
  assert.throws(() =>
    w("purchases", { name: "另一项", reference: read().expenses[0].id }),
  );
  w("purchases/" + id, { name: "新版" });
  assert.equal(read().purchases[0].selected, c);
  const x = w("purchases", { name: "其他", reference: expense() }).id;
  assert.throws(() =>
    w("purchases/" + x + "/select", { offer: b, reason: "错误" }),
  );
  const o = w("purchases/" + x + "/offers", { ...d, total: 10 }).id;
  w("purchases/" + x + "/select", { offer: o, reason: "已选" });
  assert.throws(() =>
    w("purchases/" + x + "/apply", { offer: o, total: 10, reason: "不可覆盖" }),
  );
  assert.equal(read().outstanding, 600000);
});
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("B01 upgrade legacy copy and isolate projects", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nestory-")),
    file = join(dir, "legacy.db");
  const old = new DatabaseSync(file);
  old.exec(
    readFileSync("design/Nestory/docs/schema.sql", "utf8") +
      `
 INSERT INTO projects VALUES('a','u','test',500,1),('b','u','test',100,1);
 INSERT INTO categories VALUES('a','c','test',null);
 INSERT INTO expenses(p,id,name,category,confirmed) VALUES('a','e','test','c',120);`,
  );
  old.close();
  const db = ledger(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true });
  });
  assert.equal(db.snapshot("u", "a").remaining, 380);
  assert.throws(
    () =>
      db.write(
        "u",
        "projects/b/purchases",
        { name: "x", reference: "e" },
        uid(),
        1,
      ),
    { status: 404 },
  );
  assert.equal(db.snapshot("u", "b").purchases.length, 0);
});

test("FR-PUR-05 delivery, installation, undo and unchanged ledger", (t) => {
  const { w, read, expense } = setup(t);
  const id = w("purchases", { name: "窗帘", reference: expense() }).id;
  const path = "purchases/" + id + "/";
  const offer = w(path + "offers", {
    name: "A",
    day: "2026-10-01",
    mode: "direct",
    total: 500,
  }).id;
  const move = (to, ...args) => w(path + "progress", { offer, to }, ...args);
  assert.throws(() => move("ordered"));
  w(path + "select", { offer, reason: "选定" });
  const before = read();
  assert.throws(() => move("received"));
  const key = uid();
  move("ordered", key, before.revision);
  move("ordered", key, before.revision);
  assert.equal(read().revision, before.revision + 1);
  assert.throws(() => w(path + "select", { offer, reason: "改选" }));
  assert.throws(() => move("received", uid(), before.revision));
  assert.throws(() => w(path + "progress", { offer: "wrong", to: "received" }));
  for (const to of [
    "received",
    "finished",
    "received",
    "pending",
    "installed",
    "pending",
    "received",
    "ordered",
    "selected",
  ]) {
    move(to);
    assert.equal(read().purchases[0].progress, to === "selected" ? null : to);
  }
  assert.deepEqual(read().expenses, before.expenses);
  assert.deepEqual(read().entries, before.entries);
  assert.deepEqual(read().construction, before.construction);
});

test("FR-PUR-05 old purchase database upgrades twice without changing selection", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "nestory-progress-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "test.db");
  const db = ledger(file);
  const p = db.write("u", "projects", { name: "test", budget: 1000 }, uid()).id;
  const w = (path, b) =>
    db.write(
      "u",
      "projects/" + p + "/" + path,
      b,
      uid(),
      db.snapshot("u", p).revision,
    );
  const id = w("purchases", { name: "采购" }).id;
  const offer = w("purchases/" + id + "/offers", {
    name: "A",
    day: "2026-10-01",
    mode: "direct",
    total: 0,
  }).id;
  w("purchases/" + id + "/select", { offer, reason: "测试" });
  db.close();
  const old = new DatabaseSync(file);
  old.exec("ALTER TABLE purchases DROP COLUMN progress");
  old.close();
  for (let i = 0; i < 2; i++) {
    const reopened = ledger(file);
    const row = reopened.snapshot("u", p).purchases[0];
    reopened.close();
    assert.equal(row.selected, offer);
    assert.equal(row.progress, null);
  }
});

test("PUR06 rejects unpriced selection, accepts zero, keeps ledger unchanged", (t) => {
  const { w, read, expense } = setup(t);
  const id = w("purchases", {name:"采购",reference:expense()}).id;
  const path = "purchases/"+id+"/";
  const stage = () => purchaseStage(read().purchases[0],read().offers);
  const add = (total) => w(path+"offers",{name:"方案",day:"2026-12-30",mode:"direct",total}).id;
  const unknown = add(null);
  assert.equal(stage(), "待选购");
  const before = read();
  assert.throws(() => w(path+"select", {offer:unknown,reason:"测试"}), /未定价不能选定/);
  assert.throws(() => w(path+"progress", {offer:unknown,to:"ordered"}));
  assert.equal(read().revision, before.revision);
  const zero = add(0);
  assert.equal(stage(),"比价中");
  const key = uid(), rev = read().revision;
  w(path+"select",{offer:zero,reason:"测试"},key,rev);
  w(path+"select",{offer:zero,reason:"测试"},key,rev);
  assert.equal(stage(),"已选定");
  assert.equal(read().revision,rev+1);
  assert.throws(() => w(path+"select",{offer:unknown,reason:"测试"}));
  assert.deepEqual(read().expenses,before.expenses);
  assert.deepEqual(read().entries,before.entries);
});

test("PUR06 upgrades legacy invalid selections once, retains offers and fulfilment", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir=mkdtempSync(join(tmpdir(),"nestory-price-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"test.db"), db=ledger(file);
  const p=db.write("u","projects",{name:"test",budget:1000},uid()).id;
  const w=(path,b)=>db.write("u","projects/"+p+"/"+path,b,uid(),db.snapshot("u",p).revision);
  for(const name of ["待修正","已下单"]){
    const id=w("purchases",{name}).id;
    w("purchases/"+id+"/offers",{name:"未定价",day:"2026-12-30",mode:"direct",total:null});
    w("purchases/"+id+"/offers",{name:"备选",day:"2026-12-30",mode:"direct",total:100});
  }
  const before=db.snapshot("u",p); db.close();
  const old=new DatabaseSync(file);
  old.exec("ALTER TABLE purchases DROP COLUMN price_pending");
  old.exec("update purchases set selected=(select id from offers o where o.item=purchases.id and o.total is null),reason='old'; update purchases set progress='ordered' where name='已下单'");
  old.close();
  for(let i=0;i<2;i++){
    const next=ledger(file); const v=next.snapshot("u",p);
    assert.equal(v.revision,before.revision+1);
    assert.equal(v.purchases[0].selected,null);
    assert.equal(purchaseStage(v.purchases[0],v.offers.filter(o=>o.item===v.purchases[0].id)),"待选购");
    assert.equal(v.purchases[1].progress,"ordered");
    assert.deepEqual(v.offers,before.offers);
    assert.deepEqual(v.expenses,before.expenses);
    assert.deepEqual(v.entries,before.entries);
    assert.equal(v.audit[0].reason,"未定价方案自动退回待选购");
    if(i===1){
      const row=v.purchases[1], path="projects/"+p+"/purchases/"+row.id+"/progress";
      assert.throws(()=>next.write("u",path,{offer:row.selected,to:"selected"},uid(),v.revision));
      next.write("u",path,{offer:row.selected,to:"waiting"},uid(),v.revision);
      assert.equal(next.snapshot("u",p).purchases[1].selected,null);
    }
    next.close();
  }
});
