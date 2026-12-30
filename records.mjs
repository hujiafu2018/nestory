import { parseConstructionPhoto } from "./construction.mjs";
export const recordsMigration = `CREATE TABLE IF NOT EXISTS project_records(
 p TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL, metadata TEXT NOT NULL,
 content BLOB, PRIMARY KEY(p,id)) STRICT;`;
function check(ok, msg = "资料格式无效") {
  if (!ok) throw Object.assign(new Error(msg), { status: 422 });
}
export function recordMetadata({ file, ...metadata }) {
  return metadata;
}
export function recordData(file) {
  check(
    typeof file === "string" && file.length <= 5592500,
    "请选择不超过 4 MB 的文件",
  );
  if (file.startsWith("data:application/pdf;base64,")) {
    const raw = file.slice(file.indexOf(",") + 1);
    let bytes;
    try {
      bytes = atob(raw);
    } catch {
      check(false, "PDF 编码错误");
    }
    check(
      bytes.startsWith("%PDF-") &&
        bytes.length <= 4194304 &&
        bytes.slice(-1024).includes("%%EOF"),
      "PDF 格式或大小错误",
    );
    return Uint8Array.from(bytes, (c) => c.charCodeAt(0));
  }
  return parseConstructionPhoto(file).bytes;
}
export function makeRecord(b, id, purchases, records) {
  const field = (key, limit = 100) => {
    const value = b[key] ?? "";
    check(
      typeof value === "string" && value.length <= limit,
      "请检查资料字段长度",
    );
    return value.trim();
  };
  const kind = field("kind"),
    name = field("name"),
    purchase = field("purchase");
  check(
    name && ["供应商", "合同", "发票", "质保凭证"].includes(kind),
    "请填写名称及类型",
  );
  check(
    !purchase || purchases.some((x) => x.id === purchase),
    "关联采购不存在",
  );
  const row = { id, kind, name, purchase, note: field("note", 1000) };
  if (kind === "供应商")
    return { ...row, contact: field("contact"), phone: field("phone", 50) };
  const supplier = field("supplier");
  check(
    !supplier || records.some((r) => r.kind === "供应商" && r.id === supplier),
    "供应商不存在",
  );
  const bytes = recordData(b.file);
  return {
    ...row,
    supplier,
    mime: b.file.slice(5, b.file.indexOf(";")),
    size: bytes.length,
    file: b.file,
  };
}
export function validateRecords(rows, purchases) {
  check(Array.isArray(rows));
  const ids = new Set();
  for (const r of rows) {
    check(
      typeof r?.id === "string" &&
        /^[a-zA-Z0-9_-]+$/.test(r.id) &&
        !ids.has(r.id),
    );
    ids.add(r.id);
    const checked = makeRecord(r, r.id, purchases, rows);
    check(
      checked.mime === r.mime &&
        checked.size === r.size &&
        checked.kind === r.kind,
    );
  }
}
