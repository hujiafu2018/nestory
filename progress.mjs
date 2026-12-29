export const labels = {
  selected: "已选定",
  ordered: "已下单",
  received: "已到货",
  pending: "待安装",
  finished: "已完成",
  installed: "已完成",
};
export const stages = ["待选购", "比价中", ...new Set(Object.values(labels))];
const steps = {
  selected: [["ordered", "确认下单"]],
  ordered: [["received", "确认到货"]],
  received: [
    ["pending", "需要安装"],
    ["finished", "无需安装，直接完成"],
  ],
  pending: [["installed", "确认安装完成"]],
  finished: [],
  installed: [],
};
export function actions(item) {
  if (!item?.selected) return [];
  const from = item.progress || "selected";
  const result = steps[from].map(([to, title]) => ({ to, title }));
  const previous = Object.keys(steps).find((key) =>
    steps[key].some(([to]) => to === from),
  );
  if (previous)
    result.push({
      to: previous,
      title: "撤回至" + labels[previous],
      undo: true,
    });
  return result;
}
export function transition(item, body, check) {
  const action = actions(item).find((a) => a.to === body.to);
  check(
    action && body.offer === item.selected,
    "采购进度或方案已变化，请刷新核对",
  );
  return action.to === "selected" ? null : action.to;
}

export function purchaseStage(item, hasOffers) {
  return item.selected ? labels[item.progress || "selected"] : hasOffers ? "比价中" : "待选购";
}
