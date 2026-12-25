// Shared construction state machine for the private API and isolated Pages demo.
export const constructionMigration = `
CREATE TABLE IF NOT EXISTS construction_state(p TEXT PRIMARY KEY REFERENCES projects(id), data TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS construction_photos(p TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY(p,id)) STRICT;`;
export const emptyConstruction = () => ({
  stages: [],
  logs: [],
  inspections: [],
  issues: [],
});
const check = (ok, message = "请检查填写内容", status = 422) => {
  if (!ok) throw Object.assign(new Error(message), { status });
};
const text = (v = "", max = 1000, required = false) => {
  check(
    typeof v === "string" && v.length <= max && (!required || v.trim()),
    "请填写内容，且不超过 " + max + " 字",
  );
  return v.trim();
};
const date = (v, required = false) => {
  if (!v && !required) return null;
  check(
    typeof v === "string" &&
      /^\d{4}-\d\d-\d\d$/.test(v) &&
      Number.isFinite(Date.parse(v)) &&
      new Date(v).toISOString().startsWith(v),
    "请选择有效日期",
  );
  return v;
};
const locate = (list, id) => {
  const row = list.find((x) => x.id === id);
  check(row, "记录不可用", 404);
  return row;
};
const closed = (s) => ["completed", "cancelled", "na"].includes(s.status);
export function inspectionStatus(c, i) {
  if (!i.submitted) return "draft";
  if (i.items.some((x) => x.result === "pending")) return "partial";
  return c.issues.some((x) => x.inspection === i.id && x.status !== "closed")
    ? "failed"
    : "passed";
}
export function constructionSummary(c) {
  const active = c.stages.filter(
    (s) => !["cancelled", "na"].includes(s.status),
  );
  const completed = active.filter((s) => s.status === "completed").length;
  const progress =
    !active.length ||
    active.some((s) => s.progress === null && s.status !== "planned")
      ? null
      : Math.round(
          active.reduce(
            (n, s) =>
              n +
              (s.status === "completed"
                ? 100
                : s.status === "planned"
                  ? 0
                  : s.progress),
            0,
          ) / active.length,
        );
  return {
    total: active.length,
    completed,
    progress,
    issues: c.issues.filter((x) => x.status !== "closed").length,
    inspections: c.inspections.filter(
      (i) => inspectionStatus(c, i) !== "passed",
    ).length,
  };
}
export function parseConstructionPhoto(value) {
  const match =
    typeof value === "string" &&
    /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      value,
    );
  check(
    match && match[2].length <= Math.ceil((4 * 1024 * 1024) / 3) * 4,
    "照片仅支持 PNG、JPEG、WebP，最大 4 MB",
  );
  let bytes;
  try {
    bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
  } catch {
    check(false, "照片格式无效");
  }
  check(bytes.length > 12 && bytes.length <= 4 * 1024 * 1024, "照片最大 4 MB");
  const eq = (start, expected) =>
    expected.every((n, i) => bytes[start + i] === n);
  check(
    match[1] === "image/png"
      ? eq(0, [137, 80, 78, 71, 13, 10, 26, 10])
      : match[1] === "image/jpeg"
        ? eq(0, [255, 216, 255])
        : eq(0, [82, 73, 70, 70]) && eq(8, [87, 69, 66, 80]),
    "照片内容与格式不符",
  );
  return { mime: match[1], bytes };
}
export function changeConstruction(source, b, { uid, spaces, savePhoto }) {
  const c = structuredClone(source || emptyConstruction());
  const action = b.action;
  const stage = b.stageId ? locate(c.stages, b.stageId) : null;
  const space = (v) => (v ? locate(spaces, v).id : null);
  const photo = () => {
    if (!b.photo) return null;
    const id = uid();
    savePhoto(id, parseConstructionPhoto(b.photo), b.photo);
    return id;
  };
  let id,
    before = null,
    after;
  if (action === "stage") {
    const start = date(b.start),
      end = date(b.end);
    check(!start || !end || start <= end, "计划结束不能早于开始");
    check(
      Number.isSafeInteger(b.order) && b.order >= 0 && b.order <= 10000,
      "排序须为 0–10000 的整数",
    );
    check(typeof b.required === "boolean", "请选择是否需要验收");
    check(!stage || !closed(stage), "请先重新打开阶段");
    const fields = {
      name: text(b.name, 100, true),
      space: space(b.space),
      start,
      end,
      order: b.order,
      owner: text(b.owner, 100),
      note: text(b.note),
      required: b.required,
    };
    if (stage) {
      before = structuredClone(stage);
      Object.assign(stage, fields);
      after = stage;
    } else {
      after = {
        id: uid(),
        ...fields,
        status: "planned",
        progress: 0,
        actualStart: null,
        actualEnd: null,
      };
      c.stages.push(after);
    }
  } else if (action === "status") {
    check(stage, "请选择阶段");
    before = structuredClone(stage);
    const status = b.status;
    check(
      [
        "planned",
        "active",
        "paused",
        "inspection",
        "completed",
        "cancelled",
        "na",
      ].includes(status),
      "状态无效",
    );
    if (closed(stage)) {
      check(
        ["planned", "active"].includes(status) && text(b.reason, 500, true),
        "重新打开须填写原因",
      );
    }
    if (["cancelled", "na"].includes(status)) text(b.reason, 500, true);
    let progress = b.progress;
    if (status === "planned") progress = 0;
    if (status === "completed") {
      progress = 100;
      const inspections = c.inspections.filter((i) => i.stage === stage.id);
      check(
        !stage.required ||
          (inspections.length &&
            inspections.every((i) => inspectionStatus(c, i) === "passed")),
        "必验阶段尚未通过验收",
      );
      check(
        !c.issues.some((i) => i.stage === stage.id && i.status !== "closed"),
        "存在未关闭整改",
      );
      check(
        inspections.every((i) => inspectionStatus(c, i) === "passed"),
        "存在未完成验收",
      );
    }
    check(
      progress === null ||
        (Number.isInteger(progress) && progress >= 0 && progress <= 100),
      "进度须为 0–100 的整数或留空",
    );
    const actualStart = date(b.actualStart),
      actualEnd = status === "completed" ? date(b.actualEnd, true) : null;
    check(
      !actualStart || !actualEnd || actualStart <= actualEnd,
      "实际完成不能早于开始",
    );
    Object.assign(stage, { status, progress, actualStart, actualEnd });
    after = stage;
  } else if (action === "log") {
    check(stage && !closed(stage), "请选择未关闭阶段");
    after = {
      id: uid(),
      stage: stage.id,
      day: date(b.day, true),
      content: text(b.content, 2000, true),
      space: space(b.space),
      photo: photo(),
      progress: stage.progress,
    };
    c.logs.push(after);
    if (b.problem && text(b.problem, 1000))
      c.issues.push({
        id: uid(),
        stage: stage.id,
        log: after.id,
        inspection: null,
        item: null,
        description: text(b.problem, 1000),
        status: "open",
        history: [],
      });
  } else if (action === "inspection" || action === "submit") {
    check(stage && !closed(stage), "请选择未关闭阶段");
    const existing = b.id ? locate(c.inspections, b.id) : null;
    check(
      !existing || (existing.stage === stage.id && !existing.submitted),
      "已提交验收不可修改",
    );
    check(
      Array.isArray(b.items) && b.items.length > 0 && b.items.length <= 80,
      "至少填写一项检查，最多 80 项",
    );
    const items = b.items.map((x) => {
      check(
        ["pending", "pass", "fail", "na"].includes(x.result),
        "检查结果无效",
      );
      check(typeof x.required === "boolean", "请选择是否必核");
      const note = text(x.note, 1000);
      if (action === "submit") {
        check(x.result !== "pending", "仍有待检查项，可先保存草稿");
        if (x.result === "fail" || (x.required && x.result === "na"))
          check(note, "不通过或必核项不适用须填写说明");
      }
      return {
        id: uid(),
        name: text(x.name, 150, true),
        basis: text(x.basis, 500),
        required: x.required,
        result: x.result,
        note,
      };
    });
    if (action === "submit")
      check(
        items.some((x) => x.result !== "na"),
        "至少需要一项实际检查",
      );
    before = existing ? structuredClone(existing) : null;
    after = {
      id: existing?.id || uid(),
      stage: stage.id,
      name: text(b.name, 100, true),
      day: date(b.day, true),
      owner: text(b.owner, 100),
      items,
      submitted: action === "submit",
      photo: b.photo ? photo() : existing?.photo || null,
    };
    if (existing) c.inspections[c.inspections.indexOf(existing)] = after;
    else c.inspections.push(after);
    if (after.submitted)
      for (const item of items.filter((x) => x.result === "fail"))
        c.issues.push({
          id: uid(),
          stage: stage.id,
          inspection: after.id,
          item: item.id,
          log: null,
          description: item.name + "：" + item.note,
          status: "open",
          history: [],
        });
  } else if (action === "rectify" || action === "review") {
    const issue = locate(c.issues, b.id);
    before = structuredClone(issue);
    check(!closed(locate(c.stages, issue.stage)), "请先重新打开阶段");
    check(
      issue.status === (action === "rectify" ? "open" : "review"),
      "整改状态已变化",
    );
    const event = {
      id: uid(),
      action,
      day: date(b.day, true),
      note: text(b.note, 1000, true),
      photo: photo(),
    };
    if (action === "review") {
      check(["pass", "fail"].includes(b.result), "请选择复验结果");
      event.result = b.result;
    }
    issue.history.push(event);
    issue.status =
      action === "rectify" ? "review" : b.result === "pass" ? "closed" : "open";
    after = issue;
  } else check(false, "施工操作不存在", 404);
  id = after.id;
  return { state: c, id, before, after };
}
