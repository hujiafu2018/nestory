import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { ledger } from "../ledger.mjs";
import {
  createDemoApi,
  PERSONAL_KEY,
  DEMO_STORAGE_KEY,
  makeBackup,
  previewBackup,
  importOpening,
} from "../src/demo.mjs";
const rows = [["材料", "卧室", "测试", null, 0, 1234]];
test("Browser backup preserves personal edits and never writes to demo", async () => {
  const m = new Map([[DEMO_STORAGE_KEY, "unchanged"]]);
  const storage = {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, v),
  };
  importOpening(
    storage,
    JSON.stringify({
      format: "nestory-opening-v1",
      day: "2026-01-01",
      name: "测试",
      spaces: [],
      stages: [],
      budget: 100,
      paid: 10,
      items: [
        {
          name: "费用",
          category: "材料",
          plan: 100,
          confirmed: 100,
          payments: [{ amount: 10, note: "测试" }],
        },
      ],
    }),
  );
  const api = createDemoApi(storage, true);
  await api.request("projects", { name: "导入", rows }, "POST", "one");
  const original = m.get(PERSONAL_KEY);
  const backup = await makeBackup(storage);
  await assert.rejects(previewBackup(storage, backup.replace("1234", "1235")));
  await assert.rejects(previewBackup(storage, original));
  const pending = await previewBackup(storage, backup);
  assert.equal(m.get(PERSONAL_KEY), original);
  m.delete(PERSONAL_KEY);
  assert.throws(() => pending.restore());
  const fresh = await previewBackup(storage, backup);
  assert.equal(fresh.overwrite, false);
  fresh.restore();
  assert.equal(m.get(PERSONAL_KEY), original);
  assert.equal(m.get(DEMO_STORAGE_KEY), "unchanged");
  await assert.rejects(
    api.request(
      "projects",
      { name: "拒绝", rows: [...rows, []] },
      "POST",
      "bad",
    ),
  );
  assert.equal(m.get(PERSONAL_KEY), original);
});
test("SQLite import is atomic and idempotent, offline restore uses new directory", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nestory-test-"));
  const db = ledger(join(dir, "source.db"));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const add = (items = rows) =>
    db.write("owner", "projects", { name: "测试", rows: items }, "one", 0);
  assert.throws(() => add([...rows, ["x"]]));
  assert.equal(db.list("owner").length, 0);
  const { projectId } = add();
  assert.equal(add().projectId, projectId);
  const file = join(dir, "backup.db");
  assert.throws(() => db.backup("other", file));
  db.backup("owner", file);
  const restore = () =>
    spawnSync(process.execPath, ["restore.mjs", file, join(dir, "copy")]);
  assert.equal(restore().status, 0);
  assert.notEqual(restore().status, 0);
  const copy = ledger(join(dir, "copy", "nestory.db"));
  try {
    const snap = copy.snapshot("owner", projectId);
    assert.deepEqual(snap, db.snapshot("owner", projectId));
    assert.equal(snap.expenses[0].plan, null);
    assert.equal(snap.expenses[0].estimate, 0);
    assert.equal(snap.expenses[0].confirmed, 1234);
  } finally {
    copy.close();
  }
  db.write("another", "projects", { name: "其他" }, "other", 0);
  assert.throws(() => db.backup("owner", join(dir, "denied.db")), /单业主/);
});
