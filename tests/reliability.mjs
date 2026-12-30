import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ledger } from "../ledger.mjs";
import { today, offsetDay } from "../src/businessDate.mjs";
import {
  createDemoApi,
  DEMO_STORAGE_KEY,
  PERSONAL_KEY,
  makeBackup,
  previewBackup,
} from "../src/demo.mjs";

async function fixture() {
  const map = new Map();
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  };
  await createDemoApi(storage).request("projects");
  const data = JSON.parse(map.get(DEMO_STORAGE_KEY));
  const backup = () => makeBackup({ getItem: () => JSON.stringify(data) });
  return { storage, backup, p: data.projects[0] };
}

test("P0-01 legacy preview is read-only and restores missing construction fields", async () => {
  const { storage, p, backup } = await fixture();
  delete p.construction;
  delete p.constructionPhotos;
  const raw = await backup();
  const pending = await previewBackup(storage, raw);
  assert.equal(storage.getItem(PERSONAL_KEY), null);
  pending.restore();
  const restored = JSON.parse(storage.getItem(PERSONAL_KEY)).projects[0];
  assert.deepEqual(restored.construction.stages, []);
  assert.deepEqual(restored.constructionPhotos, {});
  assert.deepEqual(restored.entries, p.entries);
  await previewBackup(storage, await makeBackup(storage));
  p.construction = null;
  await assert.rejects(previewBackup(storage, await backup()));
});

test("P0-05 valid digest cannot excuse broken relationships or over-refunds", async () => {
  for (const breakData of [
    (p) => p.entries[1].amount++,
    (p) => (p.allocations[0].original = "missing"),
    (p) => (p.allocations[0].expense = "other"),
    (p) => (p.entries[0].state = "void"),
    (p) =>
      (p.entries[1].amount = p.allocations[0].amount = p.entries[0].amount + 1),
    (p) => (p.categories[0].parent = p.categories[0].id),
    (p) => (p.purchases[0].selected = "missing"),
    (p) => (p.plans[0].expense = "missing"),
    (p) =>
      p.construction.logs.push({
        id: "log",
        stage: "missing",
        day: "2026-01-01",
      }),
    (p) =>
      p.construction.issues.push({
        id: "broken",
        stage: "missing",
        history: [],
      }),
  ]) {
    const { storage, p, backup } = await fixture();
    const original = p.entries[0];
    p.entries.push({
      ...original,
      id: "r",
      batch: "b",
      kind: "refund",
      amount: 1,
    });
    p.allocations.push({
      expense: original.expense,
      refund: "r",
      original: original.id,
      amount: 1,
    });
    storage.setItem(PERSONAL_KEY, "untouched");
    await previewBackup(storage, await backup());
    breakData(p);
    await assert.rejects(previewBackup(storage, await backup()));
    assert.equal(storage.getItem(PERSONAL_KEY), "untouched");
  }
});

test("P0-04 private and Pages totals match with zero, unknown, overpayment, refunds", async (t) => {
  const db = ledger(":memory:");
  t.after(() => db.close());
  const { storage } = await fixture();
  const api = createDemoApi(storage);
  async function run(request) {
    const { id } = await request("projects", { name: "隔离", budget: 1000 }, 0);
    const root = "projects/" + id + "/";
    const read = () => request(root + "overview");
    const write = async (path, b) =>
      request(root + path, b, (await read()).revision);
    const categoryId = (await write("categories", { name: "测试" })).id;
    const add = (confirmed) =>
      write("expenses", { name: "费用", categoryId, confirmed });
    await add(null);
    await add(0);
    const expenseId = (await add(100)).id;
    const payment = {
      kind: "payment",
      state: "posted",
      day: "2026-01-01",
      total: 125,
      lines: [{ expenseId, amount: 125 }],
      reason: "预付",
    };
    await write("batches", payment);
    const originalId = (await read()).entries[0].id;
    await write("batches", {
      ...payment,
      kind: "refund",
      total: 10,
      lines: [
        { expenseId, amount: 10, allocations: [{ originalId, amount: 10 }] },
      ],
    });
    await write("batches", { ...payment, state: "pending" });
    const {
      netPaid,
      overpaid,
      forecast,
      outstanding,
      remaining,
      unpriced,
      incomplete,
    } = await read();
    return {
      netPaid,
      overpaid,
      forecast,
      outstanding,
      remaining,
      unpriced,
      incomplete,
    };
  }
  const local = await run((path, b, rev) =>
    b
      ? db.write("u", path, b, randomUUID(), rev)
      : db.snapshot("u", path.split("/")[1]),
  );
  assert.deepEqual(local, {
    netPaid: 115,
    overpaid: 15,
    forecast: 100,
    outstanding: 0,
    remaining: 900,
    unpriced: 1,
    incomplete: true,
  });
  assert.deepEqual(
    await run((path, b, rev) =>
      api.request(path, b, "POST", randomUUID(), rev),
    ),
    local,
  );
});

test("P0-06 project midnight and leap day independent of device zone", () => {
  assert.equal(today(new Date("2026-12-31T15:59:59Z")), "2026-12-31");
  assert.equal(today(new Date("2026-12-31T16:00:00Z")), "2027-01-01");
  assert.equal(offsetDay(1, new Date("2024-02-28T05:00:00Z")), "2024-02-29");
});

test("P0-05 completed inspection with remediation round trips, broken history rejected", async () => {
  const { storage, p } = await fixture();
  const api = createDemoApi(storage);
  const path = "projects/" + p.id + "/";
  const read = () => api.request(path + "overview");
  const change = async (body) =>
    api.request(
      path + "construction",
      body,
      "POST",
      randomUUID(),
      (await read()).revision,
    );
  const day = "2026-12-20";
  const stageId = (
    await change({ action: "stage", name: "测试", required: true, order: 1 })
  ).id;
  await change({
    action: "submit",
    stageId,
    name: "测试验收",
    day,
    items: [{ name: "检查", required: true, result: "fail", note: "待处理" }],
  });
  const id = (await read()).construction.issues[0].id;
  await change({ action: "rectify", id, day, note: "已整改" });
  await change({ action: "review", id, day, note: "已通过", result: "pass" });
  await change({
    action: "status",
    stageId,
    status: "completed",
    actualEnd: day,
  });
  const data = JSON.parse(storage.getItem(DEMO_STORAGE_KEY));
  const backup = () => makeBackup({ getItem: () => JSON.stringify(data) });
  (await previewBackup(storage, await backup())).restore();
  const saved = storage.getItem(PERSONAL_KEY);
  assert.deepEqual(JSON.parse(saved), data);
  data.projects[0].construction.issues[0].history.shift();
  await assert.rejects(previewBackup(storage, await backup()), /复验记录/);
  assert.equal(storage.getItem(PERSONAL_KEY), saved);
});
