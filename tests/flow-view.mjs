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
test("流水类型、状态、期初截止日及退款方向", () => {
  assert.deepEqual(
    [kind(opening), kind(refund), kind(payment)],
    ["期初", "退款", "付款"],
  );
  assert.deepEqual(
    [state(opening), state(refund), state(payment)],
    ["已入账", "待确认", "已作废"],
  );
  assert.equal(entryDate(opening), "2026-12-01");
  assert.equal(signedAmount(refund), -200);
  assert.equal(refund.amount, 200);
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
    opening,
    payment,
    refund,
  ]);
  assert.deepEqual(orderEntries(entries, flowSorts[3]), [
    refund,
    payment,
    opening,
  ]);
  assert.deepEqual(entries, [payment, opening, refund]);
});
test("流水详情保留备注及原因，异常历史内容不影响页面", () => {
  assert.equal(entryDetails(opening).note, "opening");
  assert.equal(entryDetails(refund).reason, "refund");
  assert.deepEqual(entryDetails(payment), {});
});
