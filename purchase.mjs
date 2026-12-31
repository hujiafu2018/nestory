import { transition, isPriced, priceRequired } from "./progress.mjs";
export const migration = `
CREATE TABLE IF NOT EXISTS purchases(
 p TEXT REFERENCES projects NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,space TEXT,
 spec TEXT NOT NULL,deadline TEXT,reference TEXT,owned TEXT,selected TEXT,reason TEXT,
 PRIMARY KEY(p,id), UNIQUE(p,owned),FOREIGN KEY(p,space) REFERENCES spaces(p,id),
 FOREIGN KEY(p,reference) REFERENCES expenses(p,id),FOREIGN KEY(p,owned) REFERENCES expenses(p,id),
 FOREIGN KEY(p,id,selected) REFERENCES offers(p,item,id)) STRICT;
CREATE TABLE IF NOT EXISTS offers(
 p TEXT NOT NULL,id TEXT NOT NULL,item TEXT NOT NULL,name TEXT NOT NULL,total INTEGER,details TEXT NOT NULL,
 PRIMARY KEY(p,id),UNIQUE(p,item,id),FOREIGN KEY(p,item) REFERENCES purchases(p,id)) STRICT;`;
export function purchase({
  p,
  id,
  rid,
  op,
  b,
  reason,
  run,
  get,
  obj,
  name,
  date,
  money,
  check,
}) {
  const text = (v = "", max = 500) => {
    check(typeof v === "string" && v.length <= max, "请检查文本长度");
    return v.trim();
  };
  check(!op || ["offers", "select", "apply", "progress"].includes(op), "路径错误", 404);
  const item = id ? obj("purchases", p, id) : null;
  if (op === "progress") {
    const total = item?.selected ? obj("offers", p, item.selected).total : null;
    const progress = transition(item, b, check, total);
    if (b.to === "waiting")
      run("update purchases set progress=null,selected=null,reason=null,price_pending=1 where p=? and id=?", p, id);
    else run("update purchases set progress=? where p=? and id=?", progress, p, id);
    return {before:item, after:obj("purchases", p, id)};
  }
  if (!op) {
    const space = b.space || null,
      reference = b.reference || null;
    if (space) obj("spaces", p, space);
    if (reference) {
      obj("expenses", p, reference);
      check(
        !get("select 1 from purchases where p=? and owned=?", p, reference),
        "此费用已专用于另一采购项",
      );
    }
    check(!item?.owned || !reference, "已有独立费用");
    const values = [
      name(b.name),
      space,
      text(b.spec),
      b.deadline ? date(b.deadline) : null,
      reference,
    ];
    if (item)
      run(
        "update purchases set name=?,space=?,spec=?,deadline=?,reference=? where p=? and id=?",
        ...values,
        p,
        id,
      );
    else
      run(
        "insert into purchases(name,space,spec,deadline,reference,p,id) values(?,?,?,?,?,?,?)",
        ...values,
        p,
        rid,
      );
    return { before: item, after: b };
  }
  check(item);
  if (op === "offers") {
    const d = {};
    for (const k of [
      "brand",
      "vendor",
      "unit",
      "note",
      "params",
      "link",
      "qty",
    ])
      d[k] = text(b[k], k === "params" || k === "link" ? 2000 : 500);
    if (d.link)
      check(
        /^https?:\/\/[^\s]+$/i.test(d.link) && URL.canParse(d.link),
        "请填写有效的网页链接",
      );
    if (d.qty) {
      check(
        /^\d{1,9}(\.\d{1,3})?$/.test(d.qty) && Number(d.qty) > 0,
        "数量须为正数，最多三位小数",
      );
      d.qty = String(Number(d.qty));
    }
    d.day = date(b.day);
    const keys = d.params
      ? d.params
          .split("\n")
          .filter((x) => x.trim())
          .map((x) => {
            const [key, ...v] = x.split("=");
            check(
              key.trim() && v.join("=").trim(),
              "参数请按每行 名称=内容 填写",
            );
            return key.trim();
          })
      : [];
    check(new Set(keys).size === keys.length, "参数名称重复");
    let total = null;
    if (b.mode === "parts") {
      check(d.qty && d.unit, "请填写数量和单位");
      for (const k of ["price", "shipping", "install", "discount"])
        d[k] = money(b[k]);
      const q = BigInt(Math.round(Number(d.qty) * 1000));
      total = money(
        Number(
          (BigInt(d.price) * q + 500n) / 1000n +
            BigInt(d.shipping) +
            BigInt(d.install) -
            BigInt(d.discount),
        ),
      );
    } else {
      check(b.mode === "direct");
      if (b.total != null) total = money(b.total);
    }
    d.mode = b.mode;
    run(
      "insert into offers values(?,?,?,?,?,?)",
      p,
      rid,
      id,
      name(b.name),
      total,
      JSON.stringify(d),
    );
    if (isPriced(total)) run("update purchases set price_pending=0 where p=? and id=?", p, id);
    return { before: null, after: { ...d, total, item: id, name: b.name } };
  }
  const offer = obj("offers", p, b.offer);
  check(offer.item === id, "方案不属于该采购项");
  check(reason, "请填写原因");
  if (op === "select") {
    check(!item.progress, "请先撤回至已选定再更换方案");
    check(isPriced(offer.total), priceRequired);
    run(
      "update purchases set selected=?,reason=?,price_pending=0 where p=? and id=?",
      b.offer,
      reason,
      p,
      id,
    );
    return { before: item, after: b };
  }
  check(
    op === "apply" &&
      item.selected === offer.id &&
      offer.total !== null &&
      b.total === offer.total,
    "请核对所选方案及金额",
  );
  check(!item.reference, "请先核对现有关联费用，避免重复计费");
  const before = item.owned ? obj("expenses", p, item.owned) : null;
  if (before)
    run(
      "update expenses set confirmed=? where p=? and id=?",
      offer.total,
      p,
      item.owned,
    );
  else {
    obj("categories", p, b.category);
    check(
      !get("select 1 from categories where p=? and parent=?", p, b.category),
      "请选择末级分类",
    );
    run(
      "insert into expenses(p,id,name,category,space,confirmed) values(?,?,?,?,?,?)",
      p,
      rid,
      item.name,
      b.category,
      item.space,
      offer.total,
    );
    run("update purchases set owned=? where p=? and id=?", rid, p, id);
  }
  return {
    before,
    after: {
      ...obj("expenses", p, item.owned || rid),
      offer: b.offer,
      item: id,
    },
  };
}
