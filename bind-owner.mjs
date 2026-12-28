import { DatabaseSync } from "node:sqlite";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ledger, check } from "./ledger.mjs";
import { address } from "./accounts.mjs";
const dir = process.env.NESTORY_DIR || "data";
const phone = address(process.env.NESTORY_OWNER_PHONE);
const file = join(dir, "nestory.db");
const { salt, hash } = JSON.parse(
  readFileSync(join(dir, "owner.json"), "utf8"),
);
check(existsSync(file), "未找到原数据库");
const backup = join(dir, "pre-phone-" + Date.now() + ".db");
const source = new DatabaseSync(file);
try {
  check(
    source.prepare("select 1 from projects where owner_id='owner'").get(),
    "没有待绑定项目",
  );
  source.prepare("VACUUM INTO ?").run(backup);
} finally {
  source.close();
}
const db = ledger(file);
try {
  check(db.needsBinding() && !db.account(phone), "原业主或手机号已绑定");
  db.bindOwner(phone, salt, hash);
  check(db.account(phone)?.id === "owner", "账号校验失败");
  console.log("已绑定原业主，项目数量", db.list("owner").length);
} finally {
  db.close();
}
