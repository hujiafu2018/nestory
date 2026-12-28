<script setup lang="ts">
import BudgetList from "./BudgetList.vue";
import FlowList from "./FlowList.vue";
import { kind, state, type Entry } from "./flowView";
import type { Expense } from "./budgetView";
import Members from "./Members.vue";
import DataPanel from "./DataPanel.vue";
import {
  Folders,
  Palette,
  Settings2,
  History,
  LogOut,
  Check,
  Pencil,
} from "lucide-vue-next";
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
  MoreHorizontal,
  CalendarDays,
  X,
  ChevronRight,
  Undo2,
  NotebookPen,
} from "lucide-vue-next";
type Item = { id: string; name: string };
type Snapshot = Pick<
  InstanceType<typeof Purchases>["$props"]["s"],
  "offers" | "purchases"
> & {
  permission?: { role: string; finance: boolean };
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
const actionNames: Record<string, string> = {
  membership: "成员权限",
  project: "项目设置",
  spaces: "空间",
  categories: "预算分类",
  expenses: "费用明细",
  purchases: "采购",
  plans: "付款计划",
  batches: "资金流水",
  construction: "施工",
};
const themes = [
  { id: "forest", name: "森林绿" },
  { id: "coffee", name: "暖奶咖" },
  { id: "blue", name: "雾霾蓝" },
  { id: "charcoal", name: "炭黑" },
] as const;
const savedTheme = Number(localStorage.theme || 0);
const theme = ref(themes[savedTheme] ? savedTheme : 0),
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
const personal =
  demoMode && new URLSearchParams(location.search).has("personal");
const demo = demoMode ? createDemoApi(localStorage, personal) : undefined;
const activeProjectKey = personal
  ? PERSONAL_KEY + ":project"
  : demoMode
    ? "nestory:pages-demo:project"
    : "project";
const hasPersonal = ref(demoMode && !!localStorage.getItem(PERSONAL_KEY));
const picker = ref<HTMLInputElement>();
function switchData(privateMode: boolean) {
  location.assign(location.pathname + (privateMode ? "?personal" : ""));
}
function removePersonal() {
  if (
    !personal ||
    !confirm(
      "移除本浏览器的个人清单？所有个人项目及修改将丢失，请确认已下载最新完整备份。",
    )
  )
    return;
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
    err.value =
      e instanceof SyntaxError || e instanceof TypeError
        ? "无法读取，请选择 Nestory 期初清单 JSON 文件"
        : (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const csrf = ref(demoMode ? "pages-demo" : ""),
  pw = ref(""),
  page = ref(0),
  sub = ref("预算明细"),
  spaceMode = ref(false);
type Session = {
  csrf: string;
  phone?: string;
  single?: boolean;
  invitations?: Array<Item & { role: string; finance: number }>;
  archive?: {
    enabled: boolean;
    failed: boolean;
    local?: string;
    remote?: boolean;
    uploaded?: string;
  };
};
const identity = ref<Session>({ csrf: "" });
// Pre-phone services can still serve newly built assets after the schema upgrade.
const legacySession = computed(
  () => !demoMode && !!identity.value.csrf && !identity.value.phone,
);
const role = computed(() => s.value?.permission?.role || "owner");
const restricted = computed(() => s.value?.permission?.finance === false);
const roleName: Record<string, string> = {
  owner: "项目所有者",
  viewer: "访客",
  manager: "管理人",
  editor: "施工协作者",
};
const localRegistration =
  !demoMode && document.documentElement.hasAttribute("data-local-registration");
const firstLogin = ref(false),
  newPassword = ref("");
const authMode = ref("login"),
  phone = ref(""),
  code = ref(""),
  notice = ref("");
const verifying = computed(() =>
  ["register", "reset"].includes(authMode.value),
);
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
const budgetMetrics = [
  {
    field: "forecast",
    label: "预计支出",
    tab: "预算明细",
  },
  {
    field: "netPaid",
    label: "已支出",
    tab: "资金流水",
  },
  {
    field: "outstanding",
    label: "待付款",
    tab: "待付",
  },
] as const;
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
const today = () => new Date().toLocaleDateString("sv-SE");
let seq = 0,
  lastPayload = "",
  timer = 0;
const editing = ref(false);
const initializing = ref(true);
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
    if (r.status === 404 && path.endsWith("/overview")) s.value = undefined;
    if (r.status === 401) {
      editingName.value = false;
      nickname.value =
        localStorage.getItem(activeProjectKey + ":nickname") || "";
      f.value = {};
      proof.value = "";
      s.value = undefined;
      mode.value = "";
      identity.value = { csrf: "" };
      editing.value = false;
      page.value = 0;
      if (csrf.value) err.value = "登录已失效，请重新登录";
      csrf.value = "";
      showPassword.value = false;
      seq++;
    }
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
async function switchProject(id: string) {
  await load(id);
  go(restricted.value ? 3 : 0);
}
async function load(id?: string) {
  const n = ++seq;
  try {
    const session: Session | undefined = demoMode
      ? undefined
      : await api("session");
    const list: (Item & { revision: number })[] = await api("projects");
    const next =
      list.find(
        (x) =>
          x.id ===
          (id || s.value?.projectId || localStorage.getItem(activeProjectKey)),
      ) || list[0];
    const snap =
      next &&
      next.id === s.value?.projectId &&
      next.revision === s.value?.revision &&
      !demoMode &&
      !conflict.value
        ? s.value
        : next
          ? await api("projects/" + next.id + "/overview")
          : undefined;
    if (n !== seq) return;
    if (session) {
      const changed = identity.value.phone !== session.phone;
      identity.value = session;
      if (changed)
        nickname.value = localStorage.getItem(nicknameKey.value) || "";
    }
    if (
      s.value &&
      (snap?.projectId !== s.value.projectId ||
        snap?.permission?.role !== role.value ||
        snap?.permission?.finance !== s.value.permission?.finance)
    ) {
      spaceMode.value = false;
      editing.value = false;
      mode.value = "";
      constructionTab.value = "阶段";
    }
    projects.value = list;
    s.value =
      snap?.permission?.finance === false
        ? {
            expenses: [],
            categories: [],
            plans: [],
            entries: [],
            audit: [],
            ...snap,
          }
        : snap;
    if (restricted.value && page.value < 3) page.value = 3;
    if (!snap) page.value = 0;
    if (next) localStorage.setItem(activeProjectKey, next.id);
    err.value = "";
    conflict.value = false;
  } catch (e) {
    error(e);
  }
}
const showPassword = ref(false),
  authBusy = ref(false);
const nicknameKey = computed(
  () => activeProjectKey + ":nickname" + (identity.value.phone || ""),
);
const nickname = ref(localStorage.getItem(nicknameKey.value) || "");
const nicknameInput = ref(nickname.value),
  editingName = ref(false);
function saveName() {
  try {
    localStorage.setItem(nicknameKey.value, nicknameInput.value.trim());
    nickname.value = nicknameInput.value.trim();
    editingName.value = false;
  } catch (e) {
    error(e);
  }
}
async function createFromSheet(
  name: string,
  rows: unknown[],
  requestKey: string,
) {
  const result = await api("projects", { name, rows }, "POST", requestKey, 0);
  await load(result.projectId);
  if (err.value) throw Error("项目已创建，请刷新页面");
  go(0);
}
async function logout() {
  if (authBusy.value) return;
  authBusy.value = true;
  try {
    await api("logout", {});
    reload();
  } catch (e) {
    error(e);
  } finally {
    authBusy.value = false;
  }
}

function switchAuth(tab: string) {
  authMode.value = tab;
  pw.value = "";
  code.value = "";
  firstLogin.value = false;
  newPassword.value = "";
  showPassword.value = false;
  err.value = "";
  notice.value = "";
}
async function sendCode() {
  if (authBusy.value) return;
  authBusy.value = true;
  err.value = "";
  notice.value = "";
  try {
    await api("phone-code", { purpose: authMode.value, phone: phone.value });
    notice.value = "验证码已发送，10 分钟内有效。";
  } catch (e) {
    error(e);
  } finally {
    authBusy.value = false;
  }
}
async function respond(id: string, action: string) {
  if (authBusy.value) return;
  authBusy.value = true;
  try {
    await api("projects/" + id + "/members", { action });
    await load(action === "accept" ? id : undefined);
  } catch (e) {
    error(e);
  } finally {
    authBusy.value = false;
  }
}
async function login() {
  if (authBusy.value || !pw.value || deploymentError) return;
  notice.value = "";
  authBusy.value = true;
  err.value = "";
  showPassword.value = false;
  try {
    if (verifying.value) {
      await api("phone-verify", {
        purpose: authMode.value,
        phone: phone.value,
        password: pw.value,
        code: code.value,
      });
      switchAuth("login");
      notice.value = "设置成功，请使用手机号和密码登录。";
      return;
    }
    const result = await api("login", {
      phone: phone.value,
      password: pw.value,
      newPassword: firstLogin.value ? newPassword.value : undefined,
    });
    if (result.needsPassword) {
      firstLogin.value = true;
      return;
    }
    csrf.value = result.csrf;
    firstLogin.value = false;
    newPassword.value = "";
    pw.value = "";
    await load();
  } catch (e) {
    error(e);
  } finally {
    authBusy.value = false;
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
  let polling = false;
  async function refresh() {
    if (
      polling ||
      document.hidden ||
      !csrf.value ||
      mode.value ||
      editing.value ||
      busy.value ||
      authBusy.value ||
      editingName.value
    )
      return;
    polling = true;
    try {
      await load();
    } finally {
      polling = false;
    }
  }
  window.addEventListener("focus", refresh);
  if (!demoMode) window.setInterval(refresh, 15000);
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
  editingName.value = false;
  editing.value = false;
  page.value = i;
  if (i !== 3) constructionTab.value = "阶段";
  sub.value = t;
  spaceMode.value = false;
  window.scrollTo(0, 0);
}
const moreMenu = ref<HTMLDetailsElement>();
function dismissMore(event: Event) {
  if (moreMenu.value?.open && !moreMenu.value.contains(event.target as Node))
    moreMenu.value.open = false;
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
function openEntryAction(type: string, e: Entry) {
  if (hide.value) return;
  if (type === "退款") {
    open(type, exp(e.expense));
    f.value.originalId = e.id;
  } else open(type, undefined, e);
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
    await load(result.projectId);
    if (m === "创建项目" && !restricted.value) go(0);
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
  <div
    class="shell"
    @click.capture="dismissMore"
    :class="{ dark }"
    :data-theme="themes[theme].id"
  >
    <header>
      <div class="row wrap">
        <strong class="brand"><House />Nestory</strong>
        <nav v-if="csrf && s">
          <button
            v-for="(t, i) in tabs"
            v-show="!restricted || i >= 3"
            :class="{ on: i === page }"
            @click="go(i)"
          >
            <component :is="icons[i]" />{{ t }}
          </button>
        </nav>
        <button
          v-if="csrf && !restricted"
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
          <button v-if="hasPersonal" @click="switchData(true)">
            打开个人清单
          </button>
          <button v-else :disabled="busy" @click="picker?.click()">
            导入个人清单
          </button>
          <input
            ref="picker"
            type="file"
            hidden
            style="display: none"
            accept=".json,application/json"
            @change="importFile"
          />
          <button v-if="err && !s" @click="resetDemo">恢复示例</button>
        </template>
      </p>
      <section v-if="csrf && identity.invitations?.length" class="card">
        <h2>项目邀请</h2>
        <div
          class="record"
          v-for="invite in identity.invitations"
          :key="invite.id"
        >
          <b>{{ invite.name }}</b><small
            >{{ roleName[invite.role]
            }}{{ invite.finance ? " · 含财务权限" : "" }}</small
          >
          <div class="row">
            <button :disabled="authBusy" @click="respond(invite.id, 'decline')">
              拒绝</button
            ><button :disabled="authBusy" @click="respond(invite.id, 'accept')">
              接受邀请
            </button>
          </div>
        </div>
      </section>
      <p class="warn" v-if="err && !mode && csrf">
        {{ err }} <button v-if="csrf" @click="load()">重新加载</button>
      </p>
      <p v-if="initializing">
        {{ demoMode ? "正在准备项目…" : "正在检查登录状态…" }}
      </p>
      <div v-else-if="!csrf || (!s && !err)" class="intro card">
        <img :src="assetUrl('home.png')" alt="住宅手绘图" />
        <article>
          <small>NESTORY　 /　 我的装修手册</small>
          <h1>{{ csrf ? "创建第一个项目" : "欢迎回家" }}</h1>
          <p>
            {{
              csrf
                ? "从空白账本开始，预算可以稍后填写。"
                : firstLogin
                  ? "首次登录，请为原项目设置新密码。"
                  : authMode === "register"
                    ? "注册手机号账号"
                    : authMode === "reset"
                      ? "通过短信重设密码"
                      : "使用手机号和密码登录。"
            }}
          </p>
          <form v-if="!csrf" @submit.prevent="login">
            <label
              >手机号<input
                type="tel"
                inputmode="numeric"
                pattern="1[3-9][0-9]{9}"
                maxlength="11"
                autocomplete="username"
                v-model.trim="phone"
                required
                :disabled="authBusy || firstLogin"
            /></label>
            <label v-if="verifying"
              >验证码
              <div class="row">
                <input
                  required
                  inputmode="numeric"
                  maxlength="6"
                  autocomplete="one-time-code"
                  v-model="code"
                /><button
                  type="button"
                  v-if="authMode !== 'register' || !localRegistration"
                  style="flex: none"
                  @click="sendCode"
                  :disabled="!phone || authBusy"
                >
                  发送验证码
                </button>
              </div></label
            >
            <label for="login-password">{{
              verifying
                ? "设置密码（至少 6 位）"
                : firstLogin
                  ? "原密码"
                  : "密码"
            }}</label>
            <div class="passbox">
              <input
                id="login-password"
                :minlength="verifying ? 6 : undefined"
                :type="showPassword ? 'text' : 'password'"
                :autocomplete="verifying ? 'new-password' : 'current-password'"
                placeholder="密码"
                required
                v-model="pw"
                :disabled="!!deploymentError || authBusy || firstLogin"
                :aria-invalid="!!err"
              /><button
                type="button"
                :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                @click="showPassword = !showPassword"
              >
                <component :is="showPassword ? EyeOff : Eye" />
              </button>
            </div>
            <label v-if="firstLogin"
              >新密码（至少 6 位）<input
                type="password"
                required
                minlength="6"
                maxlength="128"
                autocomplete="new-password"
                v-model="newPassword"
            /></label>
            <p class="warn" role="alert" v-if="err">{{ err }}</p>
            <button
              class="primary"
              :disabled="!!deploymentError || authBusy || !pw"
            >
              {{
                authBusy
                  ? "处理中…"
                  : authMode === "register"
                    ? "确认注册"
                    : authMode === "reset"
                      ? "重设密码"
                      : firstLogin
                        ? "保存并登录"
                        : "登录"
              }}
              <ArrowUpRight />
            </button>
            <p role="status" v-if="notice">{{ notice }}</p>
            <div v-if="!firstLogin && authMode === 'login'" class="row">
              <button
                type="button"
                :disabled="authBusy"
                @click="switchAuth('register')"
              >
                注册账号</button
              ><button
                type="button"
                :disabled="authBusy"
                @click="switchAuth('reset')"
              >
                忘记密码
              </button>
            </div>
            <button
              type="button"
              v-if="verifying || firstLogin"
              :disabled="authBusy"
              @click="switchAuth('login')"
            >
              返回登录
            </button>
          </form>
          <button v-else class="primary" @click="open('创建项目')">
            创建项目 <Plus />
          </button>
          <button v-if="csrf && !demoMode" :disabled="authBusy" @click="logout">
            退出登录
          </button>
        </article>
      </div>
      <template v-else-if="s">
        <div class="row title">
          <h1>{{ page ? tabs[page] : s.name }}</h1>
          <select
            aria-label="切换项目"
            :value="s.projectId"
            @change="switchProject(($event.target as HTMLSelectElement).value)"
          >
            <option v-for="p in projects" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
        <div class="grid" :class="{ budgetPage: page === 1 }">
          <section v-if="!page || page === 1" class="budget-top">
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
            <div class="card budget-metrics">
              <div class="row">
                <strong>{{
                  s.incomplete ? "结余上限 · 估算待补全" : "剩余预算"
                }}</strong><button
                  v-if="role === 'owner'"
                  @click="open('项目设置')"
                >
                  总预算 {{ fmt(s.budget) }} <ChevronRight /></button
                ><span v-else>总预算 {{ fmt(s.budget) }}</span>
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
                <button
                  v-for="metric in budgetMetrics"
                  :key="metric.field"
                  @click="go(1, metric.tab)"
                >
                  {{ metric.label }}<b>{{ fmt(s[metric.field]) }}</b>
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
            <details
              ref="moreMenu"
              @keydown.esc="moreMenu?.removeAttribute('open')"
              class="budget-more"
              v-if="page === 1"
            >
              <summary><MoreHorizontal />更多</summary>
              <div
                class="actions"
                @click="
                  ($event.currentTarget as HTMLElement)
                    .closest('details')
                    ?.removeAttribute('open')
                "
              >
                <button @click="open('分类')"><Plus />分类</button>
                <button @click="open('空间')"><Plus />空间</button>
                <button @click="open('期初')">期初补录</button>
              </div>
            </details>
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
          <section class="card budget-content" v-if="page === 1">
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
                @click="sub = t"
              >
                {{ t }}
              </button>
            </div>
            <FlowList
              v-if="sub === '资金流水'"
              :key="s.projectId"
              :s="s"
              :fmt="fmt"
              :hide="hide"
              :preference="activeProjectKey"
              :demo="demoMode"
              :proof-href="
                (batch) =>
                  apiUrl('projects/' + s!.projectId + '/proofs/' + batch)
              "
              @action="openEntryAction"
              @proof="viewDemoProof"
              @add="open('付款')"
            />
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
            <BudgetList
              v-else
              :key="s.projectId"
              :s="s"
              :fmt="fmt"
              :hide="hide"
              :tab="sub"
              :preference="activeProjectKey"
              :by-space="spaceMode"
              :owner="role === 'owner'"
              @action="open"
            />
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
            :readonly="role === 'viewer'"
            :c="s.construction"
            :spaces="s.spaces"
            :revision="s.revision"
            :initial-tab="constructionTab"
            :send="sendPurchase"
            :view-photo="viewConstructionPhoto"
            @editing="editing = $event"
            @refresh="load()"
          />
          <template v-if="page === 4">
            <div class="profile">
              <section class="card">
                <div class="row identity">
                  <i><UserRound /></i>
                  <div>
                    <h2>
                      {{
                        nickname ||
                        (personal
                          ? "本地用户"
                          : demoMode
                            ? "体验用户"
                            : identity.phone || "项目所有者")
                      }}
                    </h2>
                    <small>{{
                      personal
                        ? "个人清单 · 此浏览器"
                        : demoMode
                          ? "公开演示 · 此浏览器"
                          : roleName[role] + " · 服务端"
                    }}</small>
                  </div>
                  <button
                    aria-label="编辑昵称"
                    @click="
                      editingName = !editingName;
                      nicknameInput = nickname;
                    "
                  >
                    <Pencil />
                  </button>
                </div>
                <form v-if="editingName" @submit.prevent="saveName">
                  <label
                    >此浏览器的昵称<input
                      maxlength="24"
                      v-model="nicknameInput"
                      placeholder="留空恢复默认称呼"
                  /></label>
                  <div class="row">
                    <button type="button" @click="editingName = false">
                      取消</button
                    ><button>保存昵称</button>
                  </div>
                </form>
                <div class="current">
                  <small>当前项目</small>
                  <h2>{{ s.name }}</h2>
                  <p>
                    {{ s.spaces.length }} 个空间 ·
                    <template v-if="!restricted"
                      >{{ s.expenses.length }} 项费用 ·</template
                    >
                    {{
                      work?.total
                        ? work.completed + "/" + work.total + " 阶段完成"
                        : "尚未安排施工"
                    }}
                  </p>
                  <div class="bar" v-if="work?.total">
                    <i
                      :style="{
                        width: (work.completed / work.total) * 100 + '%',
                      }"
                    ></i>
                  </div>
                  <div class="row">
                    <button v-if="role === 'owner'" @click="open('项目设置')">
                      <Settings2 />项目设置</button
                    ><button @click="go(restricted ? 3 : 0)">
                      {{ restricted ? "查看施工" : "查看总览" }}<ChevronRight />
                    </button>
                  </div>
                </div>
                <details>
                  <summary>我的项目 · {{ projects.length }}</summary>
                  <button
                    v-for="p in projects"
                    :key="p.id"
                    class="line"
                    :disabled="p.id === s.projectId"
                    @click="load(p.id)"
                  >
                    {{ p.name
                    }}<Check v-if="p.id === s.projectId" /><ChevronRight
                      v-else
                    />
                  </button>
                  <button @click="open('创建项目')"><Plus />创建项目</button>
                </details>
              </section>
              <section
                class="card"
                v-if="role === 'owner' || role === 'manager'"
              >
                <h2><Folders />项目配置</h2>
                <button class="line" @click="open('空间')">
                  新增空间<span
                    >{{ s.spaces.length }} 个空间 <ChevronRight
                  /></span>
                </button>
                <button v-if="!restricted" class="line" @click="open('分类')">
                  新增预算分类<span
                    >{{ s.categories.length }} 个分类 <ChevronRight
                  /></span>
                </button>
              </section>
            </div>
            <div class="profile">
              <section v-if="legacySession" class="card" role="alert">
                <h2>服务端需要更新</h2>
                <p>
                  当前服务仍使用旧版账号。请在原终端按 Ctrl+C 停止服务，重新运行
                  yarn start，再刷新页面并用手机号登录。
                </p>
                <button @click="reload">刷新页面</button>
              </section>
              <Members
                v-else-if="!demoMode && s.permission?.role === 'owner'"
                :key="s.projectId"
                :id="s.projectId"
                :revision="s.revision"
                :api="api"
                :refresh="load"
              />
              <section class="card" v-if="identity.archive?.enabled">
                <h2>自动备份</h2>
                <p>
                  {{
                    identity.archive.failed
                      ? "备份未完成，请检查服务配置"
                      : identity.archive.local
                        ? "服务器快照 · " +
                          new Date(identity.archive.local).toLocaleString()
                        : "正在准备备份"
                  }}
                </p>
                <small v-if="identity.archive.uploaded"
                  >远端已保存 ·
                  {{
                    new Date(identity.archive.uploaded).toLocaleString()
                  }}</small
                >
              </section>
              <DataPanel
                v-if="!legacySession && role === 'owner'"
                :single="!!identity.single"
                :export-budget="
                  () => api('projects/' + s!.projectId + '/budget-export')
                "
                :key="s.projectId"
                :project="s"
                :csrf="csrf"
                :personal="personal"
                :hidden="hide"
                :backup-url="demoMode ? '' : apiUrl('backup')"
                :create="createFromSheet"
                @expired="
                  csrf = '';
                  err = '登录已失效，请重新登录';
                "
                @remove="removePersonal"
                @reset="resetDemo"
              />
              <section class="card" v-if="role === 'owner'">
                <details>
                  <summary><History /> 操作记录</summary>
                  <p v-if="!s.audit.length">暂无操作记录</p>
                  <p v-for="a in s.audit">
                    {{ new Date(a.at_utc).toLocaleString() }} ·
                    {{ actionNames[a.action] || a.action }}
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
                <h2><Palette />外观与显示</h2>
                <div class="actions theme-options">
                  <button
                    v-for="(c, i) in themes"
                    :key="c.id"
                    :aria-pressed="theme === i"
                    :class="{ on: theme === i }"
                    @click="
                      theme = i;
                      prefs();
                    "
                  >
                    <i
                      class="swatch"
                      :style="{ background: `var(--palette-${c.id})` }"
                    />{{ c.name }}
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
              </section>
              <button
                v-if="!demoMode"
                class="exit card"
                :disabled="authBusy"
                @click="logout"
              >
                <LogOut />退出登录
              </button>
            </div></template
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
            {{
              busy ? "正在保存…" : mode === "确认入账" ? mode : "确认" + mode
            }}
          </button></template
        >
      </form>
    </div>
    <div class="toast" v-if="toast">{{ toast }}</div>
  </div>
</template>
