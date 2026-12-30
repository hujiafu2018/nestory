<script setup lang="ts">
import DetailBack from "./DetailBack.vue";
import { computed, ref, watch } from "vue";
import {
  Search,
  SlidersHorizontal,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  ReceiptText,
  Plus,
} from "lucide-vue-next";
import { categoryPaths, type Expense, type Item } from "./budgetView";
import {
  type Entry,
  kind,
  state,
  entryDate,
  flowAmount,
  flowTypes,
  entrySource,
  entryDetails,
  flowGroups,
  flowSorts,
  orderEntries,
} from "./flowView";
import { displayDate, useListChrome } from "./listChrome";

const props = defineProps<{
  s: {
    projectId: string;
    entries: Entry[];
    expenses: Expense[];
    categories: (Item & { parent: string })[];
  };
  fmt: (n: number | null) => string;
  hide: boolean;
  preference: string;
  demo: boolean;
  proofHref: (batch: string) => string;
  detailId?: string;
  detailMatches?: boolean;
  navigateDetail: (id: string) => Promise<boolean>;
}>();
const emit = defineEmits<{
  action: [type: string, entry: Entry];
  proof: [batch: string];
  add: [];
}>();
const byExpense = computed(
  () => new Map(props.s.expenses.map((x) => [x.id, x])),
);
const categories = computed(() => categoryPaths(props.s.categories));
const name = (e: Entry) => byExpense.value.get(e.expense)?.name || "未知费用";
const category = (e: Entry) => byExpense.value.get(e.expense)?.category || "";
const month = (e: Entry) => entryDate(e).slice(0, 7) || "日期未填";
const months = computed(() =>
  [...new Set(props.s.entries.map(month))].sort((a, b) => b.localeCompare(a)),
);
const statuses = ["全部", "已入账", "待确认", "已作废"];
const keyword = ref(""),
  typeFilter = ref(""),
  monthFilter = ref(""),
  statusFilter = ref(statuses[0]),
  sort = ref(flowSorts[0]),
  advanced = ref(false);
const query = computed(() => keyword.value.trim().toLowerCase());
const storageKey = props.preference + ":flow:" + props.s.projectId;
function prefs() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) || "{}");
    const flags =
      value.expanded && typeof value.expanded === "object"
        ? value.expanded
        : {};
    const previous = flags["按流水类型:历史支出"] ?? flags["按流水类型:期初"];
    if (typeof previous === "boolean") flags["按流水类型:付款"] ??= previous;
    return {
      mode: flowGroups.includes(value.mode)
        ? String(value.mode)
        : flowGroups[0],
      expanded: flags,
    };
  } catch {
    return { mode: flowGroups[0], expanded: {} };
  }
}
const initial = prefs(),
  group = ref(initial.mode),
  expanded = ref<Record<string, boolean>>(initial.expanded);
const transient = ref<Record<string, boolean>>({});
const searching = computed(
  () =>
    !!(
      query.value ||
      typeFilter.value ||
      monthFilter.value ||
      statusFilter.value !== statuses[0]
    ),
);
const base = computed(() =>
  props.s.entries.filter(
    (e) =>
      (!typeFilter.value || kind(e) === typeFilter.value) &&
      (!monthFilter.value || month(e) === monthFilter.value) &&
      (!query.value ||
        [name(e), entryDate(e), displayDate(entryDate(e)), e.id, e.batch].some(
          (v) => v.toLowerCase().includes(query.value),
        )),
  ),
);
const chips = computed(() =>
  statuses.map((label) => ({
    label,
    count: base.value.filter((e) => label === statuses[0] || state(e) === label)
      .length,
  })),
);
const rows = computed(() =>
  orderEntries(
    base.value.filter(
      (e) =>
        statusFilter.value === statuses[0] || state(e) === statusFilter.value,
    ),
    sort.value,
  ),
);
const showStatus = computed(
  () =>
    props.s.entries.some((e) => e.state !== "posted") ||
    statusFilter.value !== statuses[0],
);
const grouped = computed(() => group.value !== flowGroups[3]);
const sections = computed(() => {
  const map = new Map<string, { key: string; name: string; rows: Entry[] }>();
  for (const e of rows.value) {
    const id =
      group.value === flowGroups[0]
        ? month(e)
        : group.value === flowGroups[1]
          ? category(e)
          : group.value === flowGroups[2]
            ? kind(e)
            : "";
    const label =
      group.value === flowGroups[1] ? categories.value.get(id) || "未分类" : id;
    const key = group.value + ":" + id;
    if (!map.has(key)) map.set(key, { key, name: label, rows: [] });
    map.get(key)!.rows.push(e);
  }
  return [...map.values()];
});
const visible = (id: string, index: number) =>
  !grouped.value ||
  (searching.value
    ? (transient.value[id] ?? true)
    : (expanded.value[id] ?? (props.s.entries.length <= 12 || index === 0)));
const allOpen = computed(() =>
  sections.value.every((g, i) => visible(g.key, i)),
);
function toggle(id?: string, index = 0) {
  const flags = searching.value ? transient.value : expanded.value;
  if (id) flags[id] = !visible(id, index);
  else {
    const open = !allOpen.value;
    for (const g of sections.value) flags[g.key] = open;
  }
}
function reset() {
  keyword.value = "";
  typeFilter.value = "";
  monthFilter.value = "";
  statusFilter.value = statuses[0];
  sort.value = flowSorts[0];
}
watch(
  [group, expanded],
  () => {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ mode: group.value, expanded: expanded.value }),
      );
    } catch {}
  },
  { deep: true },
);
watch([query, typeFilter, monthFilter, statusFilter, group], () => {
  transient.value = {};
});
watch(
  () => props.hide,
  (value) => {
    if (value) sort.value = flowSorts[0];
  },
);
const { panel, menu, position, current, show, close, openDetail, toolbar, toolbarHeight } =
  useListChrome((id) => props.s.entries.find((e) => e.id === id), {
    id: () => props.detailId || "", matches: () => props.detailMatches !== false, navigate: props.navigateDetail,
  });
const detail = computed(() =>
  current.value ? entryDetails(current.value) : {},
);
const dateLabel = (e: Entry) => displayDate(entryDate(e));
async function action(type: string) {
  const e = current.value;
  if (!e || props.hide) return;
  if (!(await close())) return;
  emit("action", type, e);
}
function viewProof() {
  if (current.value && !props.hide) emit("proof", current.value.batch);
}
defineExpose({
  show,
  pending() {
    statusFilter.value = "待确认";
  },
});
</script>

<template>
  <div
    v-show="!detailId"
    class="expense-list flow-list"
    :class="{ 'without-status': !showStatus }"
    :style="{ '--toolbar-height': toolbarHeight + 'px' }"
  >
    <div ref="toolbar" class="tools">
      <div class="controls">
        <label class="search"
          ><Search /><input
            type="search"
            v-model="keyword"
            placeholder="搜索名称、日期、流水号"
            aria-label="搜索资金流水"
        /></label>
        <button
          class="mobile filter-toggle"
          :class="{
            on: advanced || typeFilter || monthFilter || sort !== flowSorts[0],
          }"
          :aria-expanded="advanced"
          @click="advanced = !advanced"
        >
          <SlidersHorizontal />筛选
        </button>
        <div class="selectors" :class="{ expanded: advanced }">
          <select v-model="typeFilter" aria-label="流水类型筛选">
            <option value="">全部类型</option>
            <option v-for="t in flowTypes" :key="t">{{ t }}</option>
          </select>
          <select v-model="monthFilter" aria-label="流水月份筛选">
            <option value="">全部月份</option>
            <option v-for="m in months" :key="m">{{ m }}</option>
          </select>
          <label class="sort"
            ><ArrowUpDown /><select v-model="sort" aria-label="流水排序">
              <option
                v-for="v in hide ? flowSorts.slice(0, 2) : flowSorts"
                :key="v"
              >
                {{ v }}
              </option>
            </select></label
          >
          <button @click="reset">重置</button>
        </div>
      </div>
      <div class="chips scroll">
        <button
          v-for="c in chips"
          :key="c.label"
          :aria-pressed="statusFilter === c.label"
          @click="statusFilter = c.label"
        >
          {{ c.label }} <span>{{ c.count }}</span>
        </button>
      </div>
      <div class="group-tools">
        <select v-model="group" aria-label="流水分组方式">
          <option v-for="g in flowGroups" :key="g">{{ g }}</option>
        </select>
        <small>{{ rows.length }} 笔流水</small>
        <button v-if="grouped && sections.length" @click="toggle()">
          {{ allOpen ? "全部折叠" : "全部展开" }}
        </button>
      </div>
      <div v-if="rows.length" class="columns desktop">
        <span>费用名称</span><span>流水日期</span><span>流水类型</span
        ><span>金额</span><span v-if="showStatus">入账状态</span
        ><span>操作</span>
      </div>
    </div>
    <div v-if="!rows.length" class="empty">
      <ReceiptText />
      <p>{{ s.entries.length ? "没有匹配的流水" : "暂无流水" }}</p>
      <button
        v-if="!s.entries.length && !hide && s.expenses.length"
        @click="emit('add')"
      >
        <Plus />登记付款
      </button>
      <button v-else-if="searching" @click="reset">清空筛选</button>
    </div>
    <section v-for="(g, i) in sections" :key="g.key" class="group">
      <button
        v-if="grouped"
        class="group-heading"
        :aria-expanded="visible(g.key, i)"
        @click="toggle(g.key, i)"
      >
        <component :is="visible(g.key, i) ? ChevronDown : ChevronRight" /><b>{{
          g.name
        }}</b
        ><span>{{ g.rows.length }} 笔</span>
      </button>
      <template v-if="visible(g.key, i)">
        <div v-for="e in g.rows" :key="e.id" class="expense-row flow-row">
          <button
            class="expense"
            :aria-label="'查看流水 ' + name(e) + ' ' + e.id.slice(0, 6)"
            @click="show(e)"
          >
            <span class="name" :title="name(e)">{{ name(e) }}</span>
            <span class="desktop date">{{ dateLabel(e) }}</span>
            <span class="desktop flow-kind">{{ kind(e) }}</span>
            <b :class="{ refund: e.kind === 'refund' }">{{
              flowAmount(e, fmt, hide)
            }}</b>
            <span v-if="showStatus" class="badge" :data-state="state(e)">{{
              state(e)
            }}</span>
            <small class="mobile">{{ dateLabel(e) }} · {{ kind(e) }}</small>
            <ChevronRight class="mobile" />
          </button>
          <button
            class="dots"
            :aria-label="name(e) + ' 流水更多操作'"
            @click="show(e, $event)"
          >
            <Ellipsis />
          </button>
        </div>
      </template>
    </section>
  </div>
  <template v-if="detailId">
    <DetailBack label="返回资金流水" @back="close" />
    <section v-if="current" class="card page-detail">
          <div class="row heading">
            <h2>{{ name(current) }}</h2>
          </div>
          <div class="body">
            <div class="amount-card">
              <div class="row">
                <span>{{ kind(current) }}金额</span
                ><span
                  v-if="showStatus"
                  class="badge"
                  :data-state="state(current)"
                  >{{ state(current) }}</span
                >
              </div>
              <strong :class="{ refund: current.kind === 'refund' }">{{
                flowAmount(current, fmt, hide)
              }}</strong>
            </div>
            <div class="row metric">
              <span>记录来源</span><b>{{ entrySource(current) }}</b>
            </div>
            <div class="row metric">
              <span>{{
                current.kind === "opening" ? "统计截止日" : "流水日期"
              }}</span><b>{{ dateLabel(current) }}</b>
            </div>
            <div class="row metric">
              <span>预算分类</span
              ><b>{{ categories.get(category(current)) || "未分类" }}</b>
            </div>
            <div class="row metric">
              <span>流水编号</span
              ><b :title="current.id">{{ current.id.slice(0, 6) }}</b>
            </div>
            <template v-if="!hide">
              <h2>备注与原因</h2>
              <p class="flow-note" v-if="detail.note">{{ detail.note }}</p>
              <p class="flow-note" v-if="detail.reason">{{ detail.reason }}</p>
              <p v-if="!detail.note && !detail.reason">暂无备注</p>
              <div v-if="current.proof" class="row metric">
                <span>付款凭证</span>
                <a
                  v-if="!demo"
                  :href="proofHref(current.batch)"
                  target="_blank"
                  rel="noopener noreferrer"
                  >查看凭证</a
                >
                <button v-else @click="viewProof">查看凭证</button>
              </div>
              <small v-if="current.state !== 'void'"
                >确认入账或作废将作用于整批流水。</small
              >
            </template>
          </div>
        <footer
          v-if="!hide && (current.state !== 'void' || (menu && current.proof))"
        >
          <button
            class="post-action"
            v-if="current.state === 'pending'"
            @click="action('确认入账')"
          >
            确认入账
          </button>
          <button
            v-if="current.state === 'posted' && current.kind !== 'refund'"
            @click="action('退款')"
          >
            退款
          </button>
          <button
            class="void-action"
            v-if="current.state !== 'void'"
            @click="action('作废')"
          >
            作废
          </button>
        </footer>
        <small v-if="hide">请先显示金额再操作</small>
    </section>
    <section v-else class="card page-detail"><p>该流水不存在或当前项目无权访问。</p></section>
  </template>
  <dialog ref="panel" class="popup" :style="position" aria-label="流水更多操作" @cancel.prevent="close" @click.self="close">
    <div v-if="current && menu" class="drawer">
      <button @click="openDetail">查看详情</button>
        <footer
          v-if="!hide && (current.state !== 'void' || (menu && current.proof))"
        >
          <template v-if="menu && current.proof">
            <a
              v-if="!demo"
              :href="proofHref(current.batch)"
              target="_blank"
              rel="noopener noreferrer"
              >查看凭证</a
            >
            <button v-else @click="viewProof">查看凭证</button>
          </template>
          <button
            class="post-action"
            v-if="current.state === 'pending'"
            @click="action('确认入账')"
          >
            确认入账
          </button>
          <button
            v-if="current.state === 'posted' && current.kind !== 'refund'"
            @click="action('退款')"
          >
            退款
          </button>
          <button
            class="void-action"
            v-if="current.state !== 'void'"
            @click="action('作废')"
          >
            作废
          </button>
        </footer>
        <small v-if="hide">请先显示金额再操作</small>
    </div>
  </dialog>
</template>

<style scoped src="./budget-list.css"></style>
<style scoped>
.flow-list {
  --cols: minmax(96px, 0.6fr) minmax(96px, 1fr) minmax(72px, 0.8fr)
    minmax(104px, 1fr) 90px;
}
.flow-list.without-status {
  --cols: minmax(96px, 1fr) minmax(96px, 1fr) minmax(90px, 0.8fr)
    minmax(104px, 1fr);
}
.columns span:nth-child(2),
.columns span:nth-child(3),
.date,
.flow-kind {
  text-align: center;
}
.flow-list.without-status .columns span:nth-child(4) {
  text-align: right;
}
.badge[data-state="已入账"] {
  background: var(--success-bg);
  color: var(--success);
}
.badge[data-state="待确认"] {
  background: var(--warning-bg);
  color: var(--warning-badge);
}
.badge[data-state="已作废"] {
  background: var(--bg);
  color: var(--muted);
}
.refund {
  color: var(--success);
}
.flow-note {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.metric b {
  min-width: 0;
  text-align: right;
}
footer :is(button, a) {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  border-radius: 10px;
  background: var(--soft);
  color: var(--accent);
}
footer .post-action {
  background: var(--primary);
  color: var(--on-primary);
}
footer .void-action {
  background: var(--danger-bg);
  color: var(--danger-badge);
}
.popup footer :is(button, a) {
  background: none;
  width: 100%;
}
.popup footer :is(button, a):hover {
  background: var(--soft);
}
@media (max-width: 800px) {
  .flow-list .expense {
    grid-template-columns: minmax(0, 1fr) auto minmax(0, max-content) 16px;
  }
}
</style>
