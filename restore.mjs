import { DatabaseSync } from "node:sqlite";
import { copyFileSync, constants, mkdirSync } from "node:fs";
import { join } from "node:path";
const [, , file, folder] = process.argv;
if (!file || !folder) throw Error("请指定本地备份文件和全新目录");
const db = new DatabaseSync(file, { readOnly: true });
try {
  db.exec("PRAGMA trusted_schema=OFF");
  if (
    db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
    db.prepare("PRAGMA foreign_key_check").get() ||
    (db.prepare("SELECT 1 FROM projects WHERE owner_id<>'owner'").get() &&
      !db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='accounts'",
        )
        .get())
  )
    throw Error("数据库检查失败");
  for (const table of [
    "projects",
    "audit",
    "proofs",
    "entries",
    "expenses",
    "categories",
    "construction_state",
    "construction_photos",
    "receipts",
  ])
    db.prepare("SELECT * FROM " + table + " LIMIT 0").all();
} finally {
  db.close();
}
mkdirSync(folder, { mode: 0o700 });
copyFileSync(file, join(folder, "nestory.db"), constants.COPYFILE_EXCL);
console.log("已复制至新目录。使用 NESTORY_DIR 指向此目录，使用备份时的账号登录。");
