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
export const isPriced = (total) => Number.isSafeInteger(total) && total >= 0;
export const priceRequired = "请先完善采购方案价格（未定价不能选定）";
export function actions(item, total) {
  if (!item?.selected) return [];
  const from = item.progress || "selected";
  if (from === "selected" && !isPriced(total)) return [];
  const result = steps[from].map(([to, title]) => ({ to, title }));
  const previous = Object.keys(steps).find((key) =>
    steps[key].some(([to]) => to === from),
  );
  if (previous)
    result.push({
      to: previous === "selected" && !isPriced(total) ? "waiting" : previous,
      title: "撤回至" + (previous === "selected" && !isPriced(total) ? "待选购" : labels[previous]),
      undo: true,
    });
  return result;
}
export function transition(item, body, check, total) {
  const action = actions(item, total).find((a) => a.to === body.to);
  check(
    action && body.offer === item.selected,
    "采购进度或方案已变化，请刷新核对",
  );
  return ["selected", "waiting"].includes(action.to) ? null : action.to;
}

export function purchaseStage(item, offers) {
  if (item.selected) {
    if (item.progress) return labels[item.progress];
    return isPriced(offers.find(o => o.id === item.selected)?.total) ? labels.selected : "待选购";
  }
  return !item.price_pending && offers.some(o => isPriced(o.total)) ? "比价中" : "待选购";
}
