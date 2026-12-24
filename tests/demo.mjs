import { test } from "node:test";
import assert from "node:assert/strict";
import { createDemoApi, DEMO_STORAGE_KEY } from "../src/demo.mjs";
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
