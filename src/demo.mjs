import { makeRecord, recordMetadata, validateRecords } from "../records.mjs";
import { summarize } from "../finance.mjs";
import { today, offsetDay as stageDate } from "./businessDate.mjs";
import { labels, transition, isPriced, priceRequired } from "../progress.mjs";
import { budgetRows } from "../budget-import.mjs";
// GitHub Pages only: a browser-local demo, never a substitute for server authorization.
import { emptyConstruction, changeConstruction, inspectionStatus, parseConstructionPhoto, MAX_LOG_PHOTOS } from "../construction.mjs";
export const DEMO_STORAGE_KEY = "nestory:pages-demo:v1";
const uid = () => crypto.randomUUID();
const copy = (value) => JSON.parse(JSON.stringify(value));
const require = (condition, message = "请检查填写内容", status = 422) => {
  if (!condition) throw Object.assign(new Error(message), { status });
};
const money = (value, min = 0) => {
  require(Number.isSafeInteger(value) && value >= min, "金额应为有效的整数分");
  return value;
};
const optional = (value) => (value == null ? null : money(value));
const name = (value) => {
  require(typeof value === "string" &&
    value.trim() &&
    value.length <= 100, "请填写有效名称");
  return value.trim();
};
const date = (value) => {
  require(typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value), "请选择有效日期");
  return value;
};
const sum = (items, fn) => items.reduce((n, item) => n + fn(item), 0);
const find = (items, id) => {
  const item = items.find((x) => x.id === id);
  require(item, "记录不可用", 404);
  return item;
};
const project = (id, title, budget) => ({
  id,
  name: title,
  budget,
  revision: 0,
  spaces: [],
  categories: [],
  expenses: [],
  entries: [],
  plans: [],
  purchases: [],
  offers: [],
  audit: [],
  allocations: [],
  proofs: {},
  construction: emptyConstruction(),
  constructionPhotos: {},
});
const expense = (id, title, category, space, plan, estimate, confirmed) => ({
  id,
  name: title,
  category,
  space,
  plan,
  estimate,
  confirmed,
});
const purchase = (
  id,
  title,
  space,
  spec = "",
  deadline = null,
  reference = null,
) => ({
  id,
  name: title,
  space,
  spec,
  deadline,
  reference,
  owned: null,
  selected: null,
  reason: "",
});
const offer = (id, item, title, total, fields = {}) => ({
  id,
  item,
  name: title,
  total,
  brand: "",
  vendor: "",
  unit: "",
  qty: "",
  day: today(),
  params: "",
  note: "",
  link: "",
  mode: "direct",
  price: 0,
  shipping: 0,
  install: 0,
  discount: 0,
  ...fields,
});
function seed() {
  const p = project("demo-project", "示例装修项目", 12000000);
  p.spaces = [
    { id: "living", name: "客厅" },
    { id: "bedroom", name: "卧室" },
    { id: "kitchen", name: "厨房" },
  ];
  p.categories = [
    { id: "work", name: "基础装修", parent: null },
    { id: "material", name: "主材", parent: null },
    { id: "furniture", name: "家具软装", parent: null },
  ];
  p.expenses = [
    expense("demo-work", "基础施工", "work", null, 4500000, null, 4200000),
    expense("demo-tile", "地砖", "material", "living", 1000000, null, 850000),
    expense("demo-sofa", "沙发", "furniture", "living", 600000, 580000, null),
  ];
  p.entries = [
    {
      id: "demo-payment",
      expense: "demo-work",
      batch: "demo-batch",
      kind: "payment",
      state: "posted",
      amount: 1800000,
      day: stageDate(-3),
      cutoff: null,
      proof: 0,
      detail_json: JSON.stringify({ note: "示例首期付款" }),
    },
  ];
  p.plans = [
    {
      id: "demo-plan",
      day: stageDate(7),
      expense: "demo-tile",
      amount: 850000,
      done: 0,
    },
  ];
  p.purchases = [
    purchase("demo-buy", "客厅窗帘", "living", "遮光、易清洁", stageDate(14)),
  ];
  p.offers = [
    offer("demo-offer-a", "demo-buy", "方案 A", 180000, {
      brand: "示例品牌 A",
      vendor: "示例商家 A",
      unit: "套",
      qty: "1",
      params: "面料=棉麻\n遮光率=85%",
    }),
    offer("demo-offer-b", "demo-buy", "方案 B", 220000, {
      brand: "示例品牌 B",
      vendor: "示例商家 B",
      unit: "套",
      qty: "1",
      params: "面料=涤纶\n遮光率=95%",
    }),
  ];
  return { version: 1, projects: [p], receipts: {} };
}
function overview(p) {
  const { proofs, constructionPhotos, records = [], id, ...data } = p;
  return {
    ...data,
    records: records.map(recordMetadata),
    construction: p.construction || emptyConstruction(),
    projectId: id,
    ...summarize(p.expenses, p.entries, p.budget, money),
  };
}
const leaf = (p, id) => {
  find(p.categories, id);
  require(!p.categories.some((x) => x.parent === id), "请选择末级分类");
  return id;
};
const spaceId = (p, id) => (id ? find(p.spaces, id).id : null);
const text = (value = "", limit = 500) => {
  require(typeof value === "string" && value.length <= limit, "请检查文本长度");
  return value.trim();
};
function writePurchase(p, id, op, b, reason, rid) {
  const item = id ? find(p.purchases, id) : null;
  if (op === "progress") {
    const total = item?.selected ? find(p.offers, item.selected).total : null;
    const progress = transition(item, b, require, total);
    item.progress = progress;
    if (b.to === "waiting") Object.assign(item, {selected:null,reason:null,price_pending:1});
    return;
  }
  if (!op) {
    const reference = b.reference ? find(p.expenses, b.reference).id : null;
    require(!reference ||
      !p.purchases.some(
        (x) => x.owned === reference,
      ), "此费用已专用于另一采购项");
    require(!item?.owned || !reference, "已有独立费用");
    const fields = {
      name: name(b.name),
      space: spaceId(p, b.space),
      spec: text(b.spec),
      deadline: b.deadline ? date(b.deadline) : null,
      reference,
    };
    if (item) Object.assign(item, fields);
    else
      p.purchases.push(
        purchase(
          rid,
          fields.name,
          fields.space,
          fields.spec,
          fields.deadline,
          fields.reference,
        ),
      );
    return item;
  }
  require(item, "采购项不可用", 404);
  if (op === "offers") {
    const fields = {};
    for (const k of [
      "brand",
      "vendor",
      "unit",
      "note",
      "params",
      "link",
      "qty",
    ])
      fields[k] = text(b[k], ["params", "link"].includes(k) ? 2000 : 500);
    if (fields.link)
      require(/^https?:\/\/[^\s]+$/i.test(fields.link) &&
        URL.canParse(fields.link), "请填写有效的网页链接");
    if (fields.qty) {
      require(/^\d{1,9}(\.\d{1,3})?$/.test(fields.qty) &&
        Number(fields.qty) > 0, "数量须为正数，最多三位小数");
      fields.qty = String(Number(fields.qty));
    }
    const keys = fields.params
      .split("\n")
      .filter((x) => x.trim())
      .map((x) => {
        const [k, ...v] = x.split("=");
        require(k.trim() && v.join("=").trim(), "参数请按每行 名称=内容 填写");
        return k.trim();
      });
    require(new Set(keys).size === keys.length, "参数名称重复");
    fields.day = date(b.day);
    fields.mode = b.mode;
    let total;
    if (b.mode === "parts") {
      require(fields.qty && fields.unit, "请填写数量和单位");
      for (const k of ["price", "shipping", "install", "discount"])
        fields[k] = money(b[k]);
      total = money(
        Number(
          (BigInt(fields.price) *
            BigInt(Math.round(Number(fields.qty) * 1000)) +
            500n) /
            1000n +
            BigInt(fields.shipping) +
            BigInt(fields.install) -
            BigInt(fields.discount),
        ),
      );
    } else {
      require(b.mode === "direct");
      total = optional(b.total);
    }
    p.offers.push(offer(rid, id, name(b.name), total, fields));
    if (isPriced(total)) item.price_pending = 0;
    return null;
  }
  const selected = find(p.offers, b.offer);
  require(selected.item === id, "方案不属于该采购项");
  require(reason, "请填写原因");
  if (op === "select") {
    require(!item.progress, "请先撤回至已选定再更换方案");
    require(isPriced(selected.total), priceRequired);
    item.selected = selected.id;
    item.reason = reason;
    item.price_pending = 0;
    return null;
  }
  require(op === "apply" &&
    item.selected === selected.id &&
    selected.total !== null &&
    b.total === selected.total, "请核对所选方案及金额");
  require(!item.reference, "请先核对现有关联费用，避免重复计费");
  const previous = item.owned ? find(p.expenses, item.owned) : null;
  if (previous) previous.confirmed = selected.total;
  else {
    p.expenses.push(
      expense(
        rid,
        item.name,
        leaf(p, b.category),
        item.space,
        null,
        null,
        selected.total,
      ),
    );
    item.owned = rid;
  }
  return previous;
}
function checkBatches(p, before, reason) {
  for (const entry of p.entries.filter((x) => x.kind !== "refund")) {
    const used = sum(
      p.allocations.filter(
        (a) =>
          a.original === entry.id &&
          find(p.entries, a.refund).state === "posted",
      ),
      (a) => a.amount,
    );
    require(used <=
      (entry.state === "posted"
        ? entry.amount
        : 0), "超出可退余额或原款已有退款，请核对");
  }
  const now = overview(p);
  require(reason ||
    now.expenses.every(
      (x, i) => x.over <= before.expenses[i].over,
    ), "发生超付，请填写原因");
}
function writeBatch(p, id, op, b, reason, rid) {
  const before = overview(p);
  if (id) {
    const entries = p.entries.filter((x) => x.batch === id);
    require(entries.length, "记录不可用", 404);
    require(op === "post" || op === "void");
    require(entries.every((x) =>
      op === "post" ? x.state === "pending" : x.state !== "void",
    ), "状态已变更");
    if (op === "void") require(reason, "作废须填写原因");
    for (const entry of entries)
      entry.state = op === "post" ? "posted" : "void";
  } else {
    const { total, lines, kind, state } = b;
    require(
      ["payment", "refund", "opening"].includes(kind) &&
        ["pending", "posted"].includes(state),
    );
    require(Array.isArray(lines) &&
      lines.length &&
      sum(lines, (x) => money(x.amount, 1)) ===
        money(total, 1), "拆分合计与总额不符");
    if (b.proof) {
      require(/^data:image\/(png|jpeg|webp);base64,[\w+/=]+$/.test(
        b.proof,
      ), "凭证仅支持 PNG、JPEG、WebP");
      require(b.proof.length <=
        (4 * 1024 * 1024 * 4) / 3 + 100, "凭证最大 4 MB");
      p.proofs[rid] = b.proof;
    }
    for (const line of lines) {
      find(p.expenses, line.expenseId);
      const eid = uid();
      if (kind === "refund") {
        require(Array.isArray(line.allocations) &&
          sum(line.allocations, (a) => money(a.amount, 1)) ===
            line.amount, "请核对退款分配");
        for (const a of line.allocations) {
          const original = find(p.entries, a.originalId);
          require(original.kind !== "refund" &&
            original.expense === line.expenseId &&
            original.state === "posted", "原付款无效");
          p.allocations.push({
            expense: line.expenseId,
            original: original.id,
            refund: eid,
            amount: a.amount,
          });
        }
      }
      p.entries.unshift({
        id: eid,
        expense: line.expenseId,
        batch: rid,
        kind,
        state,
        amount: line.amount,
        day: kind === "opening" ? null : date(b.day),
        cutoff: kind === "opening" ? date(b.cutoff) : null,
        proof: b.proof ? 1 : 0,
        detail_json: JSON.stringify({ note: b.note, reason: b.reason }),
      });
    }
  }
  checkBatches(p, before, reason);
}
export const PERSONAL_KEY = "nestory:personal:v1";

function repairUnpricedSelections(p) {
  const offers = new Map(p.offers.map(o => [o.id, o]));
  let changed = false;
  for (const item of p.purchases) {
    const o = offers.get(item.selected);
    if (item.progress || !o || o.item !== item.id || isPriced(o.total)) continue;
    const before = {selected:item.selected,reason:item.reason};
    Object.assign(item, {selected:null,reason:null,price_pending:1});
    p.revision += 1;
    p.audit.unshift({seq:p.revision,action:"purchases",object_id:item.id,
      at_utc:new Date().toISOString(),reason:"未定价方案自动退回待选购",
      before_json:JSON.stringify(before),after_json:JSON.stringify({selected:null,reason:null,price_pending:1})});
    changed = true;
  }
  return changed;
}

export function importOpening(storage, raw) {
  require(!storage.getItem(PERSONAL_KEY), "已有个人清单，未覆盖");
  require(raw.length <= 1000000, "清单过大");
  const input = JSON.parse(raw);
  require(input.format === "nestory-opening-v1" && Array.isArray(input.items) &&
    input.items.length && input.items.length <= 500 && Array.isArray(input.stages) &&
    input.stages.length <= 100 && Array.isArray(input.spaces), "请选择 Nestory 个人清单");
  const p = project(uid(), name(input.name), money(input.budget));
  const day = date(input.day);
  p.spaces = input.spaces.map(s => ({ id: uid(), name: name(s) }));
  let count = 0;
  for (const row of input.items) {
    const category = name(row.category);
    let c = p.categories.find(x => x.name === category);
    if (!c) {
      c = { id: uid(), name: category, parent: null };
      p.categories.push(c);
    }
    const e = expense(uid(), name(row.name), c.id, null, optional(row.plan), null, optional(row.confirmed));
    p.expenses.push(e);
    require(Array.isArray(row.payments));
    for (const payment of row.payments) {
      require(++count <= 1000, "流水过多");
      p.entries.unshift({
        id: uid(), expense: e.id, batch: uid(), kind: "opening", state: "posted",
        amount: money(payment.amount, 1), day: null, cutoff: day, proof: 0,
        detail_json: JSON.stringify({note: text(payment.note)}),
      });
    }
    const item = row.purchase;
    if (item) {
      const t = purchase(uid(), e.name, null, text(item.spec), null, e.id);
      p.purchases.push(t);
      require(typeof item.selected === "boolean");
      if (item.selected) {
        t.selected = uid();
        t.reason = "个人清单已选定";
        p.offers.push(offer(t.selected, t.id, e.name, optional(item.total), {
          day, note: text(item.note),
        }));
      }
    }
  }
  const change = b => {
    const result = changeConstruction(p.construction, b, {uid, spaces: p.spaces, recordStatus: false});
    p.construction = result.state;
    return result.id;
  };
  for (const stage of input.stages) {
    const stageId = change({action: "stage", name: stage.name, note: stage.note,
      required: false, order: (p.construction.stages.length + 1) * 10});
    require(["planned","active","completed"].includes(stage.status));
    const status = {action: "status", stageId, status: stage.status,
      progress: stage.progress, actualEnd: stage.actualEnd};
    if (stage.status !== "completed") change(status);
    require(Array.isArray(stage.logs) && stage.logs.length <= 30);
    for (const log of stage.logs)
      change({action: "log", stageId, day: log.day, content: log.content});
    if (stage.status === "completed") change(status);
  }
  const view = overview(p);
  require(view.netPaid === money(input.paid) && view.unallocated === 0, "清单合计不一致");
  repairUnpricedSelections(p);
  storage.setItem(PERSONAL_KEY, JSON.stringify({version: 1, projects: [p], receipts: {}}));
}

export function createDemoApi(storage, personal = false) {
  const storageKey = personal ? PERSONAL_KEY : DEMO_STORAGE_KEY;
  const persist = (state) => {
    try {
      storage.setItem(storageKey, JSON.stringify(state));
    } catch {
      throw new Error(
        personal ? "浏览器存储空间不足，请备份清单并减少附件大小" : "浏览器演示存储空间不足或不可用，请减少凭证大小或恢复演示数据",
      );
    }
  };
  const read = () => {
    const saved = storage.getItem(storageKey);
    if (!saved) {
      require(!personal, "未找到个人清单，请返回演示页导入");
      const state = seed();
      persist(state);
      return state;
    }
    try {
      const state = JSON.parse(saved);
      require(
        state.version === 1 && Array.isArray(state.projects) && state.receipts,
      );
      let changed = false;
      for (const p of state.projects) if (repairUnpricedSelections(p)) changed = true;
      if (changed) persist(state);
      return state;
    } catch {
      throw new Error(personal ? "个人清单无法读取。请返回演示，在「我的」中恢复个人备份。" : "演示数据无法读取，请恢复演示数据");
    }
  };
  return {
    async request(path, body, method = "POST", key = "", version = 0) {
      if (path === "session") return { csrf: "pages-demo" };
      const [, projectId, type, id, op] = path.split("/");
      require(path === "projects" ||
        path.startsWith("projects/"), "演示接口不存在", 404);
      // Hash request content before reading state so attachments are not duplicated.
      const signature =
        body === undefined
          ? ""
          : Array.from(
              new Uint8Array(
                await crypto.subtle.digest(
                  "SHA-256",
                  new TextEncoder().encode(
                    JSON.stringify([method, path, body]),
                  ),
                ),
              ),
              (byte) => byte.toString(16).padStart(2, "0"),
            ).join("");
      const state = read();
      const p = projectId ? find(state.projects, projectId) : null;
      if (body === undefined) {
        if (!p)
          return state.projects.map(({ id, name, revision }) => ({
            id,
            name,
            revision,
          }));
        const view = overview(p);
        return copy(
          type === "expenses"
            ? view.expenses
            : type === "batches"
              ? view.entries
              : view,
        );
      }
      const b = body;
      require(b && typeof b === "object" && key, "缺少提交标识");
      const receiptKey = (projectId || "projects") + ":" + key;
      const receipt = state.receipts[receiptKey];
      if (receipt) {
        require(receipt.signature === signature, "同一提交标识内容不同", 409);
        return receipt.result;
      }
      if (p)
        require(p.revision ===
          Number(version), "其他页面已修改项目，请刷新核对后重试", 412);
      let rid =
        type === "purchases" && ["offers", "apply"].includes(op)
          ? uid()
          : id || uid();
      const reason = typeof b.reason === "string" ? b.reason.trim() : "";
      const before = p && id && p[type]?.find?.((x) => x.id === id);
      const prior = before ? copy(before) : null;
      let after = { ...b };
      delete after.proof;
      let savedProject = p;
      let auditAction = type || "project";
      let auditId = rid;
      let auditBefore = prior;
      if (!p) {
        require(path === "projects");
        savedProject = project(rid, name(b.name), optional(b.budget));
        if (b.rows !== undefined) {
          const group = (items,title) => {
            if (!title) return null;
            const existing = items.find(x=>x.name===title);
            if(existing)return existing.id;
            const id=uid();
            items.push({id,name:name(title),parent:null});
            return id;
          };
          for(const [category,space,title,...values] of budgetRows(b.rows))
            savedProject.expenses.push(expense(uid(),name(title),group(savedProject.categories,category),group(savedProject.spaces,space),...values));
        }
        state.projects.unshift(savedProject);
      } else if (!type && method === "PUT") {
        p.name = name(b.name);
        p.budget = optional(b.budget);
      } else if (type === "spaces" && !id) {
        p.spaces.push({ id: rid, name: name(b.name) });
      } else if (type === "categories" && !id) {
        if (b.parentId) {
          find(p.categories, b.parentId);
          require(!p.expenses.some(
            (x) => x.category === b.parentId,
          ), "已有费用的分类不能再增加子级");
        }
        p.categories.push({
          id: rid,
          name: name(b.name),
          parent: b.parentId || null,
        });
      } else if (type === "expenses") {
        const row = expense(
          rid,
          name(b.name),
          leaf(p, b.categoryId),
          spaceId(p, b.spaceId),
          optional(b.plan),
          optional(b.estimate),
          optional(b.confirmed),
        );
        if (id) {
          require(reason, "请填写修改原因");
          Object.assign(find(p.expenses, id), row);
        } else p.expenses.push(row);
        after = row;
      } else if (type === "plans") {
        if (id) find(p.plans, id).done = +!!b.done;
        else
          p.plans.push({
            id: rid,
            expense: find(p.expenses, b.expenseId).id,
            amount: money(b.amount, 1),
            day: date(b.day),
            done: 0,
          });
      } else if (type === "batches") {
        writeBatch(p, id, op, b, reason, rid);
      } else if(type==="records" && !op && method==="POST"){
        const list = p.records ||= [];
        const row = makeRecord(b,rid,p.purchases,list);
        if(id){
          require(before?.kind==="供应商" && row.kind==="供应商","仅可编辑已有供应商");
          Object.assign(before,row);
        }else list.unshift(row);
        after=recordMetadata(row);
      } else if (type === "construction" && (!id || id === "log-photos") && !op && method === "POST") {
        if (id === "log-photos")
          require(["log", "attach-log-photos"].includes(b.action) && Array.isArray(b.photos) && b.photos.length > 0, "请至少添加一张照片");
        else require(b.action !== "attach-log-photos", "演示接口不存在", 404);
        const change = changeConstruction(p.construction, b, {
          uid,
          spaces: p.spaces,
          savePhoto: (id, _photo, data) => {
            (p.constructionPhotos ||= {})[id] = data;
          },
        });
        p.construction = change.state;
        rid = change.id;
        auditId = rid;
        auditBefore = change.before;
        after = { ...change.after, action: b.action };
      } else if (type === "purchases") {
        const old =
          op === "apply" && find(p.purchases, id).owned
            ? copy(find(p.expenses, find(p.purchases, id).owned))
            : null;
        writePurchase(p, id, op, b, reason, rid);
        if (op === "progress") after = copy(find(p.purchases, id));
        if (op === "apply") {
          auditAction = "expenses";
          auditId = find(p.purchases, id).owned;
          auditBefore = old;
          after = copy(find(p.expenses, auditId));
        }
      } else require(false, "演示接口不存在", 404);
      if (p) p.revision += 1;
      savedProject.audit.unshift({
        seq: savedProject.revision,
        reason,
        action: auditAction,
        at_utc: new Date().toISOString(),
        object_id: auditId,
        before_json: JSON.stringify(auditBefore),
        after_json: JSON.stringify(after),
      });
      const result = {
        id: rid,
        projectId: savedProject.id,
        revision: savedProject.revision,
      };
      // A proof can be large; it is already stored separately. Do not duplicate it in receipts.
      state.receipts[receiptKey] = { signature, result };
      overview(savedProject); // Reject unsafe aggregates before committing the browser snapshot.
      persist(state);
      return result;
    },
    document(projectId,id){
      const row=find(find(read().projects,projectId).records || [],id);
      require(row.file,"文件不存在");
      return row.file;
    },
    proof(projectId, batch) {
      const data = find(read().projects, projectId).proofs[batch];
      require(data, "没有凭证", 404);
      return data;
    },
    constructionPhoto(projectId, id) {
      const data = find(read().projects, projectId).constructionPhotos?.[id];
      require(data, "没有照片", 404);
      return data;
    },
    reset() {
      require(!personal, "个人清单不能重置为示例");
      persist(seed());
    },
  };
}

const checksum = async raw => Array.from(
  new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw))),
  n=>n.toString(16).padStart(2,"0")
).join("");
export async function makeBackup(storage) {
  const raw=storage.getItem(PERSONAL_KEY);
  require(raw,"没有个人数据");
  return JSON.stringify({format:"nestory-personal-v1",created:new Date().toISOString(),data:JSON.parse(raw),digest:await checksum(JSON.stringify(JSON.parse(raw)))});
}
function indexRows(rows) {
  require(Array.isArray(rows), "备份缺少记录");
  const index = new Map();
  for (const row of rows) {
    require(typeof row?.id === "string" && row.id && !index.has(row.id), "记录编号缺失或重复");
    index.set(row.id, row);
  }
  return index;
}
function validateRelations(p) {
  const categories = indexRows(p.categories);
  const parents = new Set(p.categories.map(c => c.parent));
  const checked = new Set();
  for (const c of p.categories) {
    const path = new Set();
    for (let id = c.id; id && !checked.has(id); id = categories.get(id).parent) {
      require(categories.has(id) && !path.has(id), "分类层级无效");
      path.add(id);
    }
    for (const id of path) checked.add(id);
  }
  const expenses = indexRows(p.expenses);
  for (const e of p.expenses) require(!parents.has(e.category), "费用必须关联末级分类");
  indexRows(p.plans);
  for (const plan of p.plans) {
    require(expenses.has(plan.expense), "付款计划关联无效");
    date(plan.day);
    money(plan.amount, 1);
  }
  const spaces = indexRows(p.spaces);
  const purchases = indexRows(p.purchases);
  const offers = indexRows(p.offers);
  for (const o of p.offers) {
    require(purchases.has(o.item), "方案关联无效");
    optional(o.total);
    if (o.link) require(/^https?:\/\//i.test(o.link) && URL.canParse(o.link), "方案链接无效");
  }
  const owned = new Set();
  for (const x of p.purchases) {
    if (x.space) require(spaces.has(x.space), "采购空间无效");
    if (x.selected) require(offers.get(x.selected)?.item === x.id, "选定方案无效");
    if (x.price_pending !== undefined) require([0,1].includes(x.price_pending), "待定价状态无效");
    if (x.progress) require(x.selected && Object.hasOwn(labels, x.progress), "采购进度无效");
    if (x.owned) {
      require(!x.reference && expenses.has(x.owned) && !owned.has(x.owned), "采购独立费用无效");
      owned.add(x.owned);
    }
  }
  for (const x of p.purchases)
    if (x.reference) require(expenses.has(x.reference) && !owned.has(x.reference), "采购费用无效");

  const entries = indexRows(p.entries), allocated = new Map(), refunded = new Map();
  const batches = new Map();
  for (const e of p.entries) {
    require(["payment","opening","refund"].includes(e.kind) &&
      ["posted","pending","void"].includes(e.state), "流水类型或状态无效");
    date(e.kind === "opening" ? e.cutoff : e.day);
    require(typeof e.batch === "string" && e.batch, "缺少流水批次");
    const previous = batches.get(e.batch);
    require(!previous || (previous.kind === e.kind && previous.state === e.state), "流水批次不一致");
    batches.set(e.batch,e);
  }
  for (const a of p.allocations) {
    const original = entries.get(a.original), refund = entries.get(a.refund);
    require(original && original.kind !== "refund" && refund?.kind === "refund" &&
      original.expense === a.expense && refund.expense === a.expense, "退款原款关联错误");
    money(a.amount, 1);
    allocated.set(a.refund, money((allocated.get(a.refund) || 0) + a.amount));
    if (refund.state === "posted") {
      const used = money((refunded.get(a.original) || 0) + a.amount);
      require(original.state === "posted" && used <= original.amount, "退款超出可退余额或原款无效");
      refunded.set(a.original, used);
    }
  }
  for (const e of p.entries)
    if (e.kind === "refund") require(allocated.get(e.id) === e.amount, "退款分配合计错误");
}

function validateSite(p) {
  const c = p.construction, stages = indexRows(c.stages), logs = indexRows(c.logs);
  const inspections = indexRows(c.inspections), failed = new Map();
  indexRows(c.issues);
  function record(x) {
    date(x.day);
    if (x.photo) require(Object.hasOwn(p.constructionPhotos, x.photo), "施工照片缺失");
  }
  for (const file of Object.values(p.constructionPhotos)) parseConstructionPhoto(file);
  for (const s of c.stages) {
    spaceId(p, s.space);
    require(["planned","active","paused","inspection","completed","cancelled","na"].includes(s.status), "施工阶段状态无效");
    require(s.progress === null || (Number.isInteger(s.progress) && s.progress >= 0 && s.progress <= 100), "施工进度无效");
    for (const d of [s.start,s.end,s.actualStart,s.actualEnd]) if (d) date(d);
    if (s.status === "completed") {
      const list = c.inspections.filter(i => i.stage === s.id);
      require(s.actualEnd && s.progress === 100 && (!s.required || list.length) &&
        list.every(i => inspectionStatus(c,i) === "passed") &&
        !c.issues.some(i => i.stage === s.id && i.status !== "closed"), "已完工阶段仍有未完成事项");
    }
  }
  for (const log of c.logs) {
    require(stages.has(log.stage), "日志阶段无效");
    spaceId(p, log.space);
    record(log);
    if (log.photos !== undefined) {
      require(Array.isArray(log.photos) && log.photos.length <= MAX_LOG_PHOTOS &&
        new Set(log.photos).size === log.photos.length && (log.photos[0] || null) === log.photo &&
        log.photos.every(id => typeof id === "string" && Object.hasOwn(p.constructionPhotos, id)), "施工照片引用无效或缺失");
    }
  }
  for (const i of c.inspections) {
    require(stages.has(i.stage) && typeof i.submitted === "boolean" && i.items?.length, "验收记录无效");
    record(i);
    indexRows(i.items);
    for (const x of i.items) {
      require(["pass","fail","na","pending"].includes(x.result) && !(i.submitted && x.result === "pending"), "验收结果无效");
      if (i.submitted && x.result === "fail") {
        require(!failed.has(x.id), "检查项重复");
        failed.set(x.id, i.id);
      }
    }
  }
  for (const issue of c.issues) {
    require(stages.has(issue.stage), "整改阶段无效");
    if (issue.inspection) {
      require(!issue.log && inspections.get(issue.inspection)?.stage === issue.stage &&
        failed.get(issue.item) === issue.inspection, "整改验收关联错误");
      failed.delete(issue.item);
    } else require(logs.get(issue.log)?.stage === issue.stage, "整改日志关联错误");
    indexRows(issue.history);
    let status = "open";
    for (const event of issue.history) {
      record(event);
      if (status === "open" && event.action === "rectify") status = "review";
      else {
        require(status === "review" && event.action === "review" && ["pass","fail"].includes(event.result), "复验记录无效");
        status = event.result === "pass" ? "closed" : "open";
      }
    }
    require(status === issue.status, "整改状态与历史不符");
  }
  require(!failed.size, "缺少整改记录");
}

export async function previewBackup(storage, text) {
  const previous=storage.getItem(PERSONAL_KEY);
  const {format,created,data,digest}=JSON.parse(text);
  require(format==="nestory-personal-v1" && data?.version===1 && Array.isArray(data.projects) && data.projects.length && data.receipts && !Array.isArray(data.receipts) && typeof data.receipts==="object","请选择 Nestory 个人备份");
  const raw=JSON.stringify(data);
  require(await checksum(raw)===digest,"备份内容已改变，请选择原始备份文件");
  const ids=new Set();
  let expenses=0,entries=0;
  for(const p of data.projects){
    require(typeof p.id==="string" && /^[\w-]+$/.test(p.id) && !ids.has(p.id) && Number.isSafeInteger(p.revision) && p.revision >= 0);
    ids.add(p.id);
    name(p.name);
    require(p.budget === null || Number.isSafeInteger(p.budget), "预算无效");
    optional(p.budget);
    for(const k of ["spaces","categories","expenses","entries","plans","purchases","offers","audit","allocations"])
      require(Array.isArray(p[k]),"备份缺少数据");
    if (!Object.hasOwn(p, "construction")) {
      require(!Object.keys(p.constructionPhotos || {}).length, "缺少照片对应的施工记录");
      p.construction = emptyConstruction();
    }
    if (!Object.hasOwn(p, "constructionPhotos")) p.constructionPhotos = {};
    for (const obj of [p.proofs, p.constructionPhotos, p.construction])
      require(obj && typeof obj === "object" && !Array.isArray(obj), "备份结构错误");
    for(const k of Object.keys(emptyConstruction()))require(Array.isArray(p.construction[k]));
    if (p.records !== undefined) validateRecords(p.records,p.purchases);
    validateRelations(p);
    repairUnpricedSelections(p);
    validateSite(p);
    for(const x of p.expenses){
      find(p.categories,x.category);
      if(x.space)find(p.spaces,x.space);
      for (const amount of [x.plan,x.estimate,x.confirmed]) if (amount !== null) money(amount);
    }
    for(const e of p.entries){
      find(p.expenses,e.expense);
      money(e.amount,1);
      require(JSON.parse(e.detail_json) && (!e.proof || Object.hasOwn(p.proofs,e.batch)));
    }
    for(const a of p.audit){
      if(a.before_json)JSON.parse(a.before_json);
      if(a.after_json)JSON.parse(a.after_json);
    }
    for(const file of [...Object.values(p.proofs),...Object.values(p.constructionPhotos||{})])
      require(/^data:image\/(png|jpeg|webp);base64,[\w+/=]+$/.test(file),"附件格式错误");
    overview(p);
    expenses+=p.expenses.length;
    entries+=p.entries.length;
  }
  return {
    summary:new Date(created).toLocaleString()+" · "+data.projects.length+" 个项目 · "+expenses+" 项费用 · "+entries+" 笔流水",
    overwrite:previous!==null,
    restore(){
      require(storage.getItem(PERSONAL_KEY)===previous,"清单已发生变化，请重新预览");
      storage.setItem(PERSONAL_KEY,JSON.stringify(data));
    }
  };
}
