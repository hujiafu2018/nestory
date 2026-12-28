import { workbook, parseXlsx } from "./xlsx";
import { budgetRows } from "../budget-import.mjs";
const headings = [
  "分类",
  "空间",
  "费用名称",
  "计划（元）",
  "估算（元）",
  "确认（元）",
];
const ns = "urn:schemas-microsoft-com:office:spreadsheet";
export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download = filename;
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function sheet(rows: (string | number | null)[][]) {
  download(workbook([headings, ...rows]), "Nestory-预算.xlsx");
}
export async function readBudget(file: File) {
  if (file.name.toLowerCase().endsWith(".xml"))
    return readSheet(await file.text());
  try {
    return convert(await parseXlsx(await file.arrayBuffer()));
  } catch (e) {
    if (e instanceof RangeError) throw Error("XLSX 文件损坏");
    throw e;
  }
}
export function readSheet(raw: string) {
  const invalid = () => {
    throw Error(
      "请使用导出的 Excel XML 模板，保留六列，金额最多两位小数，不含公式",
    );
  };
  if (/<!DOCTYPE/i.test(raw)) return invalid();
  const doc = new DOMParser().parseFromString(raw, "application/xml");
  if (
    doc.documentElement.namespaceURI !== ns ||
    doc.querySelectorAll("Table").length !== 1
  )
    return invalid();
  const rows = Array.from(doc.querySelectorAll("Table > Row"), (row) => {
    const data = Array<string>(6).fill("");
    let i = 0;
    for (const cell of Array.from(row.children)) {
      const index = cell.getAttributeNS(ns, "Index");
      if (index) {
        if (Number(index) <= i) return invalid();
        i = Number(index) - 1;
      }
      if (
        cell.localName !== "Cell" ||
        i >= 6 ||
        !Number.isInteger(i) ||
        cell.hasAttributeNS(ns, "Formula") ||
        cell.hasAttributeNS(ns, "MergeAcross")
      )
        return invalid();
      data[i++] = cell.querySelector("Data")?.textContent?.trim() || "";
    }
    return data;
  });
  return convert(rows);
}
function convert(rows: string[][]) {
  const invalid = () => {
    throw Error("请保留预算模板的六列，金额最多两位小数");
  };
  if (JSON.stringify(rows.shift()) !== JSON.stringify(headings))
    return invalid();
  return budgetRows(
    rows
      .filter((r) => r.some(Boolean))
      .map((r) =>
        r.map((x, i) => {
          if (i < 3) return x;
          if (!x) return null;
          if (!/^\d+(\.\d{1,2})?$/.test(x)) return invalid();
          const [whole, part = ""] = x.split(".");
          return Number(whole) * 100 + Number(part.padEnd(2, "0"));
        }),
      ),
  );
}
