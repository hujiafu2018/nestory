import type {
  Stage,
  StageStatus,
  Inspection,
  Issue,
  ConstructionState,
} from "../construction.mjs";
import { inspectionStatus } from "../construction.mjs";

export const statuses: Record<StageStatus, string> = {
  planned: "待开始",
  active: "进行中",
  paused: "已暂停",
  inspection: "待验收",
  completed: "已完成",
  cancelled: "已取消",
  na: "不适用",
};
export const closed = (s: Stage) =>
  ["completed", "cancelled", "na"].includes(s.status);
export const today = () => new Date().toLocaleDateString("sv-SE");
export const overdue = (s: Stage) => !!s.end && s.end < today() && !closed(s);
export function shortDate(value: string, year = false) {
  const [y, m, d] = value.split("-");
  return (
    (year || y !== today().slice(0, 4) ? y + "年" : "") +
    Number(m) +
    "月" +
    Number(d) +
    "日"
  );
}
export function dates(
  start: string | null,
  end: string | null,
  actual = false,
) {
  if (start && end) {
    const year = start.slice(0, 4) !== end.slice(0, 4);
    return shortDate(start, year) + " – " + shortDate(end, year);
  }
  if (start) return shortDate(start) + (actual ? "开工" : "开始");
  if (end)
    return actual ? shortDate(end) + "完成" : "预计" + shortDate(end) + "完成";
  return "";
}
export function groupStages(stages: Stage[], fold: boolean) {
  const groups: Stage[][] = [];
  for (const s of stages) {
    const last = groups.at(-1);
    if (fold && s.status === "completed" && last?.[0].status === "completed")
      last.push(s);
    else groups.push([s]);
  }
  return groups;
}

export function stageActivity(c: ConstructionState) {
  const map = new Map(
    c.stages.map((s) => [s.id, { logs: 0, checks: 0, pending: 0, issues: 0 }]),
  );
  for (const l of c.logs) {
    const a = map.get(l.stage);
    if (a) a.logs++;
  }
  for (const i of c.inspections) {
    const a = map.get(i.stage);
    if (a) {
      a.checks++;
      if (inspectionStatus(c, i) !== "passed") a.pending++;
    }
  }
  for (const i of c.issues) {
    const a = map.get(i.stage);
    if (a && i.status !== "closed") a.issues++;
  }
  return map;
}
export function inspectionSummary(i: Inspection) {
  const counts = { pass: 0, fail: 0, pending: 0, na: 0 };
  for (const x of i.items) counts[x.result]++;
  return [
    "共 " + i.items.length + " 项",
    counts.pass && "通过 " + counts.pass,
    counts.fail && "不通过 " + counts.fail,
    counts.pending && "待检查 " + counts.pending,
    counts.na && "不适用 " + counts.na,
  ]
    .filter(Boolean)
    .join(" · ");
}
export const latestDay = (i: Issue) => i.history.at(-1)?.day;
