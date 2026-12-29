import test from "node:test";
import assert from "node:assert/strict";
import { lanConfig } from "../lan.mjs";
import { networkInterfaces, tmpdir } from "node:os";
import { createServer } from "node:net";
import { get } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { scryptSync } from "node:crypto";
import { ledger } from "../ledger.mjs";
import { uuid } from "../src/uuid.mjs";

test("HTTP browser without randomUUID can create cryptographic v4 ids", () => {
  const random = {
    getRandomValues: (bytes) => globalThis.crypto.getRandomValues(bytes),
  };
  const ids = new Set(Array.from({ length: 100 }, () => uuid(random)));
  assert.equal(ids.size, 100);
  for (const id of ids)
    assert.match(
      id,
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    );
});

const iface = (address) => ({
  address,
  netmask: "255.255.255.0",
  internal: false,
});
const adapters = {
  WiFi: [iface("10.0.2.102")],
  vpn: [iface("198.18.0.1")],
  public: [iface("8.8.8.8")],
};
test("LAN selects a private interface and restricts Host and peer subnet", () => {
  const lan = lanConfig(4173, {}, adapters);
  assert.equal(lan.address, "10.0.2.102");
  assert.equal(lan.origin, "http://10.0.2.102:4173");
  assert.equal(lan.allows("10.0.2.102:4173", "10.0.2.25"), true);
  for (const peer of ["10.0.3.25", "127.0.0.1", "8.8.8.8", undefined])
    assert.equal(lan.allows("10.0.2.102:4173", peer), false);
  assert.equal(lan.allows("evil.test:4173", "10.0.2.25"), false);
  assert.throws(() => lanConfig(4173, { NODE_ENV: "production" }, adapters));
  assert.throws(() =>
    lanConfig(4173, { NESTORY_ORIGIN: "https://example.test" }, adapters),
  );
  const multiple = { ...adapters, Ethernet: [iface("192.168.1.20")] };
  assert.throws(() => lanConfig(4173, {}, multiple));
  assert.equal(
    lanConfig(4173, { NESTORY_LAN_HOST: "192.168.1.20" }, multiple).address,
    "192.168.1.20",
  );
  assert.throws(() =>
    lanConfig(4173, { NESTORY_LAN_HOST: "0.0.0.0" }, multiple),
  );
});

test("LAN HTTP uses existing authentication and rejects foreign origins and fixed registration", async (t) => {
  let address;
  try {
    address = lanConfig(4173, {}, networkInterfaces()).address;
  } catch {
    return t.skip("No unique private interface available");
  }
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.on("error", reject);
    probe.listen(0, address, resolve);
  });
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const dir = mkdtempSync(join(tmpdir(), "nestory-lan-"));
  const db = ledger(join(dir, "nestory.db"));
  const salt = "ab".repeat(32),
    password = "isolated-lan-test";
  db.saveAccount(
    "owner",
    "13900000001",
    salt,
    scryptSync(password, salt, 64).toString("hex"),
  );
  db.write(
    "owner",
    "projects",
    { name: "LAN isolated project" },
    "lan-test",
    0,
  );
  db.close();
  const env = {
    ...process.env,
    PORT: String(port),
    NESTORY_DIR: dir,
    NESTORY_LAN_HOST: address,
    NESTORY_ORIGIN: "",
    NODE_ENV: "test",
    NESTORY_SMS_URL: "",
    NESTORY_BACKUP_DIR: "",
  };
  const child = spawn(process.execPath, ["server.mjs", "--lan"], {
    env,
    stdio: "ignore",
    windowsHide: true,
  });
  t.after(async () => {
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const origin = `http://${address}:${port}`;
  const api = origin + "/api/v1/";
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try {
      ready = (await fetch(api + "projects")).status === 401;
    } catch {}
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, "LAN server ready and authentication required");
  if (existsSync("dist/index.html")) {
    const page = await fetch(origin);
    assert.equal(page.status, 200);
    assert.doesNotMatch(await page.text(), /data-local-registration/);
  }
  const foreignHost = await new Promise((resolve, reject) => {
    get(api + "projects", { headers: { host: "evil.test" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject);
  });
  assert.equal(foreignHost, 403);
  const post = (path, body, from = origin) =>
    fetch(api + path, {
      method: "POST",
      headers: { origin: from, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const credentials = { phone: "13900000001", password };
  assert.equal(
    (await post("login", credentials, "http://evil.test")).status,
    403,
  );
  assert.equal(
    (
      await post("phone-verify", {
        phone: "13900000002",
        password,
        purpose: "register",
        code: "999999",
      })
    ).status,
    400,
  );
  const login = await post("login", credentials);
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const projects = await fetch(api + "projects", { headers: { cookie } });
  assert.equal(projects.status, 200);
  const firstList = await projects.json();
  assert.equal(firstList.length, 1);
  const secondLogin = await post("login", credentials);
  assert.equal(secondLogin.status, 200);
  const secondCookie = secondLogin.headers.get("set-cookie").split(";")[0];
  assert.notEqual(cookie, secondCookie);
  assert.deepEqual(
    await (
      await fetch(api + "projects", { headers: { cookie: secondCookie } })
    ).json(),
    firstList,
  );
  assert.equal(
    (
      await fetch(api + "projects", {
        method: "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        body: JSON.stringify({ name: "missing csrf" }),
      })
    ).status,
    401,
  );
});
