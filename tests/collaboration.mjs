import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { ledger } from "../ledger.mjs";
import { accounts, smsGateway } from "../accounts.mjs";
import { schedule } from "../archive.mjs";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
function fixture(t) {
  const db = ledger(":memory:");
  t.after(() => db.close());
  return db;
}
test("verified phone registration, one-use codes, reset revokes sessions", async (t) => {
  const db = fixture(t),
    sessions = new Map();
  let message;
  const auth = accounts(
    db,
    sessions,
    smsGateway(
      { NESTORY_SMS_URL: "https://mail.invalid/", NESTORY_SMS_TOKEN: "mock" },
      async (_, init) => {
        message = JSON.parse(init.body);
        return { ok: true };
      },
    ),
  );
  const phone = "13900000001",
    password = "test-password",
    purpose = "register";
  await auth.request({ phone, purpose });
  await assert.rejects(auth.request({ phone, purpose }), /一分钟/);
  assert.throws(() => auth.verify({ phone, password, purpose, code: "wrong" }));
  auth.verify({ ...message, password });
  assert.throws(() => auth.verify({ ...message, password }));
  const identity = auth.login({ phone, password }, {});
  sessions.set("1", identity);
  await auth.request({ phone, purpose: "reset" });
  auth.verify({ ...message, password: "new-password" });
  assert.equal(sessions.size, 0);
  assert.throws(() => auth.login({ phone, password }, {}));
  assert.equal(
    auth.login({ phone, password: "new-password" }, {}).actor,
    identity.actor,
  );
});
test("project boundaries, privileges, approval, downgrade and revocation", (t) => {
  const db = fixture(t);
  const phone = "13900000001";
  db.saveAccount("a", phone, "salt", "hash");
  const p = db.write("owner", "projects", { name: "A", budget: 12345 }, "1").id;
  const other = db.write("owner", "projects", { name: "B" }, "2").id;
  const rev = () => db.snapshot("owner", p).revision;
  const invite = (role, finance = false) =>
    db.membership("owner", p, {
      action: "invite",
      phone,
      role,
      finance,
      revision: rev(),
    });
  const save = (type, body) =>
    db.write("a", "projects/" + p + "/" + type, body, "key-" + rev(), rev());
  invite("viewer", true);
  assert.equal(db.invitations("a").length, 1);
  assert.equal(db.list("a").length, 0);
  assert.throws(() => db.snapshot("a", p));
  db.membership("a", p, { action: "accept" });
  assert.throws(() => db.membership("a", p, { action: "accept" }));
  assert.throws(() => db.snapshot("a", other));
  assert.equal(db.snapshot("a", p).budget, undefined);
  assert.throws(() => db.members("a", p));
  assert.throws(
    () => save("construction", { action: "stage", name: "A" }),
    /权限/,
  );
  assert.throws(() => db.proof("a", p, "test"), /财务/);
  invite("editor");
  save("construction", {
    action: "stage",
    name: "test",
    required: false,
    order: 1,
  });
  assert.throws(() => save("categories", { name: "test" }), /权限/);
  invite("manager");
  save("spaces", { name: "test" });
  assert.throws(() => save("categories", { name: "test" }), /权限/);
  invite("manager", true);
  save("categories", { name: "test" });
  assert.equal(db.snapshot("a", p).budget, 12345);
  assert.throws(() =>
    db.membership("a", p, { phone, action: "remove", revision: rev() }),
  );
  assert.throws(() => db.backup("owner", "unused.db"), /单业主/);
  invite("viewer");
  assert.equal(db.snapshot("a", p).expenses, undefined);
  db.membership("owner", p, { phone, action: "remove", revision: rev() });
  assert.throws(() => db.constructionPhoto("a", p, "test"), /不可用/);
  assert.equal(db.list("a").length, 0);
});
test("automatic snapshots retain local copies, remote errors reported, multi-user restore", async (t) => {
  const db = fixture(t),
    dir = mkdtempSync(join(tmpdir(), "nestory-d2-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  db.saveAccount("test", "a@example.test", "salt", "hash");
  db.write("test", "projects", { name: "snapshot" }, "one");
  let ok = true;
  const service = schedule(
    db,
    {
      NESTORY_BACKUP_DIR: dir,
      NESTORY_BACKUP_URL: "https://backup.invalid/",
      NESTORY_BACKUP_TOKEN: "mock",
      NESTORY_BACKUP_KEEP: "1",
    },
    async (url, options) => {
      assert.equal(options.method, "PUT");
      assert.equal(options.body.subarray(0, 15).toString(), "SQLite format 3");
      return { ok };
    },
  );
  t.after(service.stop);
  await service.run();
  assert.ok(service.state.uploaded);
  await new Promise((r) => setTimeout(r, 10));
  ok = false;
  await service.run();
  assert.ok(service.state.failed);
  const files = readdirSync(dir);
  assert.equal(files.length, 1);
  const dest = join(dir, "restored");
  assert.equal(
    spawnSync(process.execPath, ["restore.mjs", join(dir, files[0]), dest])
      .status,
    0,
  );
  const restored = ledger(join(dest, "nestory.db"));
  try {
    assert.equal(restored.list("test")[0].name, "snapshot");
    assert.equal(restored.list("owner").length, 0);
  } finally {
    restored.close();
  }
});

test("legacy migration, two connections see revisions and reject stale edits", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nestory-legacy-")),
    file = join(dir, "db");
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const old = new DatabaseSync(file);
  old.exec(
    readFileSync(
      new URL("../design/Nestory/docs/schema.sql", import.meta.url),
      "utf8",
    ),
  );
  old.exec(
    "insert into projects(id,owner_id,name,budget) values('legacy','owner','old',0)",
  );
  old.close();
  const first = ledger(file),
    second = ledger(file);
  try {
    const initial = second.snapshot("owner", "legacy");
    assert.equal(initial.budget, 0);
    first.write(
      "owner",
      "projects/legacy/spaces",
      { name: "new" },
      "key",
      initial.revision,
    );
    assert.equal(second.list("owner")[0].revision, initial.revision + 1);
    assert.equal(second.snapshot("owner", "legacy").spaces[0].name, "new");
    assert.throws(
      () =>
        second.write(
          "owner",
          "projects/legacy/spaces",
          { name: "stale" },
          "key2",
          initial.revision,
        ),
      (e) => e.status === 412,
    );
    assert.equal(first.snapshot("owner", "legacy").spaces.length, 1);
  } finally {
    first.close();
    second.close();
  }
});

test("local registration only accepts the fixed code, reset and ordinary service still require delivery", async (t) => {
  const db = fixture(t),
    sessions = new Map();
  const plain = accounts(db, sessions),
    dev = accounts(db, sessions, undefined, true);
  const b = {
    purpose: "register",
    phone: "13900000002",
    password: "123456",
    code: "999999",
  };
  assert.throws(() => plain.verify(b), /验证码/);
  assert.throws(() => dev.verify({ ...b, phone: "bad" }), /手机号/);
  assert.throws(() => dev.verify({ ...b, password: "short" }), /密码/);
  assert.throws(() => dev.verify({ ...b, code: "000000" }), /验证码/);
  assert.deepEqual(await dev.request(b), { local: true });
  dev.verify(b);
  assert.throws(() => dev.verify(b), /已注册/);
  assert.throws(() => dev.verify({ ...b, purpose: "reset" }), /验证码/);
  await assert.rejects(dev.request({ ...b, purpose: "reset" }), /短信服务/);
  assert.equal(dev.login(b, {}).phone, b.phone);
});

test("legacy owner must prove the original password, then use the new phone login", async (t) => {
  const { scryptSync } = await import("node:crypto");
  const db = fixture(t),
    auth = accounts(db, new Map(), undefined, true);
  const phone = "13900000003",
    salt = "cd".repeat(32),
    password = "legacy-test-password";
  const p = db.write("owner", "projects", { name: "migration" }, "first").id;
  const before = db.snapshot("owner", p);
  db.bindOwner(phone, salt, scryptSync(password, salt, 64).toString("hex"));
  assert.throws(
    () =>
      auth.verify({
        phone,
        purpose: "register",
        code: "999999",
        password: "123456",
      }),
    /已注册/,
  );
  assert.throws(() =>
    auth.login({ phone, password: "wrong", newPassword: "123456" }),
  );
  assert.deepEqual(auth.login({ phone, password }), { needsPassword: true });
  assert.throws(() => auth.login({ phone, password, newPassword: "12345" }));
  const identity = auth.login({ phone, password, newPassword: "123456" });
  assert.deepEqual(db.snapshot(identity.actor, p), before);
  assert.throws(() => auth.login({ phone, password }));
  assert.equal(auth.login({ phone, password: "123456" }).actor, "owner");
});

test("email-era schema supports empty member list and new phone invitations after reopening", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nestory-members-"));
  const file = join(dir, "old.db");
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const old = new DatabaseSync(file);
  old.exec(
    "CREATE TABLE accounts(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,salt TEXT NOT NULL,hash TEXT NOT NULL) STRICT",
  );
  old.close();
  const db = ledger(file);
  try {
    const p = db.write("owner", "projects", { name: "测试" }, "one").id;
    assert.deepEqual(db.members("owner", p), []);
    const phone = "13900000004";
    db.saveAccount("guest", phone, "salt", "hash");
    db.membership("owner", p, {
      action: "invite",
      role: "viewer",
      phone,
      revision: db.snapshot("owner", p).revision,
    });
    assert.deepEqual(
      db.members("owner", p).map((m) => ({ ...m })),
      [{ phone, role: "viewer", finance: 0, accepted: 0 }],
    );
  } finally {
    db.close();
  }
});
