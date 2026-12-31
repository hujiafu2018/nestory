<script setup lang="ts">
import { today } from "./businessDate.mjs";
import { nextTick, defineAsyncComponent } from "vue";
import { useDraft } from "./useDraft";
const PlanList = defineAsyncComponent(() => import("./PlanList.vue"));
const Insights = defineAsyncComponent(() => import("./Insights.vue"));
const Records = defineAsyncComponent(() => import("./Records.vue"));

import { analyze } from "./insights";
import { purchaseStage, stages as purchaseStages } from "../progress.mjs";
import { uuid } from "./uuid.mjs";
import BudgetList from "./BudgetList.vue";
import FlowList from "./FlowList.vue";
import { kind, state, flowAmount, type Entry } from "./flowView";
import type { Expense } from "./budgetView";
import ProfileRow from "./ProfileRow.vue";
import ProfileDrawer from "./ProfileDrawer.vue";
import Members from "./Members.vue";
const DataPanel = defineAsyncComponent(() => import("./DataPanel.vue"));
import {
  ArrowLeftRight,
  Moon,
  Sun,
  Monitor,
  DatabaseBackup,
  FileSpreadsheet,
  Tags,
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
import { ref, computed, onMounted, onBeforeUnmount, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { routePath, routeView, detailPath, type DetailType } from "../routes.mjs";
import {
  LayoutGrid,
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
  { id: "charcoal", name: "石墨黑" },
] as const;
const modes = [
  { id: "light", name: "浅色", icon: Sun },
  { id: "dark", name: "深色", icon: Moon },
  { id: "system", name: "跟随系统", icon: Monitor },
] as const;
const savedTheme = Number(localStorage.theme || 0);
const theme = ref(themes[savedTheme] ? savedTheme : 0);
const savedDark = localStorage.getItem("dark");
const appearance = ref<(typeof modes)[number]["id"]>(
  savedDark === "true" ? "dark" : savedDark === "false" ? "light" : "system",
);
const systemScheme = window.matchMedia("(prefers-color-scheme: dark)");
const systemDark = ref(systemScheme.matches);
function syncScheme() {
  systemDark.value = systemScheme.matches;
}
systemScheme.addEventListener("change", syncScheme);
onBeforeUnmount(() => systemScheme.removeEventListener("change", syncScheme));
const dark = computed(() =>
  appearance.value === "system"
    ? systemDark.value
    : appearance.value === "dark",
);
const modeName = computed(
  () => modes.find((m) => m.id === appearance.value)?.name,
);
const hide = ref(localStorage.hide === "true");
const preferenceError = ref("");
function prefs() {
  try {
    localStorage.setItem("theme", String(theme.value));
    if (appearance.value === "system") localStorage.removeItem("dark");
    else localStorage.setItem("dark", String(dark.value));
    localStorage.setItem("hide", String(hide.value));
    preferenceError.value = "";
  } catch {
    preferenceError.value = "浏览器未能保存偏好，刷新后设置可能还原。";
  }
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
        ? "无法读取，请选择 Nestory 个人清单 JSON 文件"
        : (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const route = useRoute(),
  router = useRouter(),
  currentView = computed(() => routeView(route.path));
const csrf = ref(demoMode ? "pages-demo" : ""),
  pw = ref(""),
  page = computed(() => restricted.value && currentView.value.page < 3 ? 3 : currentView.value.page),
  recordsOpen = computed(() => currentView.value.page === 2 && currentView.value.tab === "供应商与资料"),
  sub = computed(() => currentView.value.page === 1 ? currentView.value.tab || "预算明细" : "预算明细"),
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
const mayDismiss = useDraft(mode, () => [f.value, pending.value, proof.value]);
function cancelForm() {
  if (busy.value || !mayDismiss()) return;
  mode.value = err.value = "";
}
const openingMode = "补录付款";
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

const purchasePage = ref<InstanceType<typeof Purchases>>();
const sitePage = ref<InstanceType<typeof Construction>>();
const flowPage = ref<InstanceType<typeof FlowList>>();
const quickArea = ref<HTMLElement>();
const pastQuick = ref(false);
watch(quickArea, (el, _, clean) => {
  pastQuick.value = false;
  if (!el) return;
  const observer = new IntersectionObserver(([entry]) => {
    pastQuick.value = entry.boundingClientRect.bottom <= 0;
  });
  observer.observe(el);
  clean(() => observer.disconnect());
});
const stageTitle = computed(() => {
  const active = (s.value?.construction.stages || [])
    .filter((x) => x.status === "active")
    .sort((a, b) => a.order - b.order);
  if (active.length) return active.map((x) => x.name).join("、") + " · 进行中";
  if (!work.value?.total) return "筹备中";
  return work.value.completed === work.value.total ? "施工已完成" : "施工进度";
});
const purchaseRows = computed(() => {
  const offers = new Map<string, Snapshot["offers"]>();
  for (const offer of s.value?.offers || []) {
    if (!offers.has(offer.item)) offers.set(offer.item, []);
    offers.get(offer.item)!.push(offer);
  }
  return (s.value?.purchases || []).map((item) => ({
    item,
    label: purchaseStage(item, offers.get(item.id) || []),
  }));
});
const purchaseCounts = computed(() =>
  purchaseStages.map((label) => ({
    label,
    count: purchaseRows.value.filter((x) => x.label === label).length,
  })),
);
async function visitPurchase(label = "", id = "") {
  if (id) return navigateDetail("purchase", id);
  if (!(await go(2))) return;
  await nextTick();
  purchasePage.value?.filterStage(label);
}
async function visitFlow(entry?: Entry) {
  if (entry) return navigateDetail("flow", entry.id);
  if (!(await go(1, "资金流水"))) return;
  await nextTick();
  flowPage.value?.pending();
}
async function quickAction(action: string) {
  if (moreMenu.value) moreMenu.value.open = false;
  if (action === "新增采购") {
    if (!(await go(2))) return;
    await nextTick();
    purchasePage.value?.addPurchase();
  } else if (action === "施工记录") {
    if (!(await goConstruction())) return;
    await nextTick();
    sitePage.value?.record();
  } else open(action);
}
const homeStages = computed(() =>
  (s.value?.construction.stages ?? [])
    .filter((stage) => !["cancelled", "na"].includes(stage.status))
    .sort((a, b) => a.order - b.order),
);
const homeMetrics = [
  { field: "netPaid", label: "净已付", tab: "资金流水" },
  { field: "outstanding", label: "待支付", tab: "待付" },
  { field: "unallocated", label: "未分配", tab: "预算明细" },
] as const;
const missingPlan = computed(() =>
  s.value?.expenses.some((e) => e.plan === null),
);
const showAllocation = computed(() => {
  const data = s.value;
  return (
    !hide.value &&
    data &&
    data.budget &&
    data.budget > 0 &&
    !data.unpriced &&
    !data.overpaid &&
    !missingPlan.value &&
    data.unallocated !== null &&
    data.unallocated >= 0 &&
    data.netPaid + data.outstanding + data.unallocated === data.budget
  );
});
const homeActions = [
  ["付款", "记一笔", Receipt],
  ["新增费用", "新增费用", NotebookPen],
  ["新增采购", "新增采购", ShoppingBag],
  ["施工记录", "施工记录", Hammer],
] as const;
const homeTasks = computed(() => {
  const rows: {
    title: string;
    hint: string;
    run: () => void;
    urgent: boolean;
    group: string;
    icon: typeof Wallet;
  }[] = [];
  const data = s.value;
  if (!data || data.permission?.finance === false) return rows;
  const add = (
    title: string,
    hint: string,
    run: () => void,
    urgent = false,
    group = "预算",
  ) =>
    rows.push({
      title,
      hint,
      run,
      urgent,
      group,
      icon: group === "施工" ? Hammer : group === "采购" ? ShoppingBag : Wallet,
    });
  const date = today();
  function payment(p: Snapshot["plans"][number]) {
    const late = p.day < date;
    add(
      (exp(p.expense)?.name || "付款计划") + " · " + fmt(p.amount),
      (late ? "已逾期 " : "") + p.day,
      () => {
        if (role.value === "viewer") return go(1, "付款计划");
        open("付款", exp(p.expense));
        if (hide.value) return;
        f.value.amount = raw(p.amount);
      },
      late,
    );
  }
  plans.value.filter((p) => p.day < date).forEach(payment);
  const summary = work.value;
  if (summary?.issues)
    add(
      summary.issues + " 项待整改 / 复验",
      "查看整改",
      () => goConstruction("整改"),
      true,
      "施工",
    );
  const unfinished = homeStages.value.filter(stage => stage.status !== "completed");
  for (const stage of unfinished) {
    if (stage.end && stage.end < date)
      add(stage.name + " · 施工延期", "计划完工 " + stage.end,
        () => navigateStage(stage.id, "阶段"), true, "施工");
  }

  const counts = new Map<string, number>();
  for (const expense of data.expenses) {
    counts.set(expense.category, (counts.get(expense.category) ?? 0) + 1);
    if (expense.plan !== null && expense.forecast > expense.plan)
      add(expense.name + " · 预计超支", fmt(expense.forecast - expense.plan),
        () => navigateDetail("expense", expense.id, "预算明细"), true);
  }
  const paths = new Map(categoryPaths.value.map(c => [c.id, c.name]));
  for (const group of analyze(data.expenses, []).groups) {
    if ((counts.get(group.id) ?? 0) > 1 && group.delta !== null && group.delta > 0)
      add((paths.get(group.id) || "预算分类") + " · 分类超支", fmt(group.delta),
        () => go(1, "费用分析"), true);
  }

  const inspected = new Set(data.construction.inspections.map(i => i.stage));
  for (const stage of unfinished) {
    if (stage.required && !inspected.has(stage.id))
      add(stage.name + " · 待验收", "未建验收记录",
        () => navigateStage(stage.id, "验收"), false, "施工");
  }
  const pendingCount = data.entries.filter((e) => e.state === "pending").length;
  if (pendingCount)
    add(pendingCount + " 笔待确认流水", "去核对", () => visitFlow());
  if (summary?.inspections)
    add(
      summary.inspections + " 场未完成验收",
      "查看验收",
      () => goConstruction("验收"),
      false,
      "施工",
    );
  purchaseRows.value
    .filter(
      (x) =>
        x.item.deadline &&
        x.item.deadline <= date &&
        ["待选购", "比价中", "已选定"].includes(x.label),
    )
    .sort((a, b) => a.item.deadline.localeCompare(b.item.deadline))
    .forEach(({ item, label }) =>
      add(
        item.name + " · " + label,
        "最晚下单 " + item.deadline,
        () => visitPurchase("", item.id),
        false,
        "采购",
      ),
    );
  if (role.value !== "viewer") {
    if (!leaf.value.length)
      add("添加首个预算分类", "去添加", () => open("分类"));
    else if (!data.expenses.length)
      add("添加第一项费用", "去添加", () => open("新增费用"));
  }
  plans.value.filter((p) => p.day >= date).forEach(payment);
  return rows;
});
const constructionTab = computed(() => currentView.value.page === 3 ? currentView.value.tab || "阶段" : "阶段");
function goConstruction(tab = "阶段") {
  return go(3, tab);
}

let seq = 0,
  lastPayload = "",
  timer = 0;
const editing = ref(false);
const initializing = ref(true);
const pendingRefresh = ref<string>();
async function refreshSaved(id?: string) {
  pendingRefresh.value = id;
  if (await load(id)) return true;
  if (csrf.value && pendingRefresh.value === id)
    err.value = "已保存，但数据刷新失败。请重新加载，无需再次提交。";
  return false;
}
function savedFeedback() {
  toast.value = "已保存";
  clearTimeout(timer);
  timer = window.setTimeout(() => (toast.value = ""), 1600);
}
async function sendPurchase(
  path: string,
  body: unknown,
  k: string,
  rev: number,
) {
  const id = s.value!.projectId;
  seq++;
  const result = await api("projects/" + id + "/" + path, body, "POST", k, rev);
  if (await refreshSaved(id)) savedFeedback();
  return result.id as string;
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
    if (path.endsWith("/construction/log-photos") &&
        ((r.status === 404 && result.message === "路径错误") || r.status === 413))
      throw Error("照片未保存：当前后端版本可能未更新或请求过大。请重启 Nestory 服务后重试，已选照片仍保留。");
    if (
      r.status === 404 &&
      path.endsWith("/progress") &&
      result.message === "路径错误"
    )
      throw Error(
        "当前服务不支持采购进度，请重启 Nestory 后端，刷新页面后重试。",
      );
    if (r.status === 404 && path.endsWith("/overview")) s.value = undefined;
    if (r.status === 401) {
      panel.value = "";
      nickname.value =
        localStorage.getItem(activeProjectKey + ":nickname") || "";
      f.value = {};
      proof.value = "";
      s.value = undefined;
      mode.value = "";
      pendingRefresh.value = undefined;
      identity.value = { csrf: "" };
      editing.value = false;
      if (csrf.value) err.value = "登录已失效，请重新登录";
      csrf.value = "";
      showPassword.value = false;
      seq++;
    }
    if (r.status === 412) conflict.value = true;
    throw Object.assign(Error(result.message), { status: r.status });
  }
  return result;
}
function error(e: unknown) {
  err.value =
    e instanceof TypeError
      ? "网络连接中断，请重试"
      : String((e as Error).message);
}
async function selectProject(event: Event) {
  const control = event.target as HTMLSelectElement;
  const id = control.value;
  control.value = s.value?.projectId || "";
  await switchProject(id);
}
async function switchProject(id: string) {
  if (!leaveQuote()) return;
  if (!(await load(id))) return;
  go(restricted.value ? 3 : 0);
}
async function load(id = pendingRefresh.value) {
  const n = ++seq;
  try {
    const session: Session | undefined = demoMode
      ? undefined
      : await api("session");
    const list: (Item & { revision: number })[] = await api("projects");
    const preferred = s.value?.projectId || localStorage.getItem(activeProjectKey);
    const next = list.find(x => x.id === (id || currentView.value.projectId || preferred)) ||
      list.find(x => x.id === preferred) || list[0];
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
    if (n !== seq) return false;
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
      panel.value = "";
      spaceMode.value = false;
      editing.value = false;
      mode.value = "";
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
    if (restricted.value && currentView.value.page < 3)
      await router.replace(routePath(3));
    if (currentView.value.page === 4 && currentView.value.tab) {
      if (!profileAllowed(currentView.value.tab)) await router.replace(routePath(4));
      else syncProfilePanel();
    }
    if (recordsOpen.value && role.value !== "owner") await router.replace(routePath(2));
    if (!snap) {
      panel.value = "";
    }
    if (next) localStorage.setItem(activeProjectKey, next.id);
    pendingRefresh.value = undefined;
    err.value = "";
    conflict.value = false;
    return true;
  } catch (e) {
    if (n === seq) error(e);
    return false;
  }
}
const showPassword = ref(false),
  authBusy = ref(false);
const nicknameKey = computed(
  () => activeProjectKey + ":nickname" + (identity.value.phone || ""),
);
const nickname = ref(localStorage.getItem(nicknameKey.value) || "");
const maskedPhone = computed(() =>
  identity.value.phone?.replace(/^(\d{3})\d{4}(\d{4})$/, "$1****$2"),
);
const headerName = computed(() => {
  if (nickname.value) return nickname.value;
  if (personal) return "本地用户";
  if (demoMode) return "体验用户";
  return maskedPhone.value || "项目所有者";
});
const nicknameInput = ref(nickname.value),
  panel = ref<
    | ""
    | "编辑昵称"
    | "切换项目"
    | "空间管理"
    | "预算分类"
    | "预算表导入导出"
    | "备份与恢复"
    | "操作记录"
    | "外观与显示"
  >("");
const dataPanel = ref<InstanceType<typeof DataPanel>>();
const categoryPaths = computed(() => {
  const categories = s.value?.categories ?? [];
  const byId = new Map(categories.map((c) => [c.id, c]));
  return categories.map((c) => {
    const path = [c.name];
    let parent = byId.get(c.parent);
    while (parent && path.length < categories.length) {
      path.unshift(parent.name);
      parent = byId.get(parent.parent);
    }
    return { id: c.id, name: path.join(" / ") };
  });
});
watch(
  mode,
  (value) => {
    if (panel.value && !value)
      document
        .querySelector<HTMLButtonElement>(".drawer-body > button.primary")
        ?.focus({ preventScroll: true });
    if (panel.value && value)
      document
        .querySelector<HTMLInputElement>("#profile-overlay input")
        ?.focus();
  },
  { flush: "post" },
);
function closePanel() {
  if (mode.value) {
    cancelForm();
    return;
  }
  if (
    panel.value === "编辑昵称" &&
    nicknameInput.value !== nickname.value &&
    !confirm("确定放弃昵称修改吗？")
  )
    return;
  if (currentView.value.page === 4 && currentView.value.tab) void returnTo(routePath(4));
  else panel.value = "";
}
function saveName() {
  try {
    localStorage.setItem(nicknameKey.value, nicknameInput.value.trim());
    nickname.value = nicknameInput.value.trim();
    panel.value = "";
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
  if (!(await refreshSaved(result.projectId))) {
    panel.value = "";
    return;
  }
  go(0);
}
async function logout() {
  if (authBusy.value || !confirm("确认退出登录？")) return;
  authBusy.value = true;
  try {
    await api("logout", {});
    // Explicit logout ends the account's navigation session as well. An
    // unauthenticated deep link can still be opened directly before login.
    location.replace(import.meta.env.BASE_URL);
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
    await refreshSaved(action === "accept" ? id : s.value?.projectId);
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
      panel.value === "编辑昵称"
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
function constructionPhotoUrl(id: string) {
  if (!s.value) return;
  if (!demo)
    return apiUrl(
      "projects/" + s.value.projectId + "/construction-photos/" + id,
    );
  try {
    return demo.constructionPhoto(s.value.projectId, id);
  } catch {
    return undefined;
  }
}
function viewConstructionPhoto(id: string) {
  if (!s.value) return;
  if (demo) viewDemoProof(id, true);
  else window.open(constructionPhotoUrl(id), "_blank", "noopener,noreferrer");
}
const insightsPanel = ref<InstanceType<typeof Insights>>();
function leaveQuote() {
  return insightsPanel.value?.confirmLeave() ?? true;
}
function mayNavigate() {
  if (dataPanel.value?.busy || (mode.value && (busy.value || !mayDismiss()))) return false;
  // A child form owns its draft and may be submitting. Stay on that page
  // until its existing save/cancel flow has resolved it.
  if (editing.value) {
    window.alert("请先保存或取消当前编辑，再切换页面。");
    return false;
  }
  if (panel.value === "编辑昵称" && nicknameInput.value !== nickname.value &&
      !confirm("确定放弃昵称修改吗？")) return false;
  return leaveQuote();
}
function profileAllowed(tab: string) {
  if (tab === "空间管理") return role.value === "owner" || role.value === "manager";
  if (tab === "预算分类") return !restricted.value && (role.value === "owner" || role.value === "manager");
  if (tab === "成员与权限") return !legacySession.value && !demoMode && s.value?.permission?.role === "owner";
  if (tab === "预算表导入导出") return !legacySession.value && role.value === "owner";
  if (tab === "备份与恢复") return (!legacySession.value && role.value === "owner") || !!identity.value.archive?.enabled;
  if (tab === "操作记录") return role.value === "owner";
  return ["切换项目", "外观与显示"].includes(tab);
}
function syncProfilePanel() {
  const tab = currentView.value.page === 4 ? currentView.value.tab : undefined;
  if (tab && tab !== "成员与权限" && s.value && profileAllowed(tab))
    panel.value = tab as typeof panel.value;
}
function resetNavigationUi(scroll = true) {
  panel.value = "";
  mode.value = "";
  editing.value = false;
  spaceMode.value = false;
  if (scroll) window.scrollTo(0, 0);
  syncProfilePanel();
}
const removeNavigationGuard = router.beforeEach((to, from) => {
  const target = routeView(to.path);
  const differentProject = target.projectId && target.projectId !== s.value?.projectId && projects.value.some(p => p.id === target.projectId);
  if (restricted.value) {
    if (target.page < 3 && !differentProject) return { path: routePath(3), replace: true };
    // A newly restricted project must not keep the previous finance screen.
    if (routeView(from.path).page < 3) return true;
  }
  if (target.page === 4 && target.tab && s.value && !profileAllowed(target.tab))
    return { path: routePath(4), replace: true };
  if (target.page === 2 && target.tab === "供应商与资料" && s.value && role.value !== "owner")
    return { path: routePath(2), replace: true };
  return mayNavigate();
});
const removeNavigationHook = router.afterEach((to, from, failure) => {
  if (failure || to.path === from.path) return;
  const target = routeView(to.path), source = routeView(from.path);
  const sameSection = target.page === source.page && (target.detailId || source.detailId || target.page === 4);
  resetNavigationUi(!sameSection);
  if (target.projectId && s.value && target.projectId !== s.value.projectId && projects.value.some(p => p.id === target.projectId)) void load();
});
onBeforeUnmount(() => {
  removeNavigationGuard();
  removeNavigationHook();
});
async function navigatePath(target: string) {
  if (route.path === target) {
    if (!mayNavigate()) return false;
    resetNavigationUi();
  } else if (await router.push(target)) return false;
  await nextTick();
  return true;
}
function go(i: number, t?: string) {
  return navigatePath(routePath(restricted.value && i < 3 ? 3 : i, t));
}
async function returnTo(base: string) {
  if (route.path === base) return true;
  if (router.options.history.state.back === base) {
    return await new Promise<boolean>(resolve => {
      const off = router.afterEach((to, _from, failure) => { off(); resolve(!failure && to.path === base); });
      router.back();
    });
  }
  const failure = await router.replace(base);
  await nextTick();
  return !failure;
}
const detailMatches = computed(() => !currentView.value.projectId || currentView.value.projectId === s.value?.projectId);
function activeDetail(type: DetailType) {
  return currentView.value.detailType === type ? currentView.value.detailId || "" : "";
}
function navigateDetail(type: DetailType, id: string, tab?: string) {
  if (!id) return returnTo(currentView.value.basePath || routePath(page.value, currentView.value.tab));
  if (!s.value) return Promise.resolve(false);
  return navigatePath(detailPath(type, s.value.projectId, id, tab));
}
function navigateExpense(id: string) { return navigateDetail("expense", id, sub.value); }
function navigateFlow(id: string) { return navigateDetail("flow", id); }
function navigatePurchase(id: string) { return navigateDetail("purchase", id); }
function navigateStage(id: string, tab: string) {
  return id ? navigateDetail("stage", id, tab) : returnTo(routePath(3, tab));
}
function openProfile(tab: string) { return go(4, tab); }
async function switchProfileProject(id: string) {
  if (await load(id)) await returnTo(routePath(4));
}
async function goSpaceView() {
  if (await go(1)) spaceMode.value = true;
}
async function goBudgetCategory() {
  if (await go(1)) open("分类");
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
        kind:
          m === "退款" ? "refund" : m === openingMode ? "opening" : "payment",
        state: pending.value ? "pending" : "posted",
        lines: [
          {
            amount,
            expenseId: v.expenseId,
            allocations:
              m === "退款" ? [{ originalId: v.originalId, amount }] : undefined,
          },
        ],
        [m === openingMode ? "cutoff" : "day"]: v.day,
        reason: v.reason,
        note: v.note,
        proof: proof.value || undefined,
      };
    }
    const sig = path + JSON.stringify(body);
    if (lastPayload !== sig) {
      key.value = uuid();
      lastPayload = sig;
    }
    const result = await api(path, body, method);
    mode.value = "";
    proof.value = "";
    if (!(await refreshSaved(result.projectId))) return;
    if (m === "创建项目" && !restricted.value) go(0);
    savedFeedback();
  } catch (e) {
    error(e);
  } finally {
    busy.value = false;
  }
}
const transaction = computed(() =>
  ["付款", openingMode, "退款"].includes(mode.value),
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
        <button
          v-if="csrf && s"
          class="brand"
          type="button"
          aria-label="Nestory 返回首页"
          @click="go(restricted ? 3 : 0)"
        >
          <House />Nestory
        </button>
        <strong v-else class="brand"><House />Nestory</strong>
        <nav v-if="csrf && s">
          <button
            v-for="(t, i) in tabs"
            v-show="!restricted || i >= 3"
            :class="{ on: i === page }"
            :aria-current="i === page ? 'page' : undefined"
            @click="go(i)"
          >
            <component :is="icons[i]" />{{ t }}
          </button>
        </nav>
        <div v-if="csrf" class="header-account">
          <span :title="headerName">{{ headerName }}</span>
          <button
            v-if="!restricted"
            :aria-label="hide ? '显示金额' : '隐藏金额'"
            @click="
              if (leaveQuote()) {
                hide = !hide;
                prefs();
              }
            "
          >
            <component :is="hide ? EyeOff : Eye" />
          </button>
        </div>
      </div>
    </header>
    <main class="wrap" :class="{ overview: s && !page }">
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
      <p class="warn" role="alert" v-if="err && !mode && csrf">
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
        <div v-if="page && !currentView.detailId" class="row title">
          <h1>{{ tabs[page] }}</h1>
          <select
            v-if="page !== 4"
            aria-label="切换项目"
            :value="s.projectId"
            @change="selectProject($event)"
          >
            <option v-for="p in projects" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
        <div class="grid" :class="{ budgetPage: page === 1 }">
          <template v-if="!page">
            <section class="hero">
              <div>
                <h1 v-if="projects.length <= 1">{{ s.name }}</h1>
                <select
                  v-else
                  aria-label="切换项目"
                  :value="s.projectId"
                  @change="selectProject($event)"
                >
                  <option v-for="p in projects" :key="p.id" :value="p.id">
                    {{ p.name }}
                  </option>
                </select>
                <p>
                  {{ s.spaces.length }} 个空间 · {{ s.expenses.length }} 项费用
                </p>
                <button class="space-link" @click="goSpaceView">
                  <LayoutGrid />空间视图
                </button>
                <button
                  class="stage-link"
                  aria-label="查看施工进度"
                  @click="goConstruction()"
                >
                  <strong>{{ stageTitle }}</strong>
                  <span
                    >已完成 {{ work?.completed ?? 0 }} /
                    {{ work?.total ?? 0 }} 阶段 <ChevronRight
                  /></span>
                </button>
                <div
                  v-if="homeStages.length"
                  class="stage-track"
                  :aria-label="
                    '整体进度 ' +
                    (work?.progress == null ? '待补全' : work.progress + '%')
                  "
                  role="img"
                >
                  <span
                    v-for="stage in homeStages"
                    :key="stage.id"
                    :title="stage.name"
                  >
                    <i :style="{ width: (stage.progress ?? 0) + '%' }" />
                  </span>
                </div>
              </div>
            </section>
            <div class="home-dashboard">
              <div class="home-left">
                <section class="card home-money">
                  <div class="row">
                    <button
                      :aria-label="hide ? '显示金额' : '隐藏金额'"
                      @click="
                        hide = !hide;
                        prefs();
                      "
                    >
                      {{ s.incomplete ? "结余上限 · 估算待补全" : "预计结余" }}
                      <component :is="hide ? EyeOff : Eye" />
                    </button>
                    <button v-if="role === 'owner'" @click="open('项目设置')">
                      总预算 {{ fmt(s.budget) }} <ChevronRight />
                    </button>
                    <span v-else>总预算 {{ fmt(s.budget) }}</span>
                  </div>
                  <button
                    class="balance"
                    @click="
                      go(
                        1,
                        !hide && (s.remaining ?? 0) < 0
                          ? '费用分析'
                          : '预算明细',
                      )
                    "
                  >
                    <b :class="{ danger: !hide && (s.remaining ?? 0) < 0 }">{{
                      fmt(s.remaining).replace("¥-", "-¥")
                    }}</b>
                    <small v-if="!hide && (s.remaining ?? 0) < 0" class="danger"
                      >预计超支</small
                    >
                  </button>
                  <div
                    v-if="showAllocation"
                    class="allocation"
                    aria-hidden="true"
                  >
                    <i
                      v-for="metric in homeMetrics"
                      :key="metric.field"
                      :style="{ flexGrow: s[metric.field] ?? 0 }"
                    />
                  </div>
                  <div class="home-numbers">
                    <button
                      v-for="metric in homeMetrics"
                      :key="metric.field"
                      @click="go(1, metric.tab)"
                    >
                      <span>{{ metric.label }}</span><b>{{
                        fmt(s[metric.field]).replace("¥-", "-¥")
                      }}</b>
                    </button>
                  </div>
                  <small v-if="missingPlan"
                    >部分费用缺少计划金额，未分配按已有计划计算</small
                  >
                  <small
                    v-else-if="
                      !hide &&
                      s.budget &&
                      !showAllocation &&
                      !s.unpriced &&
                      !s.overpaid
                    "
                    >计划与实际金额有差异，各项单独列示</small
                  >
                  <button
                    v-if="s.unpriced || s.overpaid"
                    class="warn"
                    @click="go(1, '待核对')"
                  >
                    <span v-if="s.unpriced">{{ s.unpriced }} 项未定价</span>
                    <span v-if="s.overpaid">超付 {{ fmt(s.overpaid) }}</span
                    ><ChevronRight />
                  </button>
                </section>
                <section
                  class="card quick"
                  ref="quickArea"
                  v-if="role !== 'viewer'"
                  aria-label="快捷操作"
                >
                  <button
                    v-for="[action, label, icon] in homeActions"
                    :key="action"
                    @click="quickAction(action)"
                  >
                    <component :is="icon" />{{ label }}
                  </button>
                </section>
              </div>
              <section class="card home-tasks">
                <div class="row">
                  <h2>
                    待处理 <small>{{ homeTasks.length }}</small>
                  </h2>
                </div>
                <div :key="s.projectId" class="home-task-list">
                  <button
                    v-for="(task, i) in homeTasks"
                    :key="i"
                    class="line"
                    :class="{ urgent: task.urgent }"
                    @click="task.run()"
                  >
                    <component :is="task.icon" class="task-icon" /><span
                      >{{ task.title }}<small>{{ task.group }}</small></span
                    ><small :class="{ danger: task.urgent }">{{
                      task.hint
                    }}</small
                    ><ChevronRight />
                  </button>
                </div>
              </section>
            </div>
            <button
              v-if="pastQuick && !mode && !panel && role !== 'viewer'"
              class="home-fab"
              aria-label="记一笔"
              @click="open('付款')"
            >
              <Receipt />
            </button>
            <section class="card home-purchases">
              <div class="row">
                <h2>采购概况</h2>
                <button @click="go(2)">全部采购 <ChevronRight /></button>
              </div>
              <div class="purchase-counts">
                <button @click="go(2)">
                  全部<b>{{ s.purchases.length }}</b>
                </button>
                <button
                  v-for="item in purchaseCounts"
                  :key="item.label"
                  @click="visitPurchase(item.label)"
                >
                  {{ item.label }}<b>{{ item.count }}</b>
                </button>
              </div>
            </section>
            <section class="card home-recent">
              <div class="row">
                <h2>近期流水</h2>
                <button @click="go(1, '资金流水')">
                  全部流水 <ChevronRight />
                </button>
              </div>
              <p v-if="!s.entries.length">登记付款后，可在这里查看最新记录。</p>
              <button
                class="line recent-flow"
                v-for="e in s.entries.slice(0, 5)"
                :key="e.id"
                @click="visitFlow(e)"
              >
                <span class="recent-flow-info"
                  ><span>{{ exp(e.expense)?.name || "未知费用" }}</span>
                  <small
                    >{{ e.day || e.cutoff }} · {{ kind(e)
                    }}<template v-if="e.state !== 'posted'">
                      · {{ state(e) }}</template
                    ></small
                  >
                </span>
                <strong
                  class="recent-flow-amount"
                  :class="{ refund: e.kind === 'refund' }"
                  >{{ flowAmount(e, fmt, hide) }}</strong
                >
              </button>
            </section>
          </template>
          <section v-if="page === 1" v-show="!currentView.detailId" class="budget-top">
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
                <button @click="open(openingMode)">{{ openingMode }}</button>
              </div>
            </details>
          </section>
          <section :class="currentView.detailId ? 'budget-detail-content' : 'card budget-content'" v-if="page === 1">
            <div v-show="!currentView.detailId" class="scroll">
              <button
                v-for="t in [
                  '预算明细',
                  '资金流水',
                  '付款计划',
                  '待付',
                  '待核对',
                  '费用分析',
                  '报价核验',
                ]"
                :class="{ on: sub === t }"
                @click="sub !== t && go(1, t)"
              >
                {{ t }}
              </button>
            </div>
            <FlowList
              ref="flowPage"
              v-if="sub === '资金流水'"
              :key="s.projectId"
              :s="s"
              :fmt="fmt"
              :hide="hide"
              :preference="activeProjectKey"
              :demo="demoMode"
              :detail-id="activeDetail('flow')"
              :detail-matches="detailMatches"
              :navigate-detail="navigateFlow"
              :proof-href="
                (batch) =>
                  apiUrl('projects/' + s!.projectId + '/proofs/' + batch)
              "
              @action="openEntryAction"
              @proof="viewDemoProof"
              @add="open('付款')"
            />
            <PlanList
              v-else-if="sub === '付款计划'"
              :key="s.projectId"
              :plans="plans"
              :expenses="s.expenses"
              :fmt="fmt"
              :hide="hide"
              @add="open('付款计划')"
              @close="
                open('关闭计划');
                f.id = $event;
              "
            />
            <Insights
              ref="insightsPanel"
              v-else-if="sub === '费用分析' || sub === '报价核验'"
              :key="s.projectId"
              :s="s"
              :hide="hide"
              :quote="sub === '报价核验'"
              :fmt="fmt"
              :cents="cents"
            />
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
              :detail-id="activeDetail('expense')"
              :detail-matches="detailMatches"
              :navigate-detail="navigateExpense"
              @action="open"
            />
          </section>
          <div
            v-if="page === 2 && role === 'owner' && !currentView.detailId"
            class="workspace-switch scroll"
          >
            <button :class="{ on: !recordsOpen }" @click="go(2)">
              采购清单
            </button>
            <button :class="{ on: recordsOpen }" @click="go(2, '供应商与资料')">
              供应商与资料
            </button>
          </div>
          <Records
            v-if="page === 2 && role === 'owner' && recordsOpen && !hide"
            :s="s"
            :key="s.projectId"
            :demo="demo"
            :refresh="() => load()"
            :send="sendPurchase"
            @editing="editing = $event"
            @open="visitPurchase('', $event)"
          />
          <p class="card" v-if="page === 2 && recordsOpen && hide">
            请先显示金额，再管理供应商与资料。
          </p>
          <Purchases
            ref="purchasePage"
            v-if="page === 2"
            v-show="!recordsOpen"
            :key="s.projectId"
            :s="s"
            :leaf="leaf"
            :hide="hide"
            :detail-id="activeDetail('purchase')"
            :detail-matches="detailMatches"
            :navigate-detail="navigatePurchase"
            :fmt="fmt"
            :cents="cents"
            :send="sendPurchase"
            @editing="editing = $event"
            @budget="goBudgetCategory"
            :refresh="() => load()"
          />
          <Construction
            ref="sitePage"
            v-if="page === 3"
            :key="s.projectId"
            :readonly="role === 'viewer'"
            :c="s.construction"
            :spaces="s.spaces"
            :revision="s.revision"
            :initial-tab="constructionTab"
            :navigate-tab="goConstruction"
            :stage-id="activeDetail('stage')"
            :detail-matches="detailMatches"
            :navigate-stage="navigateStage"
            :send="sendPurchase"
            :view-photo="viewConstructionPhoto"
            :photo-url="constructionPhotoUrl"
            @editing="editing = $event"
            @refresh="load()"
          />
          <div v-if="page === 4" class="profile">
            <button
              class="card profile-user"
              aria-label="编辑昵称"
              @click="
                nicknameInput = nickname;
                panel = '编辑昵称';
              "
            >
              <i><UserRound /></i>
              <span
                ><strong>{{ headerName }}</strong>
                <small v-if="!demoMode && nickname && maskedPhone">{{
                  maskedPhone
                }}</small>
                <small>{{
                  personal
                    ? "个人清单 · 此浏览器"
                    : demoMode
                      ? "公开演示 · 此浏览器"
                      : roleName[role]
                }}</small>
              </span>
              <Pencil />
            </button>
            <section class="card profile-project">
              <div class="row">
                <h2>{{ s.name }}</h2>
                <button @click="openProfile('切换项目')">
                  <ArrowLeftRight />切换项目
                </button>
              </div>
              <div class="row">
                <p>
                  {{ s.spaces.length }} 个空间 ·
                  <template v-if="!restricted"
                    >{{ s.expenses.length }} 项费用 ·
                  </template>
                  {{
                    work?.total
                      ? work.completed + "/" + work.total + " 阶段完成"
                      : "尚未安排施工"
                  }}
                </p>
                <b v-if="work?.total"
                  >{{ Math.round((work.completed / work.total) * 100) }}%</b
                >
              </div>
              <div class="bar" v-if="work?.total">
                <i
                  :style="{ width: (work.completed / work.total) * 100 + '%' }"
                ></i>
              </div>
              <div class="row">
                <button v-if="role === 'owner'" @click="open('项目设置')">
                  <Settings2 />项目设置
                </button>
                <button @click="go(restricted ? 3 : 0)">
                  {{ restricted ? "查看施工" : "查看总览" }}<ChevronRight />
                </button>
              </div>
            </section>
            <section v-if="legacySession" class="card" role="alert">
              <h2>服务端需要更新</h2>
              <p>
                当前服务仍使用旧版账号。请在原终端按 Ctrl+C 停止服务，重新运行
                yarn start，再刷新页面并用手机号登录。
              </p>
              <button @click="reload">刷新页面</button>
            </section>

            <section
              class="card profile-group"
              v-if="role === 'owner' || role === 'manager'"
            >
              <h2>项目管理</h2>
              <ProfileRow
                :icon="House"
                label="空间管理"
                :hint="s.spaces.length + ' 个空间'"
                @click="openProfile('空间管理')"
              />
              <ProfileRow
                v-if="!restricted"
                :icon="Tags"
                label="预算分类"
                :hint="s.categories.length + ' 个分类'"
                @click="openProfile('预算分类')"
              />
              <Members
                v-if="
                  !legacySession && !demoMode && s.permission?.role === 'owner'
                "
                :key="s.projectId"
                :id="s.projectId"
                :revision="s.revision"
                :api="api"
                :opened="currentView.tab === '成员与权限'"
                :navigate="(opened) => opened ? openProfile('成员与权限') : returnTo(routePath(4))"
                @editing="editing = $event"
                :refresh="
                  async () => {
                    await refreshSaved(s?.projectId);
                  }
                "
              />
            </section>
            <section
              class="card profile-group"
              v-if="role === 'owner' || identity.archive?.enabled"
            >
              <h2>数据管理</h2>
              <ProfileRow
                v-if="!legacySession && role === 'owner'"
                :icon="FileSpreadsheet"
                label="预算表导入导出"
                hint="Excel"
                @click="openProfile('预算表导入导出')"
              />
              <ProfileRow
                v-if="
                  (!legacySession && role === 'owner') ||
                  identity.archive?.enabled
                "
                :icon="DatabaseBackup"
                label="备份与恢复"
                @click="openProfile('备份与恢复')"
              >
                <strong class="danger" v-if="identity.archive?.failed"
                  >备份未完成</strong
                >
                <template v-else>{{
                  demoMode
                    ? "个人清单"
                    : identity.single
                      ? "SQLite"
                      : "服务端管理"
                }}</template>
              </ProfileRow>
              <ProfileRow
                v-if="role === 'owner'"
                :icon="History"
                label="操作记录"
                @click="openProfile('操作记录')"
              />
            </section>
            <section class="card profile-group profile-prefs">
              <h2>偏好设置</h2>
              <div>
                <ProfileRow
                  :icon="Palette"
                  label="外观与显示"
                  @click="openProfile('外观与显示')"
                >
                  <i class="swatch" :style="{ background: 'var(--accent)' }"></i
                  >{{ themes[theme].name }} · {{ modeName }}
                </ProfileRow>
                <button
                  v-if="!restricted"
                  class="profile-switch"
                  role="switch"
                  :aria-checked="hide"
                  @click="
                    hide = !hide;
                    prefs();
                  "
                >
                  <EyeOff />隐藏金额 <i></i>
                </button>
              </div>
            </section>
            <button
              v-if="!demoMode"
              class="card profile-logout"
              :disabled="authBusy"
              @click="logout"
            >
              <LogOut />退出登录
            </button>
            <ProfileDrawer
              v-if="panel"
              :title="panel"
              :covered="!!mode"
              :locked="dataPanel?.busy || busy"
              @back="closePanel"
            >
              <div v-if="toast" class="toast" role="status">{{ toast }}</div>
              <p v-if="err && !mode" class="warn" role="alert">
                {{ err }}<button @click="load()">重新加载</button>
              </p>
              <form v-if="panel === '编辑昵称'" @submit.prevent="saveName">
                <label
                  >此浏览器的昵称<input
                    maxlength="24"
                    v-model="nicknameInput"
                    placeholder="留空恢复默认称呼"
                /></label>
                <div class="row">
                  <button type="button" @click="closePanel">取消</button
                  ><button>保存昵称</button>
                </div>
              </form>
              <template v-if="panel === '切换项目'"
                ><button
                  v-for="p in projects"
                  :key="p.id"
                  class="line"
                  :disabled="p.id === s.projectId"
                  @click="switchProfileProject(p.id)"
                >
                  {{ p.name }}<Check v-if="p.id === s.projectId" /><ChevronRight
                    v-else
                  />
                </button>
                <button class="primary" @click="open('创建项目')">
                  <Plus />创建项目
                </button>
              </template>
              <template v-if="panel === '空间管理' || panel === '预算分类'">
                <ul
                  class="config-list"
                  v-if="
                    (panel === '空间管理' ? s.spaces : categoryPaths).length
                  "
                >
                  <li
                    v-for="item in panel === '空间管理'
                      ? s.spaces
                      : categoryPaths"
                    :key="item.id"
                  >
                    <component :is="panel === '空间管理' ? House : Tags" />{{
                      item.name
                    }}
                  </li>
                </ul>
                <p v-else>
                  当前项目暂无{{ panel === "空间管理" ? "空间" : "预算分类" }}
                </p>
                <button
                  class="primary"
                  @click="open(panel === '空间管理' ? '空间' : '分类')"
                >
                  <Plus />{{
                    panel === "空间管理" ? "新增空间" : "新增预算分类"
                  }}
                </button>
              </template>
              <section
                v-if="panel === '备份与恢复' && identity.archive?.enabled"
              >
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
                ref="dataPanel"
                :backup-mode="panel === '备份与恢复'"
                v-if="
                  ['预算表导入导出', '备份与恢复'].includes(panel) &&
                  !legacySession &&
                  role === 'owner'
                "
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
                  panel = '';
                  csrf = '';
                  err = '登录已失效，请重新登录';
                "
                @remove="removePersonal"
                @reset="resetDemo"
              />

              <template v-if="panel === '操作记录' && role === 'owner'"
                ><p v-if="!s.audit.length">暂无操作记录</p>
                <p class="record" v-for="a in s.audit" :key="a.seq">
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
              </template>
              <template v-if="panel === '外观与显示'">
                <b>主题颜色</b>
                <div class="theme-options" role="group" aria-label="主题颜色">
                  <button
                    v-for="(c, i) in themes"
                    :key="c.id"
                    :aria-pressed="theme === i"
                    :style="{ '--sample': `var(--palette-${c.id})` }"
                    @click="
                      theme = i;
                      prefs();
                    "
                  >
                    <i class="swatch" />{{ c.name }}
                    <Check v-if="theme === i" aria-hidden="true" />
                  </button>
                </div>
                <b>外观模式</b>
                <div class="mode-options" role="group" aria-label="外观模式">
                  <button
                    v-for="m in modes"
                    :key="m.id"
                    :aria-pressed="appearance === m.id"
                    @click="
                      appearance = m.id;
                      prefs();
                    "
                  >
                    <component :is="m.icon" aria-hidden="true" />{{ m.name }}
                  </button>
                </div>
                <p v-if="preferenceError" role="alert">{{ preferenceError }}</p>
              </template>
            </ProfileDrawer>
          </div>
        </div></template
      >
    </main>
    <Teleport
      v-if="mode && csrf"
      to="#profile-overlay"
      :disabled="!panel || page !== 4"
    >
      <div class="mask" @keydown.esc="cancelForm">
        <form class="sheet" @submit.prevent="save">
          <div class="row">
            <h2>
              {{
                mode === "空间"
                  ? "新增空间"
                  : mode === "分类"
                    ? "新增预算分类"
                    : mode
              }}
            </h2>
            <button
              type="button"
              aria-label="取消"
              :disabled="busy"
              @click="cancelForm"
            >
              <X />
            </button>
          </div>
          <template v-if="mode.includes('费用') && !leaf.length"
            ><p>记账前需要一个预算分类。</p>
            <button type="button" @click="open('分类')">
              先建分类 <Plus /></button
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
                    {{ e.day || "截至 " + e.cutoff }} · {{ fmt(e.amount) }} ·
                    {{ e.id.slice(0, 6) }}
                  </option>
                </select></label
              >
              <label
                >{{ mode === openingMode ? "统计截止日" : "日期"
                }}<input type="date" required v-model="f.day"
              /></label>
              <small v-if="mode === openingMode"
                >不记得具体付款日期时，填写截至所选日期已付、尚未记账的金额。</small
              >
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
            <p v-if="err" class="warn" role="alert">{{ err }}</p>
            <button type="button" v-if="conflict" @click="load()">
              刷新并保留输入
            </button>
            <button v-else class="primary" :disabled="busy || reading">
              {{
                busy
                  ? "正在保存…"
                  : mode === "确认入账"
                    ? mode
                    : panel && ["分类", "空间"].includes(mode)
                      ? "确认新增"
                      : "确认" + mode
              }}
            </button></template
          >
        </form>
      </div>
    </Teleport>
    <div role="status" class="toast" v-if="toast && !panel">{{ toast }}</div>
  </div>
</template>
