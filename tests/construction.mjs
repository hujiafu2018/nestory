import test from "node:test";
import assert from "node:assert/strict";
import { ledger } from "../ledger.mjs";
import { randomUUID as uid } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDemoApi, DEMO_STORAGE_KEY, PERSONAL_KEY, makeBackup, previewBackup } from "../src/demo.mjs";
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
test("C09 status updates append one automatic log atomically", (t) => {
  const { read, write } = setup(t);
  const id = write(stage).id;
  write({ action: "log", stageId: id, day, content: "原有现场记录" });
  const body = {
    action: "status", stageId: id, day, status: "active",
    progress: 40, actualStart: day, reason: "现场确认",
  };
  const key = uid(), rev = read().revision;
  const result = write(body, key, rev);
  assert.deepEqual(write(body, key, rev), result);
  let c = read().construction;
  assert.equal(c.logs.length, 2);
  assert.equal(c.logs[0].content, "原有现场记录");
  assert.equal(c.logs[1].day, day);
  assert.equal(c.logs[1].stage, id);
  assert.equal(c.logs[1].progress, 40);
  assert.match(c.logs[1].content, /待开始 → 进行中/);
  assert.match(c.logs[1].content, /0% → 40%/);
  assert.match(c.logs[1].content, /现场确认/);
  write(body);
  assert.equal(read().construction.logs.length, 2);
  assert.throws(() => write(complete(id)), { status: 422 });
  assert.throws(() => write({ ...body, progress: 50, day: "invalid" }), { status: 422 });
  assert.deepEqual(read().construction, c);
  write({ ...body, progress: null });
  c = read().construction;
  assert.equal(c.logs.length, 3);
  assert.match(c.logs[2].content, /40% → 未确定/);
});
const tinyPhoto = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4yQAAAAASUVORK5CYII=";
test("C10 nine log photos, legacy single photo, atomic validation and idempotency", (t) => {
  const { db, p, read, write } = setup(t);
  const id = write(stage).id;
  const log = { action: "log", stageId: id, day, content: "多图记录" };
  write({ ...log, photo: tinyPhoto });
  const previous = read();
  for (const photos of [Array(10).fill(tinyPhoto), [tinyPhoto, "invalid"], "invalid", null]) {
    assert.throws(() => write({ ...log, photos }), { status: 422 });
    assert.deepEqual(read(), previous);
  }
  assert.throws(() => write({ ...log, photos: [tinyPhoto], photo: tinyPhoto }), { status: 422 });
  const body = { ...log, problem: "需处理", photos: Array(9).fill(tinyPhoto) };
  const key = uid(), rev = read().revision;
  const result = write(body, key, rev);
  assert.deepEqual(write(body, key, rev), result);
  const c = read().construction;
  assert.ok(c.logs[0].photo && c.logs[0].photos === undefined);
  assert.equal(c.logs.length, 2);
  assert.equal(c.logs[1].photos.length, 9);
  assert.equal(new Set(c.logs[1].photos).size, 9);
  assert.equal(c.logs[1].photo, c.logs[1].photos[0]);
  assert.equal(c.issues.length, 1);
  for (const image of c.logs[1].photos) {
    assert.equal(Buffer.from(db.constructionPhoto("owner", p, image).data).toString("base64"), tinyPhoto.split(",")[1]);
    assert.throws(() => db.constructionPhoto("other", p, image), { status: 404 });
  }
  assert.ok(!JSON.stringify(read()).includes("data:image"));
  write({ ...log, photos: [] });
  assert.equal(read().construction.logs[2].photo, null);
});
test("C10 Pages multi-photo backup preserves every image and rejects missing references", async () => {
  const map = new Map(), storage = { getItem: k => map.get(k) ?? null, setItem: (k,v) => map.set(k,v) };
  const api = createDemoApi(storage);
  const [p] = await api.request("projects");
  const path = `projects/${p.id}`;
  const read = () => api.request(path + "/overview");
  const write = async b => api.request(path + "/construction", b, "POST", uid(), (await read()).revision);
  const id = (await write(stage)).id;
  const log = { action: "log", stageId: id, day, content: "照片", photos: Array(9).fill(tinyPhoto) };
  const before = map.get(DEMO_STORAGE_KEY);
  await assert.rejects(write({ ...log, photos: [tinyPhoto, "invalid"] }), { status: 422 });
  assert.equal(map.get(DEMO_STORAGE_KEY), before);
  await write(log);
  const saved = JSON.parse(map.get(DEMO_STORAGE_KEY));
  const ids = saved.projects[0].construction.logs[0].photos;
  for (const id of ids) assert.equal(api.constructionPhoto(p.id, id), tinyPhoto);
  const backup = await makeBackup({ getItem: () => JSON.stringify(saved) });
  (await previewBackup(storage, backup)).restore();
  assert.deepEqual(JSON.parse(map.get(PERSONAL_KEY)).projects[0].construction.logs[0].photos, ids);
  delete saved.projects[0].constructionPhotos[ids[8]];
  await assert.rejects(previewBackup(storage, await makeBackup({ getItem: () => JSON.stringify(saved) })), /照片引用/);
});
test("C11 dedicated photo route and attachment repair preserve original log and issue", (t) => {
  const { db, p, read, write } = setup(t);
  const id = write(stage).id;
  const log = write({ action:"log", stageId:id, day, content:"原日志", problem:"需处理" }).id;
  const before = read();
  const attach = { action:"attach-log-photos", stageId:id, id:log, photos:[tinyPhoto,tinyPhoto] };
  const photoWrite = (b, key=uid(), rev=read().revision) => db.write("owner", `projects/${p}/construction/log-photos`, b, key, rev);
  assert.throws(() => write(attach), { status:404 });
  assert.throws(() => photoWrite({...attach,photos:[]}), { status:422 });
  assert.throws(() => photoWrite({...attach,photos:[tinyPhoto,"invalid"]}), { status:422 });
  assert.deepEqual(read(),before);
  const key=uid(), rev=read().revision;
  const result=photoWrite(attach,key,rev);
  assert.equal(result.id,log);
  assert.deepEqual(photoWrite(attach,key,rev),result);
  const after=read();
  assert.equal(after.construction.logs.length,1);
  const attached=after.construction.logs[0];
  assert.deepEqual({...attached,photo:null,photos:undefined},{...before.construction.logs[0],photos:undefined});
  assert.deepEqual(after.construction.issues,before.construction.issues);
  assert.equal(attached.photos.length,2);
  for (const photo of attached.photos) assert.equal(db.constructionPhoto("owner",p,photo).mime,"image/png");
  assert.throws(()=>photoWrite(attach),{status:409});
  assert.deepEqual(read(),after);
  const other=write({...stage,name:"其他阶段"}).id;
  assert.throws(()=>photoWrite({...attach,stageId:other}),{status:404});
  assert.throws(()=>db.write("other",`projects/${p}/construction/log-photos`,attach,uid(),read().revision),{status:404});
  const newLog=photoWrite({action:"log",stageId:id,day,content:"新多图日志",photos:[tinyPhoto]}).id;
  assert.equal(read().construction.logs.find(l=>l.id===newLog).photos.length,1);
  const unclosed=write({...stage,required:false,name:"关闭测试"}).id;
  const empty=write({action:"log",stageId:unclosed,day,content:"无图"}).id;
  write(complete(unclosed));
  assert.throws(()=>photoWrite({...attach,stageId:unclosed,id:empty}),{status:422});
});
test("C11 Pages supplements a missing attachment without adding another log", async () => {
  const map=new Map(), storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  const api=createDemoApi(storage), [p]=await api.request("projects"), path=`projects/${p.id}`;
  const read=()=>api.request(path+"/overview");
  const write=async(b,suffix="")=>api.request(path+"/construction"+suffix,b,"POST",uid(),(await read()).revision);
  const id=(await write(stage)).id;
  const original=(await write({action:"log",stageId:id,day,content:"无照片记录"})).id;
  const body={action:"attach-log-photos",id:original,stageId:id,photos:[tinyPhoto]};
  await assert.rejects(write(body),{status:404});
  await write(body,"/log-photos");
  const after=(await read()).construction.logs;
  assert.equal(after.length,1);
  assert.equal(after[0].id,original);
  assert.equal(after[0].content,"无照片记录");
  assert.equal(api.constructionPhoto(p.id,after[0].photos[0]),tinyPhoto);
  await assert.rejects(write(body,"/log-photos"),{status:409});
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
  const update = { action: "status", stageId: id, status: "active", progress: 40, day };
  const updateKey = uid(), updateRev = (await read()).revision;
  assert.deepEqual(await write(update, updateKey, updateRev), await write(update, updateKey, updateRev));
  await write(update);
  assert.equal((await read()).construction.logs.length, 1);
  assert.match((await read()).construction.logs[0].content, /0% → 40%/);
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
