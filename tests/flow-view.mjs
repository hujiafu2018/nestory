import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
const code = stripTypeScriptTypes(
  readFileSync(new URL("../src/flowView.ts", import.meta.url), "utf8"),
);
const {
  entryDate,
  signedAmount,
  flowAmount,
  flowTypes,
  entrySource,
  kind,
  state,
  entryDetails,
  orderEntries,
  flowSorts,
} = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);
const opening = {
  id: "a",
  kind: "opening",
  state: "posted",
  amount: 800,
  day: null,
  cutoff: "2026-12-01",
  detail_json: '{"note":"opening"}',
};
const refund = {
  ...opening,
  id: "b",
  kind: "refund",
  state: "pending",
  amount: 200,
  day: "2026-12-03",
  cutoff: null,
  detail_json: '{"reason":"refund"}',
};
const payment = {
  ...opening,
  id: "c",
  kind: "payment",
  state: "void",
  amount: 500,
  day: "2026-12-02",
  cutoff: null,
  detail_json: "broken",
};
test("补录按付款筛选，保留记录来源、状态、统计截止日及退款方向", () => {
  assert.deepEqual(
    [kind(opening), kind(refund), kind(payment)],
    ["付款", "退款", "付款"],
  );
  assert.deepEqual(
    [state(opening), state(refund), state(payment)],
    ["已入账", "待确认", "已作废"],
  );
  assert.equal(entryDate(opening), "2026-12-01");
  assert.deepEqual(flowTypes, ["付款", "退款"]);
  assert.deepEqual([opening, refund, payment].map(entrySource), [
    "历史补录", "手动登记", "手动登记",
  ]);
  assert.equal(opening.kind, "opening");
  assert.equal(opening.day, null);
  assert.equal(signedAmount(refund), 200);
  assert.equal(signedAmount(opening), -800);
  assert.equal(opening.amount, 800);
  assert.equal(refund.amount, 200);
});
test("现金流方向、币值格式与隐藏金额", () => {
  const fmt = (n) => "¥" + (n / 100).toFixed(2);
  assert.equal(flowAmount(opening, fmt, false), "−¥8.00");
  assert.equal(flowAmount(payment, fmt, false), "−¥5.00");
  assert.equal(flowAmount(refund, fmt, false), "+¥2.00");
  assert.equal(flowAmount(refund, () => "••••", true), "••••");
  assert.equal(flowAmount(opening, () => "••••", true), "••••");
});
test("流水排序与展示金额保持一致，原顺序保持不变", () => {
  const entries = [payment, opening, refund];
  assert.deepEqual(orderEntries(entries, flowSorts[0]), [
    refund,
    payment,
    opening,
  ]);
  assert.deepEqual(orderEntries(entries, flowSorts[1]), [
    opening,
    payment,
    refund,
  ]);
  assert.deepEqual(orderEntries(entries, flowSorts[2]), [
    refund,
    payment,
    opening,
  ]);
  assert.deepEqual(orderEntries(entries, flowSorts[3]), [
    opening,
    payment,
    refund,
  ]);
  assert.deepEqual(entries, [payment, opening, refund]);
});
test("流水详情保留备注及原因，异常历史内容不影响页面", () => {
  assert.equal(entryDetails(opening).note, "opening");
  assert.equal(entryDetails(refund).reason, "refund");
  assert.deepEqual(entryDetails(payment), {});
});
