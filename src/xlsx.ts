// Single-sheet budget workbooks. Store ZIP entries directly, also accept Excel's deflate.
const encoder = new TextEncoder(),
  decoder = new TextDecoder("utf-8", { fatal: true });
function crc(bytes: Uint8Array) {
  let n = -1;
  for (const byte of bytes) {
    n ^= byte;
    for (let k = 0; k < 8; k++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  }
  return (n ^ -1) >>> 0;
}
function zip(files: Record<string, string>) {
  const local: BlobPart[] = [],
    central: BlobPart[] = [];
  let offset = 0,
    length = 0;
  for (const [name, text] of Object.entries(files)) {
    const bytes = encoder.encode(text),
      path = encoder.encode(name);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(12, 33, true);
    head.setUint32(14, crc(bytes), true);
    head.setUint32(18, bytes.length, true);
    head.setUint32(22, bytes.length, true);
    head.setUint16(26, path.length, true);
    const index = new DataView(new ArrayBuffer(46));
    index.setUint32(0, 0x02014b50, true);
    index.setUint16(4, 20, true);
    new Uint8Array(index.buffer).set(new Uint8Array(head.buffer, 4), 6);
    index.setUint32(42, offset, true);
    local.push(head, path, bytes);
    central.push(index, path);
    offset += 30 + path.length + bytes.length;
    length += 46 + path.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, local.length / 3, true);
  end.setUint16(10, local.length / 3, true);
  end.setUint32(12, length, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...central, end], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relation = (type: string, target: string) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/></Relationships>`;
export function workbook(rows: (string | number | null)[][]) {
  const data = rows
    .map(
      (row, i) =>
        `<row r="${i + 1}">` +
        row
          .map((x, j) => {
            const id = String.fromCharCode(65 + j) + (i + 1);
            if (x === null) return "";
            if (typeof x === "number")
              return `<c r="${id}"><v>${(x / 100).toFixed(2)}</v></c>`;
            return `<c r="${id}" t="inlineStr"><is><t>${x.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</t></is></c>`;
          })
          .join("") +
        "</row>",
    )
    .join("");
  return zip({
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels": relation("officeDocument", "xl/workbook.xml"),
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="预算" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": relation(
      "worksheet",
      "worksheets/sheet1.xml",
    ),
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${main}"><cols><col min="1" max="6" width="20" customWidth="1"/></cols><sheetData>${data}</sheetData></worksheet>`,
  });
}
function ensure(ok: unknown): asserts ok {
  if (!ok)
    throw Error(
      "请使用单页六列 XLSX 预算模板，不能含公式、合并单元格或损坏内容",
    );
}
export async function parseXlsx(buffer: ArrayBuffer) {
  const view = new DataView(buffer),
    u16 = (i: number) => view.getUint16(i, true),
    u32 = (i: number) => view.getUint32(i, true);
  let end = view.byteLength - 22;
  while (end >= 0 && u32(end) !== 0x06054b50) end--;
  ensure(end >= 0 && u16(end + 10) <= 128);
  let start = u32(end + 16),
    total = 0;
  const docs = new Map<string, Document>();
  for (let j = 0; j < u16(end + 10); j++) {
    ensure(u32(start) === 0x02014b50);
    const size = u32(start + 24),
      length = u32(start + 20),
      method = u16(start + 10),
      at = u32(start + 42),
      checksum = u32(start + 16);
    const name = decoder.decode(
      new Uint8Array(buffer, start + 46, u16(start + 28)),
    );
    start += 46 + u16(start + 28) + u16(start + 30) + u16(start + 32);
    if (!/^xl\/(workbook|worksheets\/sheet\d+|sharedStrings)\.xml$/.test(name))
      continue;
    total += size;
    ensure(
      !docs.has(name) &&
        total <= 8 * 1024 * 1024 &&
        u32(at) === 0x04034b50 &&
        (method === 0 || method === 8),
    );
    const src = new Uint8Array(
      buffer,
      at + 30 + u16(at + 26) + u16(at + 28),
      length,
    );
    let bytes = new Uint8Array(size);
    if (method === 0) {
      ensure(length === size);
      bytes.set(src);
    } else {
      const reader = new Blob([src])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"))
        .getReader();
      let n = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        n += value.length;
        if (n > size) {
          await reader.cancel();
          ensure(false);
        }
        bytes.set(value, n - value.length);
      }
      ensure(n === size);
    }
    ensure(crc(bytes) === checksum);
    const text = decoder.decode(bytes);
    ensure(!/<!DOCTYPE/i.test(text));
    const doc = new DOMParser().parseFromString(text, "application/xml");
    ensure(doc.documentElement.namespaceURI === main);
    docs.set(name, doc);
  }
  ensure(docs.get("xl/workbook.xml")?.querySelectorAll("sheet").length === 1);
  const doc = docs.get("xl/worksheets/sheet1.xml");
  ensure(doc && !doc.querySelector("f,mergeCell"));
  const str = (node: Element) =>
    Array.from(node.querySelectorAll("t"), (t) => t.textContent)
      .join("")
      .trim();
  const strings = Array.from(
    docs.get("xl/sharedStrings.xml")?.querySelectorAll("si") || [],
    str,
  );
  return Array.from(doc.querySelectorAll("sheetData > row"), (row) => {
    const values = Array<string>(6).fill("");
    let last = -1;
    for (const cell of Array.from(row.children)) {
      const ref = cell.getAttribute("r") || "";
      ensure(/^[A-F]\d+$/.test(ref) && cell.localName === "c");
      const i = ref.charCodeAt(0) - 65;
      ensure(i > last);
      last = i;
      const value = cell.querySelector("v")?.textContent || "",
        type = cell.getAttribute("t") || "n";
      ensure(["s", "inlineStr", "n", "str"].includes(type));
      if (type === "s")
        ensure(/^\d+$/.test(value) && Number(value) < strings.length);
      values[i] =
        type === "s"
          ? strings[Number(value)]
          : type === "inlineStr"
            ? str(cell)
            : value.trim();
    }
    return values;
  });
}
