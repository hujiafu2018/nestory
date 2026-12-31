import { recordsMigration, makeRecord, recordMetadata } from "./records.mjs";
import { summarize } from "./finance.mjs";
import { budgetRows } from "./budget-import.mjs";
import { migration, purchase } from "./purchase.mjs";
import {
  constructionMigration,
  emptyConstruction,
  changeConstruction,
} from "./construction.mjs";
import { DatabaseSync } from "node:sqlite";
import { randomUUID as uuid, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
export function check(ok, message = "请检查填写内容", status = 422) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
function money(n, min = 0) {
  check(Number.isSafeInteger(n) && n >= min, "金额应为整数分，且在有效范围内");
  return n;
}
function date(v) {
  check(
    typeof v === "string" &&
      /^\d{4}-\d\d-\d\d$/.test(v) &&
      Number.isFinite(Date.parse(v)) &&
      new Date(v).toISOString().startsWith(v),
    "请选择有效日期",
  );
  return v;
}
function name(v) {
  check(
    typeof v === "string" && v.trim() && v.length <= 100,
    "名称不能为空或超过 100 字",
  );
  return v.trim();
}
function sum(rows, fn) {
  return rows.reduce((a, r) => money(a + fn(r)), 0);
}
export function ledger(file) {
  const db = new DatabaseSync(file);
  const run = (q, ...v) => db.prepare(q).run(...v);
  const all = (q, ...v) => db.prepare(q).all(...v);
  const get = (q, ...v) => db.prepare(q).get(...v);
  db.exec(
    "PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL",
  );
  if (!get("select name from sqlite_master where name='projects'"))
    db.exec(
      readFileSync(
        new URL("./design/Nestory/docs/schema.sql", import.meta.url),
        "utf8",
      ),
    );
  db.exec(`CREATE TABLE IF NOT EXISTS plans(p TEXT,id TEXT,expense TEXT,amount INTEGER,day TEXT,done INTEGER DEFAULT 0,PRIMARY KEY(p,id),FOREIGN KEY(p,expense) REFERENCES expenses(p,id));
 CREATE TABLE IF NOT EXISTS proofs(p TEXT,batch TEXT,data BLOB,mime TEXT,PRIMARY KEY(p,batch),FOREIGN KEY(p,batch) REFERENCES batches(p,id));`);
  db.exec(migration);
  if (!all("pragma table_info(purchases)").some(c => c.name === "progress"))
    db.exec("ALTER TABLE purchases ADD COLUMN progress TEXT");
  // Upgrade only pre-fulfilment selections, atomically and with a project audit.
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!all("pragma table_info(purchases)").some(c => c.name === "price_pending"))
      db.exec("ALTER TABLE purchases ADD COLUMN price_pending INTEGER NOT NULL DEFAULT 0 CHECK(price_pending IN (0,1))");
    const invalid = all(`select x.p,x.id,x.selected,x.reason from purchases x
      join offers o on o.p=x.p and o.item=x.id and o.id=x.selected
      where x.progress is null and o.total is null`);
    for (const row of invalid) {
      run("update purchases set selected=null,reason=null,price_pending=1 where p=? and id=?", row.p, row.id);
      run("update projects set revision=revision+1 where id=?", row.p);
      run("insert into audit values(?,?,?,?,?,?,?,?,?)", row.p,
        get("select revision from projects where id=?", row.p).revision,
        "system", new Date().toISOString(), "purchases", row.id,
        JSON.stringify({selected:row.selected,reason:row.reason}),
        JSON.stringify({selected:null,reason:null,price_pending:1}), "未定价方案自动退回待选购");
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  db.exec(constructionMigration);
  db.exec(recordsMigration);
  const records = p => all("select metadata from project_records where p=? order by rowid desc",p).map(r=>JSON.parse(r.metadata));
  db.exec(`CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,identifier TEXT UNIQUE NOT NULL,salt TEXT NOT NULL,hash TEXT NOT NULL,needs_password INTEGER NOT NULL DEFAULT 0) STRICT;
 CREATE TABLE IF NOT EXISTS members(p TEXT REFERENCES projects(id),user TEXT REFERENCES accounts(id),role TEXT NOT NULL,finance INTEGER NOT NULL,accepted INTEGER NOT NULL,PRIMARY KEY(p,user)) STRICT;`);
  const columns = all("pragma table_info(accounts)").map((c) => c.name);
  if (columns.includes("email") || !columns.includes("needs_password")) {
    db.exec("BEGIN IMMEDIATE");
    try {
      if (columns.includes("email"))
        db.exec("ALTER TABLE accounts RENAME COLUMN email TO identifier");
      if (!columns.includes("needs_password"))
        db.exec(
          "ALTER TABLE accounts ADD COLUMN needs_password INTEGER NOT NULL DEFAULT 0",
        );
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  function access(actor, p) {
    const row = get("select * from projects where id=?", p);
    check(row, "项目不可用", 404);
    if (row.owner_id === actor) return { role: "owner", finance: true };
    const member = get(
      "select role,finance from members where p=? and user=? and accepted=1",
      p,
      actor,
    );
    check(member, "项目不可用", 404);
    return {
      role: member.role,
      finance: member.role === "manager" && !!member.finance,
    };
  }
  function membership(actor, p, b) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const action = b.action;
      const row = get("select * from projects where id=?", p);
      check(row, "项目不可用", 404);
      let user = actor;
      if (action === "accept" || action === "decline") {
        check(
          run(
            action === "accept"
              ? "update members set accepted=1 where p=? and user=? and accepted=0"
              : "delete from members where p=? and user=? and accepted=0",
            p,
            actor,
          ).changes,
          "邀请已失效",
        );
      } else {
        check(row.owner_id === actor, "仅项目所有者可管理成员", 403);
        check(row.revision === b.revision, "项目已变化，请刷新后重试", 412);
        user = get("select id from accounts where identifier=?", b.phone)?.id;
        check(user && user !== actor, "请填写其他已注册用户的手机号");
        if (action === "remove")
          check(
            run("delete from members where p=? and user=?", p, user).changes,
            "成员不存在",
          );
        else {
          check(
            action === "invite" &&
              ["viewer", "editor", "manager"].includes(b.role),
          );
          run(
            "insert into members values(?,?,?,?,0) on conflict(p,user) do update set role=excluded.role,finance=excluded.finance",
            p,
            user,
            b.role,
            Number(b.role === "manager" && b.finance === true),
          );
        }
      }
      run("update projects set revision=revision+1 where id=?", p);
      run(
        "insert into audit values(?,?,?,?,?,?,?,?,?)",
        p,
        row.revision + 1,
        actor,
        new Date().toISOString(),
        "membership",
        user,
        null,
        JSON.stringify({ action, role: b.role, finance: b.finance }),
        "",
      );
      db.exec("COMMIT");
      return { ok: true };
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  const construction = (p) => {
    const row = get("select data from construction_state where p=?", p);
    return row ? JSON.parse(row.data) : emptyConstruction();
  };
  function project(actor, p) {
    access(actor, p);
    return get("select * from projects where id=?", p);
  }
  function obj(table, p, id) {
    check(typeof id === "string");
    const row = get("select * from " + table + " where p=? and id=?", p, id);
    check(row, "记录不可用", 404);
    return row;
  }
  function snapshot(actor, p) {
    const { name, revision, budget } = project(actor, p);
    const permission = access(actor, p);
    if (!permission.finance)
      return {
        name,
        projectId: p,
        revision,
        permission,
        spaces: all("select id,name from spaces where p=?", p),
        construction: construction(p),
      };
    const rows = (t) =>
      all("select * from " + t + " where p=? order by rowid", p);
    const entries = all(
      "select e.*,exists(select 1 from proofs where p=e.p and batch=e.batch) as proof from entries e where p=? order by rowid desc",
      p,
    );
    return {
      name, projectId: p, permission, revision, budget,
      ...summarize(rows("expenses"), entries, budget, money),
      entries,
      records: permission.role === "owner" ? records(p) : [],
      purchases: rows("purchases"),
      offers: rows("offers").map(({ details, ...o }) => ({
        ...o,
        ...JSON.parse(details),
      })),
      spaces: rows("spaces"),
      categories: rows("categories"),
      plans: rows("plans"),
      construction: construction(p),
      allocations: rows("allocations"),
      audit: permission.role === "owner" ? rows("audit").reverse() : [],
    };
  }
  function write(actor, path, b, key, version, method = "POST") {
    const [, p, t, id, op] = path.split("/");
    check(
      key && key.length <= 128 && b && typeof b === "object",
      "缺少提交标识",
    );
    const hash = createHash("sha256")
      .update(JSON.stringify([method, path, b]))
      .digest("hex");
    db.exec("BEGIN IMMEDIATE");
    try {
      const prev = p ? project(actor, p) : null;
      if (p) {
        const { role, finance } = access(actor, p);
        check(
          role === "owner" ||
            (t === "construction" && ["editor", "manager"].includes(role)) ||
            (role === "manager" &&
              (t === "spaces" ||
                (finance &&
                  [
                    "expenses",
                    "categories",
                    "plans",
                    "batches",
                    "purchases",
                  ].includes(t)))),
          "当前角色无操作权限",
          403,
        );
      }
      const saved = get(
        "select * from receipts where actor=? and scope=? and request_key=?",
        actor,
        p || "",
        key,
      );
      if (saved) {
        check(hash === saved.payload_hash, "同一提交标识内容不同", 409);
        db.exec("COMMIT");
        return JSON.parse(saved.response_json);
      }
      if (p)
        check(
          Number(version) === prev.revision,
          "其他页面已修改项目，请刷新核对后重试",
          412,
        );
      check(path.split("/").length <= 5, "路径错误", 404);
      let rid =
          t === "purchases" && ["offers", "apply"].includes(op)
            ? uuid()
            : id || uuid(),
        pid = p || rid;
      const reason = typeof b.reason === "string" ? b.reason.trim() : "";
      const optional = (n) => (n == null ? null : money(n));
      let before = null,
        after = { ...b };
      delete after.proof;
      if (!p) {
        run(
          "insert into projects(id,owner_id,name,budget) values(?,?,?,?)",
          rid,
          actor,
          name(b.name),
          optional(b.budget),
        );
        if (b.rows !== undefined) {
          const categories = new Map(),
            spaces = new Map();
          for (const [
            category,
            space,
            title,
            plan,
            estimate,
            confirmed,
          ] of budgetRows(b.rows)) {
            if (!categories.has(category)) {
              categories.set(category, uuid());
              run(
                "insert into categories values(?,?,?,null)",
                rid,
                categories.get(category),
                name(category),
              );
            }
            if (space && !spaces.has(space)) {
              spaces.set(space, uuid());
              run(
                "insert into spaces values(?,?,?)",
                rid,
                spaces.get(space),
                name(space),
              );
            }
            run(
              "insert into expenses(p,id,name,category,space,initial,plan,estimate,confirmed) values(?,?,?,?,?,?,?,?,?)",
              rid,
              uuid(),
              name(title),
              categories.get(category),
              spaces.get(space) ?? null,
              plan,
              plan,
              estimate,
              confirmed,
            );
          }
        }
      } else if (!t && method === "PUT") {
        before = prev;
        run(
          "update projects set name=?,budget=? where id=?",
          name(b.name),
          optional(b.budget),
          p,
        );
      } else if (t === "spaces" && !id)
        run("insert into spaces values(?,?,?)", p, rid, name(b.name));
      else if (t === "categories") {
        let parent = b.parentId || null;
        for (let a = parent; a;) {
          check(a !== rid, "分类不能形成循环");
          a = obj(t, p, a).parent;
        }
        check(
          !parent ||
            !get("select 1 from expenses where p=? and category=?", p, parent),
          "已有费用的分类不能再增加子级",
        );
        if (id) {
          before = obj(t, p, id);
          run(
            "update categories set name=?,parent=? where p=? and id=?",
            name(b.name),
            parent,
            p,
            id,
          );
        } else
          run(
            "insert into categories values(?,?,?,?)",
            p,
            rid,
            name(b.name),
            parent,
          );
      } else if (t === "expenses") {
        obj("categories", p, b.categoryId);
        check(
          !get(
            "select 1 from categories where p=? and parent=?",
            p,
            b.categoryId,
          ),
          "请选择末级分类",
        );
        if (b.spaceId) obj("spaces", p, b.spaceId);
        const fields = [
          name(b.name),
          b.categoryId,
          b.spaceId || null,
          optional(b.plan),
          optional(b.estimate),
          optional(b.confirmed),
        ];
        if (id) {
          before = obj(t, p, id);
          check(reason, "请填写修改原因");
          run(
            "update expenses set name=?,category=?,space=?,plan=?,estimate=?,confirmed=? where p=? and id=?",
            ...fields,
            p,
            id,
          );
        } else
          run(
            "insert into expenses(p,id,name,category,space,plan,estimate,confirmed,initial) values(?,?,?,?,?,?,?,?,?)",
            p,
            rid,
            ...fields,
            fields[3],
          );
      } else if (t === "records" && !op && method === "POST") {
        const list=records(p);
        if(id){
          before=list.find(x=>x.id===id);
          check(before?.kind==="供应商" && b.kind==="供应商","仅可编辑已有供应商");
        }
        const row=makeRecord(b,rid,all("select id from purchases where p=?",p),list);
        after=recordMetadata(row);
        run("insert into project_records values(?,?,?,?) on conflict(p,id) do update set metadata=excluded.metadata",p,rid,JSON.stringify(after),row.file?Buffer.from(row.file.split(",")[1],"base64"):null);
      } else if (t === "construction" && (!id || id === "log-photos") && !op && method === "POST") {
        if (id === "log-photos")
          check(["log", "attach-log-photos"].includes(b.action) && Array.isArray(b.photos) && b.photos.length > 0, "请至少添加一张照片");
        else check(b.action !== "attach-log-photos", "路径错误", 404);
        const change = changeConstruction(construction(p), b, {
          uid: uuid,
          spaces: all("select id from spaces where p=?", p),
          savePhoto: (id, photo) =>
            run(
              "insert into construction_photos values(?,?,?,?)",
              p,
              id,
              photo.mime,
              photo.bytes,
            ),
        });
        run(
          "insert into construction_state values(?,?) on conflict(p) do update set data=excluded.data",
          p,
          JSON.stringify(change.state),
        );
        rid = change.id;
        before = change.before;
        after = { ...change.after, action: b.action };
      } else if (t === "purchases") {
        const change = purchase({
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
        });
        before = change.before;
        after = change.after;
      } else if (t === "plans") {
        if (id) {
          before = obj(t, p, id);
          run("update plans set done=? where p=? and id=?", +!!b.done, p, id);
        } else {
          obj("expenses", p, b.expenseId);
          run(
            "insert into plans values(?,?,?,?,?,0)",
            p,
            rid,
            b.expenseId,
            money(b.amount, 1),
            date(b.day),
          );
        }
      } else if (t === "batches") {
        const old = snapshot(actor, p);
        if (id) {
          obj(t, p, id);
          before = old.entries.filter((e) => e.batch === id);
          check(op === "post" || op === "void");
          check(
            before.every((e) =>
              op === "post" ? e.state === "pending" : e.state !== "void",
            ),
            "状态已变更",
          );
          if (op === "void") check(reason, "作废须填写原因");
          run(
            "update entries set state=? where p=? and batch=?",
            op === "post" ? "posted" : "void",
            p,
            id,
          );
        } else {
          const { total, lines, kind, state } = b;
          check(
            ["payment", "refund", "opening"].includes(kind) &&
              ["pending", "posted"].includes(state),
          );
          check(
            Array.isArray(lines) &&
              lines.length &&
              sum(lines, (l) => money(l.amount, 1)) === money(total, 1),
            "拆分合计与总额不符",
          );
          run("insert into batches values(?,?,?)", p, rid, total);
          for (const l of lines) {
            obj("expenses", p, l.expenseId);
            const eid = uuid();
            run(
              "insert into entries values(?,?,?,?,?,?,?,?,?,?)",
              p,
              eid,
              l.expenseId,
              rid,
              kind,
              l.amount,
              state,
              kind === "opening" ? null : date(b.day),
              kind === "opening" ? date(b.cutoff) : null,
              JSON.stringify({ ...after, lines: undefined }),
            );
            if (kind === "refund") {
              check(
                Array.isArray(l.allocations) &&
                  sum(l.allocations, (a) => money(a.amount, 1)) === l.amount,
                "请核对退款分配",
              );
              for (const a of l.allocations) {
                const o = obj("entries", p, a.originalId);
                check(
                  o.kind !== "refund" &&
                    o.expense === l.expenseId &&
                    o.state === "posted",
                  "原付款无效",
                );
                run(
                  "insert into allocations values(?,?,?,?,?)",
                  p,
                  l.expenseId,
                  eid,
                  o.id,
                  a.amount,
                );
              }
            } else check(!l.allocations);
          }
          if (b.proof) {
            const match =
              /^data:(image\/(?:png|jpeg|webp));base64,([\w+/=]+)$/.exec(
                b.proof,
              );
            check(match, "凭证仅支持 PNG、JPEG、WebP");
            const bytes = Buffer.from(match[2], "base64");
            check(
              bytes.length > 0 && bytes.length <= 4 * 1024 * 1024,
              "凭证最大 4 MB",
            );
            run("insert into proofs values(?,?,?,?)", p, rid, bytes, match[1]);
          }
        }
        const now = snapshot(actor, p);
        for (const e of now.entries.filter((e) => e.kind !== "refund")) {
          const used = sum(
            now.allocations.filter(
              (a) =>
                a.original === e.id &&
                now.entries.find((r) => r.id === a.refund).state === "posted",
            ),
            (a) => a.amount,
          );
          check(
            used <= (e.state === "posted" ? e.amount : 0),
            "超出可退余额或原款已有退款，请核对",
          );
        }
        check(
          reason ||
            now.expenses.every((x, i) => x.over <= old.expenses[i].over),
          "发生超付，请填写原因",
        );
      } else check(false, "路径错误", 404);
      if (p) run("update projects set revision=revision+1 where id=?", p);
      const { revision } = snapshot(actor, pid);
      run(
        "insert into audit values(?,?,?,?,?,?,?,?,?)",
        pid,
        revision,
        actor,
        new Date().toISOString(),
        op === "apply" && t === "purchases" ? "expenses" : t || "project",
        op === "apply" && t === "purchases" ? after.id : rid,
        JSON.stringify(before),
        JSON.stringify({ ...after, op }),
        reason,
      );
      const result = { id: rid, projectId: pid, revision };
      run(
        "insert into receipts values(?,?,?,?,?)",
        actor,
        p || "",
        key,
        hash,
        JSON.stringify(result),
      );
      db.exec("COMMIT");
      return result;
    } catch (e) {
      db.exec("ROLLBACK");
      if (e.message.includes("UNIQUE constraint"))
        check(false, "记录重复，请检查名称或原付款");
      throw e;
    }
  }
  return {
    write,
    snapshot,
    account: (phone) => get("select * from accounts where identifier=?", phone),
    needsBinding: () =>
      !!get("select 1 from projects where owner_id='owner'") &&
      !get("select 1 from accounts where id='owner'"),
    bindOwner(phone, salt, hash) {
      check(
        /^1[3-9]\d{9}$/.test(phone) &&
          /^[a-f0-9]{64}$/.test(salt) &&
          /^[a-f0-9]{128}$/.test(hash),
        "旧账号资料无效",
      );
      run(
        "insert into accounts(id,identifier,salt,hash,needs_password) values('owner',?,?,?,1)",
        phone,
        salt,
        hash,
      );
    },
    saveAccount: (id, phone, salt, hash) =>
      run(
        "insert into accounts(id,identifier,salt,hash) values(?,?,?,?) on conflict(id) do update set salt=excluded.salt,hash=excluded.hash,needs_password=0",
        id,
        phone,
        salt,
        hash,
      ),
    membership,
    access,
    invitations: (a) =>
      all(
        "select id,name,role,finance from members join projects on projects.id=members.p where user=? and accepted=0",
        a,
      ),
    members(a, p) {
      check(access(a, p).role === "owner", "仅所有者可查看成员", 403);
      return all(
        "select identifier as phone,role,finance,accepted from members join accounts on accounts.id=members.user where p=?",
        p,
      );
    },
    single: () =>
      !get("select 1 from accounts where id<>'owner' limit 1") &&
      !get("select 1 from projects where owner_id<>'owner'"),
    archive: (destination) => run("VACUUM INTO ?", destination),
    backup(actor, destination) {
      check(
        actor === "owner" &&
          !get("select 1 from accounts where id<>'owner' limit 1") &&
          !get("select 1 from projects where owner_id<>?", actor),
        "仅支持单业主备份",
        403,
      );
      run("VACUUM INTO ?", destination);
    },
    close: () => db.close(),
    list: (a) =>
      all(
        "select id,name,revision from projects where owner_id=? or id in (select p from members where user=? and accepted=1) order by rowid desc",
        a,
        a,
      ),
    document(a,p,id){
      check(access(a,p).role==="owner","仅项目所有者可下载资料",403);
      const f=get("select content,metadata from project_records where p=? and id=?",p,id);
      check(f?.content,"未找到资料",404);
      return {data:f.content,mime:JSON.parse(f.metadata).mime};
    },
    proof(a, p, id) {
      check(access(a, p).finance, "无权查看财务凭证", 403);
      const f = get("select * from proofs where p=? and batch=?", p, id);
      check(f, "没有凭证", 404);
      return f;
    },
    constructionPhoto(a, p, id) {
      project(a, p);
      const f = get(
        "select mime,data from construction_photos where p=? and id=?",
        p,
        id,
      );
      check(f, "没有照片", 404);
      return f;
    },
  };
}
