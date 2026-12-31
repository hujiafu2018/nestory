import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoApi, DEMO_STORAGE_KEY } from "../src/demo.mjs";
import { purchaseStage } from "../progress.mjs";
function storage() {
  const items = new Map();
  return {
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => items.set(k, v),
  };
}
const fixture = async () => {
  const store = storage(),
    api = createDemoApi(store);
  const list = await api.request("projects");
  const path = "projects/" + list[0].id;
  const snap = () => api.request(path + "/overview");
  let n = 0;
  const write = async (subpath, body, method = "POST", key = String(++n)) =>
    api.request(path + subpath, body, method, key, (await snap()).revision);
  return { api, store, path, snap, write };
};
test("PUR06 Pages rejects empty quote and upgrades legacy selection once", async () => {
  const { store, snap, write }=await fixture();
  const id=(await write("/purchases",{name:"采购"})).id;
  const path="/purchases/"+id+"/";
  const unknown=(await write(path+"offers",{name:"待报价",day:"2026-12-30",mode:"direct",total:null})).id;
  const stage= async()=>{const v=await snap();return purchaseStage(v.purchases.find(x=>x.id===id),v.offers.filter(x=>x.item===id));};
  assert.equal(await stage(),"待选购");
  await assert.rejects(write(path+"select",{offer:unknown,reason:"测试"}),/未定价不能选定/);
  const zero=(await write(path+"offers",{name:"已报价",day:"2026-12-30",mode:"direct",total:0})).id;
  assert.equal(await stage(),"比价中");
  const saved=JSON.parse(store.getItem(DEMO_STORAGE_KEY));
  const p=saved.projects[0];
  Object.assign(p.purchases.find(x=>x.id===id),{selected:unknown,reason:"旧数据"});
  store.setItem(DEMO_STORAGE_KEY,JSON.stringify(saved));
  assert.equal(await stage(),"待选购");
  const upgraded=store.getItem(DEMO_STORAGE_KEY);
  assert.equal((await snap()).revision,p.revision+1);
  assert.equal(store.getItem(DEMO_STORAGE_KEY),upgraded);
  assert.deepEqual((await snap()).offers,p.offers);
  await write(path+"select",{offer:zero,reason:"测试"});
  assert.equal(await stage(),"已选定");
});
test("PUR06 personal opening and legacy backup preserve unpriced candidate without selection", async () => {
  const {importOpening, PERSONAL_KEY, makeBackup, previewBackup}=await import("../src/demo.mjs");
  const store=storage();
  importOpening(store,JSON.stringify({format:"nestory-opening-v1",name:"测试",day:"2026-12-30",budget:100,paid:0,spaces:[],stages:[],items:[{category:"测试",name:"采购",plan:100,payments:[],purchase:{selected:true,total:null}}]}));
  const state=JSON.parse(store.getItem(PERSONAL_KEY)),p=state.projects[0];
  assert.equal(p.purchases[0].selected,null);
  assert.equal(p.offers.length,1);
  // Simulate an authentic older backup containing the stale selection.
  Object.assign(p.purchases[0],{selected:p.offers[0].id,reason:"旧选择",price_pending:0});
  store.setItem(PERSONAL_KEY,JSON.stringify(state));
  const raw=await makeBackup(store), before=store.getItem(PERSONAL_KEY);
  const preview=await previewBackup(store,raw);
  assert.equal(store.getItem(PERSONAL_KEY),before);
  preview.restore();
  const restored=JSON.parse(store.getItem(PERSONAL_KEY)).projects[0];
  assert.equal(restored.purchases[0].selected,null);
  assert.deepEqual(restored.offers,p.offers);
  assert.deepEqual(restored.expenses,p.expenses);
  assert.equal(purchaseStage(restored.purchases[0],restored.offers),"待选购");
});
test("Pages demo automatically opens separate synthetic data; reset is local", async () => {
  const { api, store, snap, path, write } = await fixture();
  assert.deepEqual(await api.request("session"), { csrf: "pages-demo" });
  assert.equal((await snap()).name, "示例装修项目");
  assert.equal((await snap()).netPaid, 1800000);
  store.setItem("project", "real-project-id");
  await write("", { name: "新名称", budget: 8000000 }, "PUT");
  assert.equal(
    (await createDemoApi(store).request(path + "/overview")).name,
    "新名称",
  );
  api.reset();
  assert.equal((await snap()).name, "示例装修项目");
  assert.equal(store.getItem("project"), "real-project-id");
  assert.ok(store.getItem(DEMO_STORAGE_KEY));
});
test("Demo project, categories, spaces, expenses, pending/post/refund and plans", async () => {
  const { api, snap, path, write, store } = await fixture();
  const cat = await write("/categories", { name: "家电" });
  const room = await write("/spaces", { name: "书房" });
  const exp = await write("/expenses", {
    name: "书桌",
    categoryId: cat.id,
    spaceId: room.id,
    plan: 120000,
    estimate: null,
    confirmed: 100000,
  });
  const payment = {
    total: 50000,
    kind: "payment",
    state: "pending",
    day: "2026-12-24",
    lines: [{ expenseId: exp.id, amount: 50000 }],
  };
  const old = (await snap()).netPaid;
  const result = await write("/batches", payment, "POST", "fixed-payment");
  assert.deepEqual(
    await write("/batches", payment, "POST", "fixed-payment"),
    result,
  );
  await assert.rejects(
    write("/batches", { ...payment, total: 51000 }, "POST", "fixed-payment"),
    { status: 409 },
  );
  assert.equal((await snap()).netPaid, old);
  await write("/batches/" + result.id + "/post", {});
  assert.equal((await snap()).netPaid, old + 50000);
  const entry = (await snap()).entries.find((x) => x.batch === result.id);
  const refund = {
    total: 10000,
    kind: "refund",
    state: "posted",
    day: "2026-12-24",
    lines: [
      {
        expenseId: exp.id,
        amount: 10000,
        allocations: [{ originalId: entry.id, amount: 10000 }],
      },
    ],
  };
  await write("/batches", refund);
  assert.equal((await snap()).expenses.find((x) => x.id === exp.id).due, 60000);
  await assert.rejects(
    write("/batches/" + result.id + "/void", { reason: "测试" }),
    /原款已有退款/,
  );
  assert.equal((await snap()).netPaid, old + 40000);
  const plan = await write("/plans", {
    expenseId: exp.id,
    amount: 20000,
    day: "2026-12-25",
  });
  await write("/plans/" + plan.id, { done: true });
  assert.equal((await snap()).plans.find((x) => x.id === plan.id).done, 1);
  const created = await api.request(
    "projects",
    { name: "空白体验项目", budget: null },
    "POST",
    "new-project",
  );
  const empty = await api.request("projects/" + created.id + "/overview");
  assert.deepEqual(empty.expenses, []);
  assert.equal(empty.remaining, null);
  assert.equal(
    (await createDemoApi(store).request(path + "/overview")).netPaid,
    old + 40000,
  );
  await assert.rejects(
    api.request(path + "/spaces", { name: "旧版本" }, "POST", "conflict", 0),
    { status: 412 },
  );
});
test("Demo comparison, selecting an offer and applying a budget update", async () => {
  const { snap, write } = await fixture();
  const item = await write("/purchases", {
    name: "台灯",
    space: "bedroom",
    spec: "暖白光",
  });
  const first = await write("/purchases/" + item.id + "/offers", {
    name: "方案一",
    total: 8000,
    mode: "direct",
    qty: "1",
    unit: "件",
    day: "2026-12-24",
    params: "功率=5W",
  });
  const second = await write("/purchases/" + item.id + "/offers", {
    name: "方案二",
    mode: "parts",
    qty: "2",
    unit: "件",
    price: 4500,
    shipping: 500,
    install: 0,
    discount: 300,
    day: "2026-12-24",
  });
  assert.equal(
    (await snap()).offers.find((x) => x.id === second.id).total,
    9200,
  );
  const count = (await snap()).expenses.length;
  await write("/purchases/" + item.id + "/select", {
    offer: first.id,
    reason: "确认",
  });
  assert.equal((await snap()).expenses.length, count);
  await write("/purchases/" + item.id + "/apply", {
    offer: first.id,
    total: 8000,
    category: "material",
    reason: "确认费用",
  });
  const own = (await snap()).purchases.find((x) => x.id === item.id).owned;
  await write("/purchases/" + item.id + "/select", {
    offer: second.id,
    reason: "换方案",
  });
  await write("/purchases/" + item.id + "/apply", {
    offer: second.id,
    total: 9200,
    category: "material",
    reason: "更新费用",
  });
  assert.equal((await snap()).expenses.length, count + 1);
  assert.equal(
    (await snap()).expenses.find((x) => x.id === own).confirmed,
    9200,
  );
});
test("Demo receipts and proofs remain browser local", async () => {
  const { api, store, path, snap, write } = await fixture();
  const data = "data:image/png;base64,YWJj";
  const next = await write("/batches", {
    total: 1000,
    kind: "payment",
    state: "posted",
    day: "2026-12-24",
    proof: data,
    lines: [{ expenseId: "demo-work", amount: 1000 }],
  });
  assert.equal(api.proof(path.split("/")[1], next.id), data);
  assert.equal((await snap()).entries[0].proof, 1);
  assert.equal(store.getItem(DEMO_STORAGE_KEY).split(data).length, 2);
});

test("Personal opening import validates before writing and stays separate from demo", async () => {
  const {importOpening, PERSONAL_KEY} = await import("../src/demo.mjs");
  const store = storage(), demo = createDemoApi(store), local = createDemoApi(store, true);
  const input = {
    format: "nestory-opening-v1", name: "本机项目", day: "2026-01-01", budget: 900,
    paid: 400, spaces: [], items: [{
      category: "测试", name: "灯", plan: 900, confirmed: 700,
      payments: [{amount: 400}], purchase: {selected: true, total: 700}
    }],
    stages: [{name: "施工", status: "active", progress: null, logs: []}]
  };
  await assert.rejects(local.request("projects"));
  assert.throws(() => importOpening(store, JSON.stringify({...input, paid: 100})));
  assert.throws(() => importOpening(store, "{"));
  assert.equal(store.getItem(PERSONAL_KEY), null);
  importOpening(store, JSON.stringify(input));
  const saved = store.getItem(PERSONAL_KEY);
  assert.throws(() => importOpening(store, JSON.stringify(input)));
  assert.throws(() => local.reset());
  demo.reset();
  assert.equal(store.getItem(PERSONAL_KEY), saved);
  const [p] = await local.request("projects");
  const v = await local.request("projects/" + p.id + "/overview");
  assert.equal(v.outstanding, 300);
  assert.equal(v.netPaid, 400);
  assert.equal(v.offers[0].id, v.purchases[0].selected);
  assert.equal(v.purchases[0].reference, v.expenses[0].id);
  assert.equal(v.construction.stages[0].status, "active");
  assert.equal((await demo.request("projects"))[0].name, "示例装修项目");
});

test("FR-PUR-05 Pages preserves progress across reload, without financial writes", async () => {
  const { store, path, write, snap } = await fixture();
  const before = await snap();
  const base = "/purchases/demo-buy/";
  const offer = "demo-offer-a";
  await write(base + "select", { offer, reason: "测试" });
  await assert.rejects(write(base + "progress", { offer, to: "finished" }));
  for (const to of [
    "ordered",
    "received",
    "pending",
    "installed",
    "pending",
    "received",
    "finished",
  ])
    await write(base + "progress", { offer, to });
  const after = await createDemoApi(store).request(path + "/overview");
  assert.equal(after.purchases[0].progress, "finished");
  assert.deepEqual(after.expenses, before.expenses);
  assert.deepEqual(after.entries, before.entries);
});
