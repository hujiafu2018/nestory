import { accounts, address, smsGateway } from "./accounts.mjs";
import { schedule } from "./archive.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { ledger, check } from "./ledger.mjs";
import { lanConfig } from "./lan.mjs";
import { isPagePath } from "./routes.mjs";
import { MAX_LOG_PHOTOS, MAX_CONSTRUCTION_PHOTO_BYTES } from "./construction.mjs";
const token = () => randomBytes(32).toString("hex");
const port = Number(process.env.PORT || 4173);
const loopback = "http://127.0.0.1:" + port;
const lan = process.argv.includes("--lan")
  ? lanConfig(port, process.env)
  : null;
const origin = lan?.origin || process.env.NESTORY_ORIGIN || loopback;
const secure = origin.startsWith("https://");
const localRegistration =
  origin === loopback && process.env.NODE_ENV !== "production";
const dir = process.env.NESTORY_DIR || "data";
mkdirSync(dir, { recursive: true, mode: 0o700 });
const store = ledger(dir + "/nestory.db"),
  sessions = new Map();
check(!store.needsBinding(), "请先使用 bind-owner.mjs 绑定原项目手机号");
const auth = accounts(
  store,
  sessions,
  smsGateway(process.env),
  localRegistration,
);
const archive = schedule(store, process.env);
void archive.run?.();
const info = (session) => ({
  csrf: session.csrf,
  phone: session.phone,
  single: store.single(),
  invitations: store.invitations(session.actor),
  archive: session.actor === "owner" ? archive.state : undefined,
});
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'",
  );
  const json = (o) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(o));
  };
  try {
    if (lan)
      check(
        lan.allows(req.headers.host, req.socket.remoteAddress),
        "仅限指定局域网访问",
        403,
      );
    if (localRegistration)
      check(req.headers.host === "127.0.0.1:" + port, "仅限本机开发", 403);
    const url = req.url.split("?")[0];
    if (!url.startsWith("/api/v1/")) {
      const pageRequest = (req.method === "GET" || req.method === "HEAD") && isPagePath(url);
      const path = pageRequest ? "/index.html" : url;
      check(
        /^\/(index.html|home.png|assets\/[\w.-]+\.(js|css))$/.test(path) &&
          existsSync("dist" + path),
        "未找到",
        404,
      );
      res.setHeader(
        "Content-Type",
        {
          html: "text/html;charset=utf-8",
          js: "application/javascript",
          css: "text/css",
          png: "image/png",
        }[path.split(".").pop()],
      );
      if (localRegistration && path === "/index.html")
        return res.end(
          readFileSync("dist/index.html", "utf8").replace(
            '<html lang="zh-CN">',
            '<html lang="zh-CN" data-local-registration>',
          ),
        );
      return res.end(readFileSync("dist" + path));
    }
    const path = url.slice(8),
      method = req.method;
    const sid = req.headers.cookie?.match(/(?:^|; )nest=([a-f0-9]+)/)?.[1],
      session = sessions.get(sid);
    let b = {};
    if (method !== "GET") {
      check(
        req.headers.origin === origin &&
          req.headers["content-type"] === "application/json",
        "来源无效",
        403,
      );
      let data = "";
      // Only authenticated construction requests can use the multi-photo limit.
      // Other endpoints keep their existing request size cap.
      const constructionPath = /^projects\/([\w-]+)\/construction(?:\/log-photos)?$/.exec(path);
      const multiPhotoRequest = method === "POST" && constructionPath
        && session?.until > Date.now() && session.csrf === req.headers["x-csrf"];
      if (multiPhotoRequest)
        check(["owner", "editor", "manager"].includes(store.access(session.actor, constructionPath[1]).role), "当前角色无操作权限", 403);
      const limit = multiPhotoRequest
        ? MAX_LOG_PHOTOS * (Math.ceil(MAX_CONSTRUCTION_PHOTO_BYTES / 3) * 4 + 100) + 1000000
        : 6000000;
      req.setEncoding("utf8");
      for await (const chunk of req) {
        data += chunk;
        check(data.length < limit, "请求文件过大", 413);
      }
      try {
        b = JSON.parse(data);
      } catch {
        check(false);
      }
      if (data.length >= 6000000)
        check(["log", "attach-log-photos"].includes(b?.action) && Array.isArray(b.photos), "请求文件过大", 413);
      if (path === "phone-code" && method === "POST")
        return json(await auth.request(b));
      if (path === "phone-verify" && method === "POST")
        return json(auth.verify(b));
      if (path === "login" && method === "POST") {
        const identity = auth.login(b);
        if (identity.needsPassword) return json(identity);
        sessions.delete(sid);
        const key = token(),
          csrf = token();
        sessions.set(key, { ...identity, csrf, until: Date.now() + 86400000 });
        res.setHeader(
          "Set-Cookie",
          "nest=" +
            key +
            "; HttpOnly; Path=/; SameSite=Strict" +
            (secure ? "; Secure" : ""),
        );
        return json(info(sessions.get(key)));
      }
      check(
        session && session.csrf === req.headers["x-csrf"],
        "请重新登录",
        401,
      );
    }
    check(session?.until > Date.now(), "请登录", 401);
    const actor = session.actor;
    if (req.headers["x-csrf"])
      check(
        session.csrf === req.headers["x-csrf"],
        "账号已切换，请重新登录",
        401,
      );
    if (path === "backup" && method === "POST") {
      const folder = mkdtempSync(join(tmpdir(), "nestory-backup-"));
      try {
        const target = join(folder, "nestory.db");
        store.backup(actor, target);
        res.setHeader("Content-Type", "application/octet-stream");
        return res.end(readFileSync(target));
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }
    if (path === "session") return json(info(session));
    if (path === "logout" && method === "POST") {
      sessions.delete(sid);
      return json({});
    }
    check(/^projects(\/[\w-]+)*$/.test(path), "未找到", 404);
    const memberPath = /^projects\/([\w-]+)\/members$/.exec(path);
    if (memberPath) {
      const p = memberPath[1];
      if (method === "GET") return json(store.members(actor, p));
      check(method === "POST");
      if (["remove", "invite"].includes(b.action)) b.phone = address(b.phone);
      return json(store.membership(actor, p, b));
    }
    if (method === "GET") {
      if (path === "projects") return json(store.list(actor));
      const [, p, t, id] = path.split("/");
      if(t==="records" && id){
        const f=store.document(actor,p,id);
        res.setHeader("Content-Type",f.mime);
        res.setHeader("Content-Disposition","attachment");
        res.setHeader("Cache-Control","private, no-store");
        return res.end(Buffer.from(f.data));
      }
      if (t === "proofs") {
        const f = store.proof(actor, p, id);
        res.setHeader("Content-Type", f.mime);
        return res.end(Buffer.from(f.data));
      }
      if (t === "construction-photos") {
        const f = store.constructionPhoto(actor, p, id);
        res.setHeader("Content-Type", f.mime);
        return res.end(Buffer.from(f.data));
      }
      if (t === "budget-export")
        check(store.access(actor, p).role === "owner", "仅所有者可导出", 403);
      const s = store.snapshot(actor, p);
      if (t === "budget-export")
        return json({
          categories: s.categories,
          spaces: s.spaces,
          expenses: s.expenses,
        });
      if (t === "expenses" || t === "batches")
        check(s.permission.finance, "无财务权限", 403);
      return json(
        t === "expenses" ? s.expenses : t === "batches" ? s.entries : s,
      );
    }
    check(method === "POST" || method === "PUT", "操作不支持", 405);
    return json(
      store.write(
        actor,
        path,
        b,
        req.headers["idempotency-key"],
        req.headers["if-match"],
        method,
      ),
    );
  } catch (e) {
    res.statusCode = e.status || 500;
    json({
      code: res.statusCode,
      message: e.status ? e.message : "操作失败，请检查数据后重试",
    });
  }
}).listen(port, lan?.address || "127.0.0.1", () => {
  console.log("Nestory · " + origin);
  if (lan)
    console.log(
      "LAN mode: trusted private network only. Use the URL above on both devices. HTTP is not encrypted.",
    );
});
