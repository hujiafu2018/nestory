import test from "node:test";
import assert from "node:assert/strict";
import { ledger } from "../ledger.mjs";
import { randomUUID as uid } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDemoApi, DEMO_STORAGE_KEY } from "../src/demo.mjs";
import { inspectionStatus, constructionSummary } from "../construction.mjs";
const day = "2026-12-24";
const photo =
  "data:image/png;base64," +
  readFileSync(new URL("../public/home.png", import.meta.url)).toString(
    "base64",
  );
const stage = { action: "stage", name: "阶段甲", required: true, order: 10 };
const complete = (id) => ({
  action: "status",
  stageId: id,
  status: "completed",
  actualEnd: day,
});
const inspection = (id) => ({
  action: "submit",
  stageId: id,
  name: "检查",
  day,
  items: [
    {
      name: "检查项",
      basis: "双方约定",
      required: true,
      result: "fail",
      note: "不符约定",
    },
  ],
});
const setup = (t) => {
  const db = ledger(":memory:");
  t.after(() => db.close());
  const p = db.write("owner", "projects", { name: "施工测试" }, uid()).id;
  const read = () => db.snapshot("owner", p);
  const write = (body, key = uid(), rev = read().revision) =>
    db.write("owner", `projects/${p}/construction`, body, key, rev);
  return { db, p, read, write };
};
test("C01–03 configurable stages, mandatory inspection, repeated remediation", (t) => {
  const { read, write } = setup(t);
  assert.equal(constructionSummary(read().construction).total, 0);
  assert.throws(() => write({ ...stage, start: "2026-12-25", end: day }), {
    status: 422,
  });
  const id = write(stage).id;
  write({
    action: "status",
    stageId: id,
    status: "active",
    progress: 80,
    actualStart: day,
  });
  assert.equal(constructionSummary(read().construction).progress, 80);
  assert.throws(() => write(complete(id)), { status: 422 });
  assert.throws(
    () =>
      write({
        ...inspection(id),
        items: [{ name: "未检查", required: true, result: "pending" }],
      }),
    { status: 422 },
  );
  const key = uid(),
    rev = read().revision,
    b = inspection(id);
  const submitted = write(b, key, rev);
  assert.deepEqual(write(b, key, rev), submitted);
  let c = read().construction;
  assert.equal(c.issues.length, 1);
  assert.equal(inspectionStatus(c, c.inspections[0]), "failed");
  assert.throws(() => write({ ...b, id: submitted.id }), { status: 422 });
  const issue = c.issues[0].id;
  assert.throws(
    () =>
      write({
        action: "review",
        id: issue,
        day,
        note: "直接通过",
        result: "pass",
      }),
    { status: 422 },
  );
  for (const result of ["fail", "pass"]) {
    write({ action: "rectify", id: issue, day, note: "已处理" });
    assert.throws(() => write(complete(id)), { status: 422 });
    write({ action: "review", id: issue, day, note: "复验", result });
  }
  c = read().construction;
  assert.equal(c.issues[0].history.length, 4);
  assert.equal(c.inspections[0].items[0].result, "fail");
  assert.equal(inspectionStatus(c, c.inspections[0]), "passed");
  write(complete(id));
  assert.equal(constructionSummary(read().construction).progress, 100);
  assert.throws(
    () =>
      write({ action: "status", stageId: id, status: "active", progress: 90 }),
    { status: 422 },
  );
  write({
    action: "status",
    stageId: id,
    status: "active",
    progress: 90,
    reason: "新增工作",
  });
  assert.equal(read().construction.stages[0].actualEnd, null);
  assert.equal(read().netPaid, 0);
});
test("C04 logs, photos, project isolation, invalid image rollback", (t) => {
  const { db, p, read, write } = setup(t);
  const id = write({ ...stage, required: false }).id;
  const r = read().revision;
  assert.throws(
    () =>
      write({
        action: "log",
        stageId: id,
        day,
        content: "记录",
        photo: "data:image/png;base64,aaaaaaaaaaaaaaaaaaaa",
      }),
    { status: 422 },
  );
  assert.equal(read().revision, r);
  write({
    action: "log",
    stageId: id,
    day,
    content: "现场情况",
    problem: "需处理",
    photo,
  });
  const c = read().construction,
    image = c.logs[0].photo;
  assert.equal(c.issues.length, 1);
  assert.equal(c.issues[0].log, c.logs[0].id);
  assert.deepEqual(
    Buffer.from(db.constructionPhoto("owner", p, image).data),
    readFileSync(new URL("../public/home.png", import.meta.url)),
  );
  assert.throws(() => db.constructionPhoto("other", p, image), { status: 404 });
  const other = db.write("owner", "projects", { name: "另一项目" }, uid()).id;
  assert.throws(() => db.constructionPhoto("owner", other, image), {
    status: 404,
  });
  assert.throws(
    () =>
      db.write(
        "owner",
        `projects/${other}/construction`,
        { action: "log", stageId: id, day, content: "跨项目" },
        uid(),
        1,
      ),
    { status: 404 },
  );
  assert.ok(!JSON.stringify(read()).includes("data:image"));
});
test("C05 draft, stale version and compatibility with pre-C1 database", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "nestory-c1-"));
  const file = join(folder, "old.db");
  const old = new DatabaseSync(file);
  old.exec(
    readFileSync(
      new URL("../design/Nestory/docs/schema.sql", import.meta.url),
      "utf8",
    ),
  );
  old.exec(
    "insert into projects(id,owner_id,name,budget) values('old','owner','旧项目',100000)",
  );
  old.close();
  const db = ledger(file);
  t.after(() => {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const read = () => db.snapshot("owner", "old");
  const write = (b, rev = read().revision) =>
    db.write("owner", "projects/old/construction", b, uid(), rev);
  assert.equal(read().budget, 100000);
  assert.equal(read().revision, 1);
  assert.deepEqual(read().construction.stages, []);
  const id = write(stage).id;
  assert.throws(() => write({ ...stage, name: "重复" }, 1), { status: 412 });
  const draft = write({
    ...inspection(id),
    action: "inspection",
    items: [{ name: "检查", required: true, result: "pending" }],
  }).id;
  assert.throws(() => write(complete(id)), { status: 422 });
  write({
    ...inspection(id),
    id: draft,
    items: [{ name: "检查", required: true, result: "pass" }],
  });
  assert.equal(read().construction.inspections.length, 1);
  write(complete(id));
});
test("C05 Pages legacy local storage and isolated construction state", async () => {
  const map = new Map(),
    storage = {
      getItem: (k) => map.get(k) || null,
      setItem: (k, v) => map.set(k, v),
    };
  const api = createDemoApi(storage);
  const p = (await api.request("projects"))[0].id;
  const raw = JSON.parse(map.get(DEMO_STORAGE_KEY));
  delete raw.projects[0].construction;
  delete raw.projects[0].constructionPhotos;
  map.set(DEMO_STORAGE_KEY, JSON.stringify(raw));
  const read = () => api.request(`projects/${p}/overview`);
  const write = async (b, k = uid(), r) =>
    api.request(
      `projects/${p}/construction`,
      b,
      "POST",
      k,
      r ?? (await read()).revision,
    );
  const before = await read();
  assert.equal(before.construction.stages.length, 0);
  const id = (await write(stage)).id;
  const rev = (await read()).revision;
  const key = uid(),
    b = inspection(id);
  assert.deepEqual(await write(b, key, rev), await write(b, key, rev));
  const after = await read();
  assert.equal(after.construction.issues.length, 1);
  assert.equal(after.netPaid, before.netPaid);
  await api.reset();
  assert.equal((await read()).construction.stages.length, 0);
});
