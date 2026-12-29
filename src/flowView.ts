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
export const flowTypes = ["付款", "退款"] as const;
export const kind = (e: Pick<Entry, "kind">) =>
  e.kind === "refund" ? flowTypes[1] : flowTypes[0];
export const entrySource = (e: Pick<Entry, "kind">) =>
  e.kind === "opening" ? "历史补录" : "手动登记";
export const state = (e: Pick<Entry, "state">) =>
  e.state === "void" ? "已作废" : e.state === "pending" ? "待确认" : "已入账";
export const entryDate = (e: Entry) => e.day || e.cutoff || "";
export const signedAmount = (e: Pick<Entry, "kind" | "amount">) =>
  e.kind === "refund" ? e.amount : -e.amount;
// Cash direction is presentation-only; persisted amounts and summaries are unchanged.
export function flowAmount(
  e: Pick<Entry, "kind" | "amount">,
  fmt: (n: number | null) => string,
  hide: boolean,
) {
  return hide ? fmt(e.amount) : (e.kind === "refund" ? "+" : "−") + fmt(e.amount);
}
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
