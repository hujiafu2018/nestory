import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { stripTypeScriptTypes } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { ledger } from "../ledger.mjs";
import {
  createDemoApi,
  DEMO_STORAGE_KEY,
  PERSONAL_KEY,
  previewBackup,
  makeBackup,
} from "../src/demo.mjs";
const { analyze, compareQuotes } = await import(
  "data:text/javascript;base64," +
    Buffer.from(
      stripTypeScriptTypes(
        readFileSync(new URL("../src/insights.ts", import.meta.url), "utf8"),
      ),
    ).toString("base64")
);
test("OPT01 posted payments and refunds grouped, undated excluded and missing plan preserved", () => {
  const report = analyze(
    [
      { id: "a", category: "c", plan: null, net: 10, forecast: 10 },
      { id: "b", category: "d", plan: 0, net: 0, forecast: 24 },
    ],
    [
      { state: "posted", expense: "a", kind: "opening", amount: 20 },
      {
        state: "posted",
        expense: "a",
        kind: "refund",
        day: "2026-01-01",
        amount: 10,
      },
      {
        state: "pending",
        expense: "a",
        kind: "payment",
        day: "2026-01-01",
        amount: 100,
      },
    ],
  );
  assert.deepEqual(report.trend, [{ month: "2026-01", value: -10 }]);
  assert.deepEqual(report.groups[0], {
    id: "c",
    net: 10,
    paid: 20,
    refund: 10,
    delta: null,
  });
  assert.equal(report.groups[1].delta, 24);
  assert.equal(report.undated, 1);
});
test("OPT02 quote differences and ambiguous names do not conflate rooms or zero", () => {
  const x = { name: "灯", category: "照明", space: "A", amount: 0 };
  const r = compareQuotes(
    [x, { ...x, space: "B" }, { ...x, name: "开关" }],
    [
      { ...x, amount: 80 },
      { ...x, name: "开关" },
      { ...x, name: "开关" },
      { ...x, name: "配件" },
    ],
  );
  assert.equal(r[0].diff, 80);
  assert.deepEqual(r[1].flags, ["可能漏项"]);
  assert.equal(r[2].diff, null);
  assert.match(r[2].flags[0], /重复/);
  assert.deepEqual(r[3].flags, ["预算外"]);
  assert.equal(compareQuotes([x, x], [x])[0].diff, null);
});
const vendor = {
  kind: "供应商",
  name: "测试供应商",
  contact: "联系人",
  note: "售后记录",
};
const doc = {
  kind: "合同",
  name: "附件",
  file:
    "data:application/pdf;base64," +
    Buffer.from("%PDF-1.4\n%%EOF").toString("base64"),
};
test("OPT03 upgrade isolated old database, block foreign and manager access, idempotent attachment", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nestory-opt-"));
  const file = join(dir, "test.db");
  let db = ledger(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const p = db.write("owner", "projects", { name: "甲" }, "a").id,
    other = db.write("owner", "projects", { name: "乙" }, "b").id;
  db.close();
  const old = new DatabaseSync(file);
  old.exec("DROP TABLE project_records");
  old.close();
  db = ledger(file);
  const read = () => db.snapshot("owner", p);
  const save = (b, path = "", k = randomUUID(), v = read().revision) =>
    db.write("owner", "projects/" + p + "/records" + path, b, k, v);
  assert.deepEqual(read().records, []);
  assert.throws(() => save({ ...vendor, purchase: "missing" }));
  const id = save(vendor).id;
  save({ ...vendor, note: "更新" }, "/" + id);
  assert.equal(read().records[0].note, "更新");
  const v = read().revision;
  assert.throws(() => save({ ...doc, file: "bad" }));
  assert.equal(read().revision, v);
  const b = { ...doc, supplier: id };
  const result = save(b, "", "repeat", v);
  assert.deepEqual(save(b, "", "repeat", v), result);
  assert.ok(!JSON.stringify(read()).includes(doc.file));
  assert.equal(
    Buffer.from(db.document("owner", p, result.id).data).toString(),
    "%PDF-1.4\n%%EOF",
  );
  assert.throws(() => db.document("owner", other, result.id));
  const phone = "13900000001";
  db.saveAccount("a", phone, "salt", "hash");
  db.membership("owner", p, {
    action: "invite",
    phone,
    role: "manager",
    finance: true,
    revision: read().revision,
  });
  db.membership("a", p, { action: "accept" });
  assert.deepEqual(db.snapshot("a", p).records, []);
  assert.throws(() => db.document("a", p, result.id), { status: 403 });
  assert.throws(
    () =>
      db.write(
        "a",
        "projects/" + p + "/records",
        vendor,
        "denied",
        read().revision,
      ),
    { status: 403 },
  );
});
test("OPT03 browser record links, content and backup roundtrip", async () => {
  const m = new Map(),
    storage = {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => m.set(k, v),
    };
  const api = createDemoApi(storage);
  const id = (await api.request("projects"))[0].id;
  const root = "projects/" + id + "/";
  const read = () => api.request(root + "overview");
  const save = async (b) =>
    api.request(
      root + "records",
      b,
      "POST",
      randomUUID(),
      (await read()).revision,
    );
  const purchase = (await read()).purchases[0].id;
  const supplier = (await save({ ...vendor, purchase })).id;
  const file = (await save({ ...doc, supplier, purchase })).id;
  assert.ok(!JSON.stringify(await read()).includes(doc.file));
  m.set(PERSONAL_KEY, m.get(DEMO_STORAGE_KEY));
  const backup = await makeBackup(storage);
  m.delete(PERSONAL_KEY);
  (await previewBackup(storage, backup)).restore();
  assert.equal(createDemoApi(storage, true).document(id, file), doc.file);
});
