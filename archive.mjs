import {
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  chmodSync,
} from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
export function schedule(store, env, send = fetch) {
  const folder = env.NESTORY_BACKUP_DIR;
  if (!folder) return { state: { enabled: false } };
  const hours = Number(env.NESTORY_BACKUP_HOURS || 24),
    keep = Number(env.NESTORY_BACKUP_KEEP || 7);
  const remote = env.NESTORY_BACKUP_URL;
  if (
    !Number.isInteger(hours) ||
    hours < 1 ||
    hours > 168 ||
    !Number.isInteger(keep) ||
    keep < 1 ||
    keep > 365
  )
    throw Error("备份周期或保留数量无效");
  if (
    remote &&
    (!remote.startsWith("https://") ||
      !remote.endsWith("/") ||
      !env.NESTORY_BACKUP_TOKEN)
  )
    throw Error("远端备份需要 HTTPS 目录和令牌");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  let running = false;
  const state = { enabled: true, remote: !!remote, hours };
  async function run() {
    if (running) return;
    running = true;
    try {
      const name = "nestory-" + Date.now() + "-" + randomUUID() + ".db",
        file = join(folder, name);
      store.archive(file);
      chmodSync(file, 0o600);
      state.local = new Date().toISOString();
      for (const old of readdirSync(folder)
        .filter((x) => /^nestory-\d{13}-[a-f0-9-]{36}\.db$/.test(x))
        .sort()
        .reverse()
        .slice(keep)) {
        if (old !== name) unlinkSync(join(folder, old));
      }
      if (remote) {
        const result = await send(new URL(name, remote), {
          method: "PUT",
          headers: {
            Authorization: "Bearer " + env.NESTORY_BACKUP_TOKEN,
            "Content-Type": "application/octet-stream",
          },
          body: readFileSync(file),
          redirect: "error",
          signal: AbortSignal.timeout(60000),
        });
        if (!result.ok) throw Error();
        state.uploaded = state.local;
      }
      state.failed = false;
    } catch {
      state.failed = true;
      console.warn("自动备份未完成，请检查存储目录或远端配置");
    } finally {
      running = false;
    }
  }
  const timer = setInterval(run, hours * 3600000);
  timer.unref();
  return { state, run, stop: () => clearInterval(timer) };
}
