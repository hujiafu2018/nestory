import type { Expense } from "./budgetView";
import type { Entry } from "./flowView";
export type QuoteLine = {
  category: string;
  space: string;
  name: string;
  amount: number | null;
};
function plus(a: number, b: number) {
  const n = a + b;
  if (!Number.isSafeInteger(n)) throw Error("金额合计超出范围");
  return n;
}
export function analyze(expenses: Expense[], entries: Entry[]) {
  const groups = new Map<
    string,
    {
      id: string;
      paid: number;
      refund: number;
      net: number;
      delta: number | null;
    }
  >();
  const months = new Map<string, number>();
  const categories = new Map(expenses.map((x) => [x.id, x.category]));
  for (const x of expenses) {
    const g = groups.get(x.category) ?? {
      id: x.category,
      paid: 0,
      refund: 0,
      net: 0,
      delta: 0,
    };
    g.net = plus(g.net, x.net);
    g.delta =
      g.delta === null || x.plan === null
        ? null
        : plus(g.delta, x.forecast - x.plan);
    groups.set(x.category, g);
  }
  let undated = 0;
  for (const e of entries) {
    if (e.state !== "posted") continue;
    const g = groups.get(categories.get(e.expense)!);
    const k = e.kind === "refund" ? "refund" : "paid";
    if (g) g[k] = plus(g[k], e.amount);
    if (!e.day) {
      undated++;
      continue;
    }
    const key = e.day.slice(0, 7);
    months.set(
      key,
      plus(months.get(key) ?? 0, k === "paid" ? e.amount : -e.amount),
    );
  }
  const trend = Array.from(months, ([month, value]) => ({ month, value })).sort(
    (a, b) => b.month.localeCompare(a.month),
  );
  return {
    groups: [...groups.values()].sort((a, b) => b.net - a.net),
    trend,
    undated,
  };
}
const key = (r: QuoteLine) =>
  JSON.stringify(
    [r.category, r.space, r.name].map((s) =>
      s.normalize("NFKC").trim().toLowerCase(),
    ),
  );
export function compareQuotes(base: QuoteLine[], quote: QuoteLine[]) {
  const grouped = new Map<string, { base: QuoteLine[]; quote: QuoteLine[] }>();
  for (const [rows, side] of [
    [base, "base"],
    [quote, "quote"],
  ] as const)
    for (const x of rows) {
      const k = key(x);
      if (!grouped.has(k)) grouped.set(k, { base: [], quote: [] });
      grouped.get(k)![side].push(x);
    }
  return Array.from(grouped.values(), (g) => {
    const row = g.quote[0] ?? g.base[0],
      flags: string[] = [];
    if (g.quote.length > 1) flags.push("疑似重复 ×" + g.quote.length);
    if (g.base.length > 1) flags.push("预算有同名项");
    if (!g.quote.length) flags.push("可能漏项");
    if (!g.base.length) flags.push("预算外");
    const cost = g.base[0]?.amount,
      price = g.quote[0]?.amount;
    let diff = null;
    if (!flags.length) {
      if (cost == null || price == null) flags.push("金额待补");
      else {
        diff = price - cost;
        if (diff) flags.push(diff > 0 ? "高于预算" : "低于预算");
      }
    }
    return { row, flags, diff, base: g.base, quote: g.quote };
  });
}
