export type Item = { id: string; name: string };
export function categoryPaths(categories: (Item & { parent: string })[]) {
  const all = new Map(categories.map((c) => [c.id, c]));
  return new Map(
    categories.map((c) => {
      let current = all.get(c.parent),
        name = c.name;
      const seen = new Set([c.id]);
      while (current && !seen.has(current.id)) {
        seen.add(current.id);
        name = current.name + " / " + name;
        current = all.get(current.parent);
      }
      return [c.id, name];
    }),
  );
}
export function categoryIds(
  categories: (Item & { parent: string })[],
  category: string,
) {
  const ids = new Set([category]);
  if (category) {
    const children = new Map<string, string[]>();
    for (const c of categories) {
      const list = children.get(c.parent) || [];
      list.push(c.id);
      children.set(c.parent, list);
    }
    for (const id of ids)
      for (const child of children.get(id) || []) ids.add(child);
  }
  return ids;
}
export type Expense = Item & {
  category: string;
  space: string;
  plan: number | null;
  estimate: number | null;
  confirmed: number | null;
  net: number;
  due: number;
  over: number;
  forecast: number;
};
export const groups = ["按分类", "按空间", "按付款状态", "不分组"];
export const filters = [
  "全部",
  "待付款",
  "已付清",
  "未定价",
  "超预算",
  "已超付",
];
export const sorts = [
  "默认排序",
  "确认金额从高到低",
  "待付金额从高到低",
  "超预算金额从高到低",
  "最近修改",
];
export function status(x: Expense) {
  if (x.confirmed === null) return "未定价";
  if (x.over > 0) return "已超付";
  if (x.due === 0) return "已付清";
  return x.net > 0 ? "部分支付" : "未付款";
}
export function excess(x: Expense) {
  return x.plan === null || x.confirmed === null
    ? null
    : Math.max(0, x.confirmed - x.plan);
}
export function matches(x: Expense, filter: string) {
  if (filter === "全部") return true;
  if (filter === "待付款") return x.confirmed !== null && x.due > 0;
  if (filter === "超预算") return (excess(x) ?? 0) > 0;
  return status(x) === filter;
}
export function order(
  rows: Expense[],
  sort: string,
  recent: Map<string, number>,
) {
  if (sort === sorts[0]) return rows;
  const value = (x: Expense) =>
    sort === sorts[1]
      ? x.confirmed
      : sort === sorts[2]
        ? x.confirmed === null
          ? null
          : x.due
        : sort === sorts[3]
          ? excess(x)
          : recent.get(x.id);
  return [...rows].sort((a, b) => (value(b) ?? -1) - (value(a) ?? -1));
}
export function groupRows(
  rows: Expense[],
  mode: string,
  categories: Map<string, string>,
  spaces: Map<string, string>,
) {
  const result = new Map<
    string,
    {
      key: string;
      name: string;
      rows: Expense[];
      paid: number;
      due: number;
      unknown: number;
    }
  >();
  for (const x of rows) {
    const id =
      mode === groups[0]
        ? x.category
        : mode === groups[1]
          ? x.space || ""
          : mode === groups[2]
            ? status(x)
            : "";
    const name =
      mode === groups[0]
        ? categories.get(id) || "未分类"
        : mode === groups[1]
          ? spaces.get(id) || "全屋公共"
          : id;
    const key = mode + ":" + id;
    let g = result.get(key);
    if (!g) {
      g = { key, name, rows: [], paid: 0, due: 0, unknown: 0 };
      result.set(key, g);
    }
    g.rows.push(x);
    g.paid += x.net;
    if (x.confirmed === null) g.unknown++;
    else g.due += x.due;
  }
  return [...result.values()];
}
