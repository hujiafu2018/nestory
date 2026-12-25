<script setup lang="ts">
import Purchases from "./Purchases.vue";
import Construction from "./Construction.vue";
import {
  constructionSummary,
  type ConstructionState,
} from "../construction.mjs";
import { apiUrl, assetUrl, deploymentError, demoMode } from "./deployment";
import { createDemoApi, importOpening, PERSONAL_KEY } from "./demo.mjs";
import { ref, computed, onMounted } from "vue";
import {
  House,
  Wallet,
  ShoppingBag,
  Hammer,
  UserRound,
  Plus,
  Eye,
  EyeOff,
  ArrowUpRight,
  Receipt,
  Layers,
  CalendarDays,
  X,
  ChevronRight,
  Undo2,
  NotebookPen,
} from "lucide-vue-next";
type Item = { id: string; name: string };
type Expense = Item & {
  category: string;
  space: string;
  plan: number | null;
  estimate: number | null;
  confirmed: number | null;
  net: number;
  due: number;
  over: number;
  forecast: number;
};
type Entry = {
  id: string;
  expense: string;
  kind: string;
  state: string;
  amount: number;
  day: string;
  cutoff: string;
  batch: string;
  proof: number;
  detail_json: string;
};
type Snapshot = Pick<
  InstanceType<typeof Purchases>["$props"]["s"],
  "offers" | "purchases"
> & {
  projectId: string;
  construction: ConstructionState;
  name: string;
  revision: number;
  budget: number | null;
  remaining: number | null;
  forecast: number;
  outstanding: number;
  overpaid: number;
  netPaid: number;
  unallocated: number | null;
  incomplete: boolean;
  unpriced: number;
  expenses: Expense[];
  categories: (Item & { parent: string })[];
  spaces: Item[];
  entries: Entry[];
  plans: {
    id: string;
    day: string;
    expense: string;
    amount: number;
    done: number;
  }[];
  audit: {
    seq: number;
    reason: string;
    action: string;
    at_utc: string;
    object_id: string;
    before_json: string;
    after_json: string;
  }[];
};
const tabs = ["总览", "预算", "采购", "施工", "我的"],
  icons = [House, Wallet, ShoppingBag, Hammer, UserRound];
const themes = ["森林绿", "暖奶咖", "雾霾蓝", "炭黑"],
  colors = ["#31634e", "#845837", "#40668c", "#353538"];
const theme = ref(Number(localStorage.theme || 0)),
  dark = ref(localStorage.dark === "true"),
  hide = ref(localStorage.hide === "true");
function prefs() {
  Object.assign(localStorage, {
    theme: theme.value,
    dark: dark.value,
    hide: hide.value,
  });
}
const reload = () => window.location.reload();
const personal = demoMode && new URLSearchParams(location.search).has("personal");
const demo = demoMode ? createDemoApi(localStorage, personal) : undefined;
const activeProjectKey = personal ? PERSONAL_KEY + ":project" : demoMode ? "nestory:pages-demo:project" : "project";
const hasPersonal = ref(demoMode && !!localStorage.getItem(PERSONAL_KEY));
const picker = ref<HTMLInputElement>();
function switchData(privateMode: boolean) {
  location.assign(location.pathname + (privateMode ? "?personal" : ""));
}
function removePersonal() {
  if (!personal || !confirm("移除本浏览器的个人清单？导入后的修改将丢失，请确认已保留原文件。")) return;
  localStorage.removeItem(PERSONAL_KEY);
  localStorage.removeItem(activeProjectKey);
  switchData(false);
}
async function importFile() {
  const file = picker.value?.files?.[0];
  if (!file || busy.value || !demo || personal) return;
  picker.value!.value = "";
  busy.value = true;
  try {
    if (file.size > 1000000) throw Error("清单超过 1 MB");
    importOpening(localStorage, await file.text());
    switchData(true);
  } catch (e) {
    hasPersonal.value = !!localStorage.getItem(PERSONAL_KEY);
    err.value = e instanceof SyntaxError || e instanceof TypeError ? "无法读取，请选择 Nestory 期初清单 JSON 文件" : (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const csrf = ref(demoMode ? "pages-demo" : ""),
  pw = ref(""),
  page = ref(0),
  sub = ref("预算明细"),
  filter = ref(""),
  spaceMode = ref(false);
const projects = ref<Item[]>([]),
  s = ref<Snapshot>(),
  mode = ref(""),
  busy = ref(false),
  err = ref(""),
  toast = ref(""),
  conflict = ref(false);
const f = ref<Record<string, string>>({}),
  pending = ref(false),
  key = ref(""),
  proof = ref(""),
  reading = ref(false);
const fmt = (n: number | null) =>
  n == null
    ? "—"
    : hide.value
      ? "••••"
      : "¥" + (n / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2 });
const raw = (n: number | null) => (n === null ? "" : String(n / 100));
function cents(v: string) {
  if (!v) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(v)) throw Error("金额最多两位小数");
  const [a, b = ""] = v.split(".");
  return Number(a + b.padEnd(2, "0"));
}
const exp = (id: string) => s.value?.expenses.find((x) => x.id === id);
const leaf = computed(
  () =>
    s.value?.categories.filter(
      (x) => !s.value?.categories.some((c) => c.parent === x.id),
    ) || [],
);
const items = computed(
  () =>
    s.value?.expenses.filter(
      (x) =>
        !filter.value ||
        (spaceMode.value ? x.space || "all" : x.category) === filter.value,
    ) || [],
);
const originals = computed(
  () =>
    s.value?.entries.filter(
      (x) =>
        x.expense === f.value.expenseId &&
        x.kind !== "refund" &&
        x.state === "posted",
    ) || [],
);
const plans = computed(
  () =>
    s.value?.plans
      .filter((x) => !x.done)
      .sort((a, b) => a.day.localeCompare(b.day)) || [],
);
const work = computed(() =>
  s.value ? constructionSummary(s.value.construction) : null,
);
const constructionTab = ref("阶段");
function goConstruction(tab = "阶段") {
  constructionTab.value = tab;
  go(3);
}
const kind = (e: Entry) =>
  e.kind === "refund" ? "退款" : e.kind === "opening" ? "期初" : "付款";
const state = (e: Entry) =>
  e.state === "void" ? "已作废" : e.state === "pending" ? "待确认" : "已入账";
const today = () => new Date().toLocaleDateString("sv-SE");
let seq = 0,
  lastPayload = "",
  timer = 0;
const editing = ref(false);
const initializing = ref(demoMode);
async function sendPurchase(
  path: string,
  body: unknown,
  k: string,
  rev: number,
) {
  const id = s.value!.projectId;
  seq++;
  await api("projects/" + id + "/" + path, body, "POST", k, rev);
  await load(id);
  if (err.value) throw Error("已提交，刷新失败。请重试或刷新页面");
}
async function api(
  path: string,
  data?: unknown,
  method = "POST",
  requestKey = key.value,
  version = s.value?.revision || 0,
) {
  if (demo) {
    try {
      return await demo.request(path, data, method, requestKey, version);
    } catch (e) {
      if ((e as { status?: number }).status === 412) conflict.value = true;
      throw e;
    }
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-CSRF": csrf.value,
    "Idempotency-Key": requestKey,
    "If-Match": String(version),
  };
  const r = await fetch(apiUrl(path), {
    method: data ? method : "GET",
    credentials: "include",
    headers,
    body: JSON.stringify(data),
  });
  if (!r.headers.get("content-type")?.includes("application/json")) {
    throw Error("API 响应格式异常，请检查服务地址");
  }
  const result = await r.json();
  if (!r.ok) {
    if (r.status === 401) csrf.value = "";
    if (r.status === 412) conflict.value = true;
    throw Error(result.message);
  }
  return result;
}
function error(e: unknown) {
  err.value =
    e instanceof TypeError
      ? "网络连接中断，请重试"
      : String((e as Error).message);
}
async function load(id?: string) {
  const n = ++seq;
  try {
    const list: Item[] = await api("projects");
    const next =
      list.find(
        (x) =>
          x.id ===
          (id || s.value?.projectId || localStorage.getItem(activeProjectKey)),
      ) || list[0];
    const snap = next
      ? await api("projects/" + next.id + "/overview")
      : undefined;
    if (n !== seq) return;
    projects.value = list;
    s.value = snap;
    if (next) localStorage.setItem(activeProjectKey, next.id);
    err.value = "";
    conflict.value = false;
  } catch (e) {
    error(e);
  }
}
async function login() {
  try {
    csrf.value = (await api("login", { password: pw.value })).csrf;
    pw.value = "";
    await load();
  } catch (e) {
    error(e);
  }
}
onMounted(async () => {
  try {
    csrf.value = (await api("session")).csrf;
    await load();
  } catch (e) {
    if ((e as Error).message !== "请登录") error(e);
  } finally {
    initializing.value = false;
  }
  window.addEventListener("focus", () => {
    if (csrf.value && !mode.value && !editing.value && !busy.value) load();
  });
});
function resetDemo() {
  if (
    !demo ||
    !window.confirm("恢复示例后，本浏览器中的演示修改将被清除。确定恢复？")
  )
    return;
  try {
    demo.reset();
    localStorage.removeItem(activeProjectKey);
    reload();
  } catch (e) {
    error(e);
  }
}
function viewDemoProof(batch: string, construction = false) {
  if (!demo || !s.value) return;
  try {
    const data = construction
      ? demo.constructionPhoto(s.value.projectId, batch)
      : demo.proof(s.value.projectId, batch);
    const [head, encoded] = data.split(",");
    const mime = /^data:(image\/(?:png|jpeg|webp));base64$/.exec(head)?.[1];
    if (!mime) throw Error("凭证格式无效");
    const blob = new Blob(
      [Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))],
      { type: mime },
    );
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    error(e);
  }
}
function viewConstructionPhoto(id: string) {
  if (!s.value) return;
  if (demo) viewDemoProof(id, true);
  else
    window.open(
      apiUrl("projects/" + s.value.projectId + "/construction-photos/" + id),
      "_blank",
      "noopener,noreferrer",
    );
}
function go(i: number, t = "预算明细") {
  editing.value = false;
  page.value = i;
  if (i !== 3) constructionTab.value = "阶段";
  sub.value = t;
  filter.value = "";
  window.scrollTo(0, 0);
}
function open(m: string, x?: Expense, e?: Entry) {
  if (hide.value && !["空间", "分类"].includes(m)) {
    err.value = "请先点眼睛图标关闭金额隐藏";
    return;
  }
  mode.value = m;
  err.value = "";
  conflict.value = false;
  pending.value = false;
  proof.value = "";
  lastPayload = "";
  f.value = {
    name: "",
    amount: "",
    day: today(),
    categoryId: leaf.value[0]?.id || "",
    spaceId: "",
    expenseId: x?.id || s.value?.expenses[0]?.id || "",
    batch: e?.batch || "",
    originalId: "",
    parentId: "",
  };
  if (m === "修改费用" && x)
    Object.assign(f.value, {
      name: x.name,
      categoryId: x.category,
      spaceId: x.space || "",
      plan: raw(x.plan),
      confirmed: raw(x.confirmed),
      estimate: raw(x.estimate),
    });
  if (m === "项目设置" && s.value)
    Object.assign(f.value, { name: s.value.name, budget: raw(s.value.budget) });
}
async function upload(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0];
  proof.value = "";
  err.value = "";
  if (!file) return;
  if (file.size > 4194304) {
    err.value = "图片须小于 4 MB";
    (ev.target as HTMLInputElement).value = "";
    return;
  }
  reading.value = true;
  const r = new FileReader();
  r.onload = () => {
    proof.value = String(r.result);
  };
  r.onerror = () => (err.value = "读取图片失败");
  r.onloadend = () => (reading.value = false);
  r.readAsDataURL(file);
}
async function save() {
  if (busy.value) return;
  busy.value = true;
  err.value = "";
  seq++;
  try {
    const v = f.value,
      m = mode.value;
    let path = "projects/" + s.value?.projectId,
      method = "POST",
      body: unknown = { name: v.name };
    if (m === "创建项目" || m === "项目设置") {
      if (m === "创建项目") path = "projects";
      else method = "PUT";
      body = { name: v.name, budget: cents(v.budget) };
    } else if (m === "分类") {
      path += "/categories";
      body = { name: v.name, parentId: v.parentId || null };
    } else if (m === "空间") path += "/spaces";
    else if (m.includes("费用")) {
      path += "/expenses";
      if (m === "修改费用") {
        method = "PUT";
        path += "/" + v.expenseId;
      }
      body = {
        name: v.name,
        categoryId: v.categoryId,
        spaceId: v.spaceId || null,
        plan: cents(v.plan),
        estimate: cents(v.estimate),
        confirmed: cents(v.confirmed),
        reason: v.reason,
      };
    } else if (m === "作废" || m === "确认入账") {
      path += "/batches/" + v.batch + (m === "作废" ? "/void" : "/post");
      body = { reason: v.reason };
    } else if (m === "关闭计划") {
      path += "/plans/" + v.id;
      body = { done: true };
    } else if (m === "付款计划") {
      path += "/plans";
      body = { expenseId: v.expenseId, amount: cents(v.amount), day: v.day };
    } else {
      path += "/batches";
      const amount = cents(v.amount);
      body = {
        total: amount,
        kind: m === "退款" ? "refund" : m === "期初" ? "opening" : "payment",
        state: pending.value ? "pending" : "posted",
        lines: [
          {
            amount,
            expenseId: v.expenseId,
            allocations:
              m === "退款" ? [{ originalId: v.originalId, amount }] : undefined,
          },
        ],
        [m === "期初" ? "cutoff" : "day"]: v.day,
        reason: v.reason,
        note: v.note,
        proof: proof.value || undefined,
      };
    }
    const sig = path + JSON.stringify(body);
    if (lastPayload !== sig) {
      key.value = crypto.randomUUID();
      lastPayload = sig;
    }
    const result = await api(path, body, method);
    mode.value = "";
    proof.value = "";
    if (m === "创建项目") go(0);
    await load(result.projectId);
    toast.value = "已保存";
    clearTimeout(timer);
    timer = window.setTimeout(() => (toast.value = ""), 1600);
  } catch (e) {
    error(e);
  } finally {
    busy.value = false;
  }
}
const transaction = computed(() =>
  ["付款", "期初", "退款"].includes(mode.value),
);
</script>
<template>
  <div class="shell" :class="{ dark }" :style="{ '--green': colors[theme] }">
    <header>
      <div class="row wrap">
        <strong class="brand"><House />Nestory</strong>
        <nav v-if="csrf && s">
          <button
            v-for="(t, i) in tabs"
            :class="{ on: i === page }"
            @click="go(i)"
          >
            <component :is="icons[i]" />{{ t }}
          </button>
        </nav>
        <button
          :aria-label="hide ? '显示金额' : '隐藏金额'"
          @click="
            hide = !hide;
            prefs();
          "
        >
          <component :is="hide ? EyeOff : Eye" />
        </button>
      </div>
    </header>
    <main class="wrap">
      <p class="demo-notice" v-if="demoMode">
        <template v-if="personal">
          个人清单仅存此浏览器，清除网站数据后会丢失。
          <button @click="switchData(false)">返回演示</button>
        </template>
        <template v-else>
          公开演示 · 修改仅存此浏览器
          <button v-if="hasPersonal" @click="switchData(true)">打开个人清单</button>
          <button v-else :disabled="busy" @click="picker?.click()">导入个人清单</button>
          <input ref="picker" type="file" hidden style="display:none" accept=".json,application/json" @change="importFile" />
          <button v-if="err && !s" @click="resetDemo">恢复示例</button>
        </template>
      </p>
      <p class="warn" v-if="err && (!mode || !csrf)">
        {{ err }} <button v-if="csrf" @click="load()">重新加载</button>
      </p>
      <p v-if="initializing">正在准备演示项目…</p>
      <div v-else-if="!csrf || !s" class="intro card">
        <img :src="assetUrl('home.png')" alt="住宅手绘图" />
        <article>
          <small>NESTORY　 /　 我的装修手册</small>
          <h1>{{ csrf ? "创建第一个项目" : "欢迎回家" }}</h1>
          <p>
            {{
              csrf
                ? "从空白账本开始，预算可以稍后填写。"
                : "登录后查看你的装修项目和收支。"
            }}
          </p>
          <form v-if="!csrf" @submit.prevent="login">
            <input
              type="password"
              autocomplete="current-password"
              placeholder="业主口令"
              required
              v-model="pw"
              :disabled="!!deploymentError"
            /><button class="primary" :disabled="!!deploymentError">
              登录 <ArrowUpRight />
            </button>
          </form>
          <button v-else class="primary" @click="open('创建项目')">
            创建项目 <Plus />
          </button>
        </article>
      </div>
      <template v-else>
        <div class="row title">
          <h1>{{ page ? tabs[page] : s.name }}</h1>
          <select
            aria-label="切换项目"
            :value="s.projectId"
            @change="
              go(0);
              load(($event.target as HTMLSelectElement).value);
            "
          >
            <option v-for="p in projects" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
        <div class="grid">
          <section v-if="!page || page === 1">
            <div v-if="!page" class="hero">
              <div>
                <small>项目进度</small>
                <h2>
                  {{
                    work?.total
                      ? `${work.completed} / ${work.total} 阶段完成`
                      : s.entries.length
                        ? "记账中"
                        : "筹备中"
                  }}
                </h2>
                <p>
                  {{ s.spaces.length }} 个空间 · {{ s.expenses.length }} 项费用
                </p>
                <button
                  @click="
                    go(1);
                    spaceMode = true;
                  "
                >
                  空间视图 <ArrowUpRight />
                </button>
              </div>
            </div>
            <div class="card">
              <div class="row">
                <strong>{{
                  s.incomplete ? "结余上限 · 估算待补全" : "预计剩余预算"
                }}</strong><button @click="open('项目设置')">
                  总预算 {{ fmt(s.budget) }} <ChevronRight />
                </button>
              </div>
              <div class="big" :class="{ danger: (s.remaining ?? 0) < 0 }">
                {{ fmt(s.remaining) }}
              </div>
              <div
                class="bar"
                v-if="
                  s.budget &&
                  !hide &&
                  !s.unpriced &&
                  !s.overpaid &&
                  s.forecast <= s.budget
                "
              >
                <i :style="{ width: (s.netPaid / s.budget) * 100 + '%' }"></i
                ><i
                  :style="{ width: (s.outstanding / s.budget) * 100 + '%' }"
                ></i>
              </div>
              <div class="stats">
                <button @click="go(1, '资金流水')">
                  净已付<b>{{ fmt(s.netPaid) }}</b></button
                ><button @click="go(1, '待付')">
                  确认待付<b>{{ fmt(s.outstanding) }}</b></button
                ><button @click="go(1)">
                  预计支出<b>{{ fmt(s.forecast) }}</b>
                </button>
              </div>
              <p v-if="page">
                未分配 {{ fmt(s.unallocated) }}
                {{
                  s.expenses.some((x) => x.plan === null)
                    ? " · 部分计划未填"
                    : ""
                }}
              </p>
              <button
                v-if="s.overpaid || s.unpriced"
                class="warn"
                @click="go(1, '待核对')"
              >
                {{ s.unpriced }} 项未定价
                <span v-if="s.overpaid"> · 超付 {{ fmt(s.overpaid) }}</span
                ><ChevronRight />
              </button>
            </div>
            <div class="quick card">
              <button
                v-for="(m, i) in ['付款', '新增费用', '退款', '付款计划']"
                @click="open(m)"
              >
                <component
                  :is="[Receipt, NotebookPen, Undo2, CalendarDays][i]"
                />{{ m === "付款" ? "记一笔" : m }}
              </button>
            </div>
            <div class="row" v-if="page === 1">
              <button @click="open('分类')"><Plus />分类</button
              ><button @click="open('空间')"><Plus />空间</button
              ><button @click="open('期初')">期初补录</button>
            </div>
          </section>
          <section v-if="!page">
            <div
              class="card"
              v-if="work?.total || work?.issues || work?.inspections"
            >
              <div class="row">
                <h2>施工进展</h2>
                <button @click="goConstruction()">
                  查看阶段 <ChevronRight />
                </button>
              </div>
              <p>
                总体进度
                {{ work?.progress === null ? "待补全" : work?.progress + "%" }}
              </p>
              <div v-if="work?.progress !== null" class="bar">
                <i :style="{ width: work?.progress + '%' }" />
              </div>
              <button
                v-if="work?.issues"
                class="line"
                @click="goConstruction('整改')"
              >
                {{ work.issues }} 项待整改 / 复验 <ChevronRight />
              </button>
              <button
                v-if="work?.inspections"
                class="line"
                @click="goConstruction('验收')"
              >
                {{ work.inspections }} 场未完成验收 <ChevronRight />
              </button>
            </div>
            <div class="card">
              <div class="row">
                <h2>待处理事项</h2>
                <button @click="go(1, '付款计划')">
                  全部计划 <ChevronRight />
                </button>
              </div>
              <button class="line" v-if="!leaf.length" @click="open('分类')">
                添加首个预算分类 <Plus />
              </button>
              <button
                class="line"
                v-else-if="!s.expenses.length"
                @click="open('新增费用')"
              >
                添加第一项费用 <Plus />
              </button>
              <button
                v-if="s.entries.some((e) => e.state === 'pending')"
                class="line"
                @click="go(1, '资金流水')"
              >
                有待确认流水 <ChevronRight />
              </button>
              <button
                class="line"
                v-for="p in plans.slice(0, 3)"
                @click="
                  open('付款', exp(p.expense));
                  f.amount = raw(p.amount);
                "
              >
                {{ exp(p.expense)?.name }} · {{ fmt(p.amount) }}
                <small :class="{ danger: p.day < today() }">{{ p.day }}</small>
              </button>
              <p
                v-if="
                  !plans.length &&
                  s.expenses.length &&
                  !s.entries.some((e) => e.state === 'pending')
                "
              >
                暂无待处理事项
              </p>
            </div>
            <div class="card">
              <div class="row">
                <h2>近期流水</h2>
                <button @click="go(1, '资金流水')">
                  全部 <ChevronRight />
                </button>
              </div>
              <p v-if="!s.entries.length">登记付款后，可在这里查看最新记录。</p>
              <button
                class="line"
                v-for="e in s.entries.slice(0, 5)"
                @click="go(1, '资金流水')"
              >
                <span
                  >{{ exp(e.expense)?.name
                  }}<small
                    >{{ e.day || e.cutoff }} · {{ state(e) }}</small
                  ></span
                >{{ kind(e) }} {{ fmt(e.amount) }}
              </button>
            </div>
          </section>
          <section class="card" v-if="page === 1">
            <div class="scroll">
              <button
                v-for="t in [
                  '预算明细',
                  '资金流水',
                  '付款计划',
                  '待付',
                  '待核对',
                ]"
                :class="{ on: sub === t }"
                @click="
                  sub = t;
                  filter = '';
                "
              >
                {{ t }}
              </button>
            </div>
            <template v-if="sub === '资金流水'">
              <p v-if="!s.entries.length">暂无流水</p>
              <article class="record" v-for="e in s.entries">
                <div class="row">
                  <b>{{ exp(e.expense)?.name }}</b>{{ kind(e) }}
                  {{ fmt(e.amount) }}
                </div>
                <small
                  >{{ e.day || e.cutoff }} · {{ state(e) }} ·
                  {{ e.id.slice(0, 6) }}</small
                >
                <p v-if="!hide">
                  {{ JSON.parse(e.detail_json).note }}
                  {{ JSON.parse(e.detail_json).reason }}
                </p>
                <div class="actions">
                  <a
                    v-if="e.proof && !hide && !demoMode"
                    :href="
                      apiUrl('projects/' + s.projectId + '/proofs/' + e.batch)
                    "
                    target="_blank"
                    >查看凭证</a
                  >
                  <button
                    v-else-if="e.proof && !hide && demoMode"
                    @click="viewDemoProof(e.batch)"
                  >
                    查看凭证
                  </button>
                  <button
                    v-if="e.state === 'pending'"
                    @click="open('确认入账', undefined, e)"
                  >
                    确认入账
                  </button>
                  <button
                    v-if="e.state === 'posted' && e.kind !== 'refund'"
                    @click="
                      open('退款', exp(e.expense));
                      f.originalId = e.id;
                    "
                  >
                    退款
                  </button>
                  <button
                    v-if="e.state !== 'void'"
                    @click="open('作废', undefined, e)"
                  >
                    作废
                  </button>
                </div>
              </article></template
            >
            <template v-else-if="sub === '付款计划'"
              ><p>计划仅作提醒，登记付款后请单独关闭提醒。</p>
              <div class="line" v-for="p in plans">
                <span
                  >{{ exp(p.expense)?.name }} · {{ fmt(p.amount)
                  }}<small>{{ p.day }}</small></span
                ><button
                  @click="
                    open('关闭计划');
                    f.id = p.id;
                  "
                >
                  关闭计划
                </button>
              </div>
              <button @click="open('付款计划')">
                <Plus />添加计划
              </button></template
            >
            <template v-else>
              <div class="row">
                <button
                  @click="
                    spaceMode = !spaceMode;
                    filter = '';
                  "
                >
                  <Layers />{{ spaceMode ? "按空间" : "按分类" }}
                </button>
                <select v-model="filter">
                  <option value="">全部</option>
                  <option v-if="spaceMode" value="all">全屋公共</option>
                  <option
                    v-for="x in spaceMode ? s.spaces : leaf"
                    :value="x.id"
                  >
                    {{ x.name }}
                  </option>
                </select>
              </div>
              <p v-if="!items.length">暂无费用明细</p>
              <article
                class="record"
                v-for="x in items.filter((x) =>
                  sub === '待付'
                    ? x.due
                    : sub === '待核对'
                      ? x.over || x.confirmed === null
                      : true,
                )"
              >
                <div class="row">
                  <b>{{ x.name }}</b><strong>{{
                    x.confirmed === null ? "未定价" : fmt(x.confirmed)
                  }}</strong>
                </div>
                <small
                  >{{ leaf.find((y) => y.id === x.category)?.name }} ·
                  {{
                    s.spaces.find((y) => y.id === x.space)?.name || "全屋公共"
                  }}
                  · 计划 {{ fmt(x.plan) }}</small
                >
                <p>
                  已付 {{ fmt(x.net) }}　待付
                  {{ fmt(x.confirmed === null ? null : x.due) }}
                  <span class="danger" v-if="x.over"
                    >超付 {{ fmt(x.over) }}</span
                  >
                </p>
                <div class="actions">
                  <button @click="open('修改费用', x)">修改费用</button
                  ><button @click="open('付款', x)">登记付款</button>
                </div>
              </article></template
            >
          </section>
          <Purchases
            v-if="page === 2"
            :key="s.projectId"
            :s="s"
            :leaf="leaf"
            :hide="hide"
            :fmt="fmt"
            :cents="cents"
            :send="sendPurchase"
            @editing="editing = $event"
            @budget="
              go(1);
              open('分类');
            "
            @refresh="load()"
          />
          <Construction
            v-if="page === 3"
            :key="s.projectId + constructionTab"
            :c="s.construction"
            :spaces="s.spaces"
            :revision="s.revision"
            :initial-tab="constructionTab"
            :send="sendPurchase"
            :view-photo="viewConstructionPhoto"
            @editing="editing = $event"
            @refresh="load()"
          />
          <template v-if="page === 4"
            ><section class="card">
              <h2>项目管理 · 所有者</h2>
              <button
                class="line"
                v-for="t in ['项目设置', '空间', '分类', '创建项目']"
                @click="open(t)"
              >
                {{ t }}<ChevronRight />
              </button>
              <details>
                <summary>操作记录</summary>
                <p v-for="a in s.audit">
                  {{ new Date(a.at_utc).toLocaleString() }} · {{ a.action }}
                  {{ hide ? "" : a.reason
                  }}<small
                    v-if="
                      !hide &&
                      a.action === 'expenses' &&
                      JSON.parse(a.before_json)
                    "
                    >确认额 {{ fmt(JSON.parse(a.before_json).confirmed) }} →
                    {{ fmt(JSON.parse(a.after_json).confirmed) }}</small
                  >
                </p>
              </details>
            </section>
            <section class="card">
              <h2>显示与偏好</h2>
              <div class="actions">
                <button
                  v-for="(c, i) in themes"
                  :class="{ on: theme === i }"
                  @click="
                    theme = i;
                    prefs();
                  "
                >
                  {{ c }}
                </button>
              </div>
              <button
                class="line"
                @click="
                  dark = !dark;
                  prefs();
                "
              >
                深色模式 <span>{{ dark ? "开" : "关" }}</span></button
              ><button
                class="line"
                @click="
                  hide = !hide;
                  prefs();
                "
              >
                隐藏金额 <span>{{ hide ? "开" : "关" }}</span>
              </button>
              <button v-if="personal" @click="removePersonal">移除此设备上的个人清单</button>
              <button v-else-if="demoMode" @click="resetDemo">恢复演示数据</button>
              <button
                v-else
                @click="api('logout', {}).then(reload).catch(error)"
              >
                退出登录
              </button>
            </section></template
          >
        </div></template
      >
    </main>
    <div v-if="mode && csrf" class="mask">
      <form class="sheet" @submit.prevent="save">
        <div class="row">
          <h2>{{ mode }}</h2>
          <button
            type="button"
            aria-label="取消"
            :disabled="busy"
            @click="
              mode = '';
              err = '';
            "
          >
            <X />
          </button>
        </div>
        <template v-if="mode.includes('费用') && !leaf.length"
          ><p>记账前需要一个预算分类。</p>
          <button type="button" @click="open('分类')">先建分类 <Plus /></button
        ></template>
        <template
          v-else-if="
            (transaction || mode === '付款计划') && !s?.expenses.length
          "
          ><button type="button" @click="open('新增费用')">
            先添加费用 <Plus /></button
        ></template>
        <template v-else>
          <label
            v-if="
              !transaction &&
              !['付款计划', '关闭计划', '作废', '确认入账'].includes(mode)
            "
            >名称<input
              v-model="f.name"
              required
              maxlength="100"
              placeholder="填写名称"
          /></label>
          <label v-if="mode.includes('项目')"
            >总预算（元）<input
              inputmode="decimal"
              placeholder="可暂不设置"
              v-model="f.budget"
          /></label>
          <label v-if="mode === '分类'"
            >上级分类<select v-model="f.parentId">
              <option value="">一级分类</option>
              <option v-for="x in s?.categories" :value="x.id">
                {{ x.name }}
              </option>
            </select></label
          >
          <template v-if="mode.includes('费用')">
            <label
              >分类<select v-model="f.categoryId" required>
                <option v-for="x in leaf" :value="x.id">{{ x.name }}</option>
              </select></label
            >
            <label
              >空间<select v-model="f.spaceId">
                <option value="">全屋公共</option>
                <option v-for="x in s?.spaces" :value="x.id">
                  {{ x.name }}
                </option>
              </select></label
            >
            <label
              v-for="(v, k) in {
                plan: '计划预算',
                estimate: '最新估算',
                confirmed: '确认应付',
              }"
              >{{ v }}（元）<input
                inputmode="decimal"
                v-model="f[k]"
                placeholder="未确定可留空" /></label
          ></template>
          <template v-if="transaction || mode === '付款计划'">
            <label
              >金额（元）<input
                required
                inputmode="decimal"
                v-model="f.amount"
                placeholder="0.00"
            /></label>
            <label
              >费用项目<select
                required
                v-model="f.expenseId"
                @change="f.originalId = ''"
              >
                <option v-for="x in s?.expenses" :value="x.id">
                  {{ x.name }}
                </option>
              </select></label
            >
            <label v-if="mode === '退款'"
              >原付款<select v-model="f.originalId" required>
                <option value="">选择原付款</option>
                <option v-for="e in originals" :value="e.id">
                  {{ e.day || e.cutoff }} · {{ fmt(e.amount) }} ·
                  {{ e.id.slice(0, 6) }}
                </option>
              </select></label
            >
            <label
              >{{ mode === "期初" ? "期初截止日" : "日期"
              }}<input type="date" required v-model="f.day"
            /></label>
            <template v-if="transaction"
              ><label
                ><input type="checkbox" v-model="pending" />
                暂未到账，保存为待确认</label
              ><label
                >凭证（选填）<input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  @change="upload" /></label
              ><input v-model="f.note" placeholder="备注（选填）" /></template
          ></template>
          <label
            v-if="
              transaction || ['修改费用', '作废', '确认入账'].includes(mode)
            "
            >原因<input
              v-model="f.reason"
              :placeholder="
                ['修改费用', '作废'].includes(mode)
                  ? '请填写原因'
                  : '超付时必填'
              "
          /></label>
          <p v-if="mode === '作废'">
            将作废整批流水并重新计算余额，历史记录会保留。
          </p>
          <p v-if="err" class="warn">{{ err }}</p>
          <button type="button" v-if="conflict" @click="load()">
            刷新并保留输入
          </button>
          <button v-else class="primary" :disabled="busy || reading">
            {{ busy ? "正在保存…" : "确认" + mode }}
          </button></template
        >
      </form>
    </div>
    <div class="toast" v-if="toast">{{ toast }}</div>
  </div>
</template>
