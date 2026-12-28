export type Entry = {
  id: string;
  expense: string;
  kind: string;
  state: string;
  amount: number;
  day: string;
  cutoff: string;
  batch: string;
  proof: number;
  detail_json: string;
};
export const kind = (e: Entry) =>
  e.kind === "refund" ? "退款" : e.kind === "opening" ? "期初" : "付款";
export const state = (e: Entry) =>
  e.state === "void" ? "已作废" : e.state === "pending" ? "待确认" : "已入账";
export const entryDate = (e: Entry) => e.day || e.cutoff || "";
export const signedAmount = (e: Entry) =>
  e.kind === "refund" ? -e.amount : e.amount;
export const entryDetails = (e: Entry): { note?: string; reason?: string } => {
  try {
    const value = JSON.parse(e.detail_json);
    return {
      note: typeof value?.note === "string" ? value.note : "",
      reason: typeof value?.reason === "string" ? value.reason : "",
    };
  } catch {
    return {};
  }
};
export const flowGroups = ["按月份", "按分类", "按流水类型", "不分组"];
export const flowSorts = [
  "日期从新到旧",
  "日期从旧到新",
  "金额从高到低",
  "金额从低到高",
];
export function orderEntries(entries: Entry[], sort: string) {
  return [...entries].sort((a, b) => {
    if (sort === flowSorts[2]) return signedAmount(b) - signedAmount(a);
    if (sort === flowSorts[3]) return signedAmount(a) - signedAmount(b);
    return sort === flowSorts[1]
      ? entryDate(a).localeCompare(entryDate(b))
      : entryDate(b).localeCompare(entryDate(a));
  });
}
