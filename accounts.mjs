import {
  randomBytes,
  randomUUID,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { check } from "./ledger.mjs";
export function address(value) {
  check(
    typeof value === "string" && /^1[3-9]\d{9}$/.test(value.trim()),
    "请填写有效手机号",
  );
  return value.trim();
}
export function accounts(store, sessions, deliver, localRegistration = false) {
  const pending = new Map();
  const failures = [];
  function throttle() {
    const now = Date.now();
    while (failures.length && failures[0] < now - 60000) failures.shift();
    check(failures.length < 20, "尝试次数过多，请稍后重试", 429);
    failures.push(now);
  }
  return {
    async request({ phone, purpose }) {
      throttle();

      phone = address(phone);
      check(["register", "reset"].includes(purpose));
      if (localRegistration && purpose === "register") return { local: true };
      check(deliver, "尚未配置短信服务，请联系部署者", 503);
      const key = purpose + ":" + phone;
      const now = Date.now();
      for (const [k, v] of pending) if (v.until <= now) pending.delete(k);
      check(
        !pending.has(key) || pending.get(key).sent <= now - 60000,
        "请一分钟后再试",
        429,
      );
      const code = String(randomInt(100000, 1000000));
      pending.set(key, { sent: now, until: now + 600000, code, left: 5 });
      try {
        await deliver({ phone, purpose, code });
      } catch {
        pending.delete(key);
        check(false, "短信发送失败，请稍后重试", 503);
      }
      return { ok: true };
    },
    verify({ phone, password, purpose, code }) {
      check(purpose === "register" || purpose === "reset");
      throttle();
      phone = address(phone);
      check(
        typeof password === "string" &&
          password.length >= 6 &&
          password.length <= 128,
        "密码需为 6 至 128 个字符",
      );
      const key = purpose + ":" + phone,
        entry = pending.get(key);
      check(
        localRegistration && purpose === "register"
          ? code === "999999"
          : entry &&
              entry.until > Date.now() &&
              entry.left-- > 0 &&
              entry.code === code,
        "验证码无效或已过期",
        400,
      );
      pending.delete(key);
      const existing = store.account(phone);
      check(
        purpose === "register" ? !existing : !!existing,
        existing ? "手机号已注册，请登录" : "该手机号尚未注册",
      );
      const salt = randomBytes(32).toString("hex"),
        hash = scryptSync(password, salt, 64).toString("hex");
      const id = existing?.id || randomUUID();
      store.saveAccount(id, phone, salt, hash);
      for (const [key, session] of sessions)
        if (session.actor === id) sessions.delete(key);
      return { ok: true };
    },
    login(body) {
      throttle();
      const phone = address(body.phone);
      const account = store.account(phone);
      check(
        typeof body.password === "string" &&
          body.password.length <= 1024 &&
          timingSafeEqual(
            scryptSync(body.password, account?.salt || "unknown", 64),
            Buffer.from(account?.hash || "00".repeat(64), "hex"),
          ) &&
          account,
        "手机号或密码不正确",
        401,
      );
      failures.pop();
      if (account.needs_password) {
        if (body.newPassword === undefined) return { needsPassword: true };
        check(
          typeof body.newPassword === "string" &&
            body.newPassword.length >= 6 &&
            body.newPassword.length <= 128,
          "密码需为 6 至 128 个字符",
        );
        const salt = randomBytes(32).toString("hex");
        store.saveAccount(
          account.id,
          phone,
          salt,
          scryptSync(body.newPassword, salt, 64).toString("hex"),
        );
      }
      return { actor: account.id, phone };
    },
  };
}
export function smsGateway(env, send = fetch) {
  if (!env.NESTORY_SMS_URL) return;
  const url = new URL(env.NESTORY_SMS_URL);
  check(
    url.protocol === "https:" && env.NESTORY_SMS_TOKEN,
    "短信网关需设置 HTTPS 地址和令牌",
  );
  return async (body) => {
    const res = await send(url, {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + env.NESTORY_SMS_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw Error("短信发送失败");
  };
}
