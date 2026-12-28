import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const source = readFileSync(
  new URL("../src/budgetView.ts", import.meta.url),
  "utf8",
);
const { matches, status, groupRows, order } = await import(
  "data:text/javascript;base64," +
    Buffer.from(stripTypeScriptTypes(source)).toString("base64")
);
const zero = {
  id: "zero",
  plan: 0,
  confirmed: 0,
  net: 0,
  due: 0,
  over: 0,
  category: "c",
  space: null,
};
const unknown = { ...zero, id: "unknown", confirmed: null, net: 500 };
const partial = {
  ...zero,
  id: "partial",
  plan: 800,
  confirmed: 1000,
  net: 300,
  due: 700,
};
const overpaid = {
  ...zero,
  id: "overpaid",
  plan: null,
  confirmed: 200,
  net: 400,
  over: 200,
};

test("预算快筛区分未定价、零金额、超预算与超付", () => {
  assert.equal(status(zero), "已付清");
  assert.equal(status(unknown), "未定价");
  assert.equal(matches(unknown, "待付款"), false);
  assert.equal(matches(partial, "待付款"), true);
  assert.equal(matches(partial, "超预算"), true);
  assert.equal(matches(overpaid, "超预算"), false);
  assert.equal(matches(overpaid, "已超付"), true);
});
test("分组汇总保留未定价的已付金额，待付仅计已定价部分", () => {
  const rows = [unknown, partial, overpaid];
  const [g] = groupRows(rows, "按空间", new Map(), new Map());
  assert.deepEqual(
    [g.name, g.unknown, g.paid, g.due],
    ["全屋公共", 1, 1200, 700],
  );
  assert.deepEqual(
    groupRows(rows, "按付款状态", new Map(), new Map()).map((g) => g.name),
    ["未定价", "部分支付", "已超付"],
  );
});
test("预算组内排序将未知金额放最后，保留原顺序", () => {
  const rows = [unknown, zero, partial];
  for (const sort of [
    "确认金额从高到低",
    "待付金额从高到低",
    "超预算金额从高到低",
  ]) {
    assert.deepEqual(order(rows, sort, new Map()), [partial, zero, unknown]);
  }
  assert.deepEqual(
    order(
      rows,
      "最近修改",
      new Map([
        ["partial", 2],
        ["unknown", 1],
      ]),
    ),
    [partial, unknown, zero],
  );
  assert.deepEqual(rows, [unknown, zero, partial]);
});
