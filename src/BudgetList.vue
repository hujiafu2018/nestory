<script setup lang="ts">
import DetailBack from "./DetailBack.vue";
import { computed, ref, watch } from "vue";
import { displayDate, useListChrome } from "./listChrome";
import { kind, state, flowAmount } from "./flowView";
import {
  Search,
  SlidersHorizontal,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  ArrowUpDown,
  Plus,
  ReceiptText,
} from "lucide-vue-next";
import {
  groups,
  categoryPaths,
  categoryIds,
  filters,
  sorts,
  status,
  excess,
  matches,
  order,
  groupRows,
  type Expense,
  type Item,
} from "./budgetView";
const props = defineProps<{
  s: {
    projectId: string;
    expenses: Expense[];
    spaces: Item[];
    categories: (Item & { parent: string })[];
    entries: {
      id: string;
      kind: string;
      state: string;
      expense: string;
      batch: string;
      amount: number;
      day: string;
      cutoff: string;
      detail_json: string;
    }[];
    audit: { object_id: string; seq: number; action: string }[];
  };
  fmt: (n: number | null) => string;
  hide: boolean;
  tab: string;
  preference: string;
  bySpace: boolean;
  owner: boolean;
  detailId?: string;
  detailMatches?: boolean;
  navigateDetail: (id: string) => Promise<boolean>;
}>();
const emit = defineEmits<{ action: [type: string, row?: Expense] }>();
const key = props.preference + ":budget:" + props.s.projectId;
function readPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(key) || "{}");
    return {
      mode: groups.includes(p.mode) ? String(p.mode) : groups[0],
      expanded: p.expanded && typeof p.expanded === "object" ? p.expanded : {},
    };
  } catch {
    return { mode: groups[0], expanded: {} };
  }
}
const initial = readPrefs(),
  group = ref(props.bySpace ? groups[1] : initial.mode),
  expanded = ref<Record<string, boolean>>(initial.expanded);
const keyword = ref(""),
  category = ref(""),
  space = ref(""),
  filter = ref(filters[0]),
  sort = ref(sorts[0]),
  advanced = ref(false);
const query = computed(() => keyword.value.trim().toLowerCase());
const transient = ref<Record<string, boolean>>({});
const categories = computed(() => categoryPaths(props.s.categories));
const spaces = computed(
  () => new Map(props.s.spaces.map((x) => [x.id, x.name])),
);
const recent = computed(() => {
  const map = new Map<string, number>();
  if (sort.value !== sorts[4]) return map;
  const batches = new Map<string, string[]>();
  for (const e of props.s.entries) {
    const a = batches.get(e.batch) || [];
    a.push(e.expense);
    batches.set(e.batch, a);
  }
  for (const a of props.s.audit ?? []) {
    const ids =
      a.action === "expenses"
        ? [a.object_id]
        : a.action === "batches"
          ? batches.get(a.object_id) || []
          : [];
    for (const id of ids) map.set(id, Math.max(a.seq, map.get(id) || 0));
  }
  return map;
});
const choices = computed(() =>
  sorts.filter(
    (v, i) => (!props.hide || i === 0 || i === 4) && (i !== 4 || props.owner),
  ),
);
const includedCategories = computed(() =>
  categoryIds(props.s.categories, category.value),
);
const base = computed(() =>
  props.s.expenses.filter((x) => {
    if (props.tab === "待付" && !x.due) return false;
    if (props.tab === "待核对" && !x.over && x.confirmed !== null) return false;
    if (category.value && !includedCategories.value.has(x.category))
      return false;
    if (space.value && (x.space || "_common") !== space.value) return false;
    return !query.value || x.name.toLowerCase().includes(query.value);
  }),
);
const chips = computed(() =>
  filters
    .map((label) => ({
      label,
      count: base.value.filter((x) => matches(x, label)).length,
    }))
    .filter((x) => props.tab === "预算明细" || x.label === "全部" || x.count),
);
const rows = computed(() => base.value.filter((x) => matches(x, filter.value)));
const sections = computed(() =>
  groupRows(rows.value, group.value, categories.value, spaces.value).map(
    (g) => ({ ...g, rows: order(g.rows, sort.value, recent.value) }),
  ),
);
const grouped = computed(() => group.value !== groups[3]);
const searching = computed(
  () =>
    !!(
      query.value ||
      space.value ||
      category.value ||
      filter.value !== filters[0] ||
      props.tab !== "预算明细"
    ),
);
const visible = (id: string, i: number) =>
  !grouped.value ||
  (searching.value
    ? (transient.value[id] ?? true)
    : (expanded.value[id] ?? (props.s.expenses.length <= 12 || i === 0)));
const allOpen = computed(() =>
  sections.value.every((g, i) => visible(g.key, i)),
);
function toggle(id?: string, index = 0) {
  const flags = searching.value ? transient.value : expanded.value;
  if (id) flags[id] = !visible(id, index);
  else {
    const value = !allOpen.value;
    for (const g of sections.value) flags[g.key] = value;
  }
}
function reset() {
  category.value = "";
  space.value = "";
  keyword.value = "";
  filter.value = filters[0];
  sort.value = sorts[0];
}
function persist() {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({ mode: group.value, expanded: expanded.value }),
    );
  } catch {
    /* Storage may be unavailable. */
  }
}
watch([group, expanded], persist, { deep: true });
watch([query, category, space, filter, group], () => {
  transient.value = {};
});
watch(() => props.tab, reset);
watch(
  () => props.hide,
  (v) => {
    if (v) sort.value = sorts[0];
  },
);
const {
  panel,
  menu,
  position,
  current,
  show,
  close,
  openDetail,
  toolbar,
  toolbarHeight,
} = useListChrome((id) => props.s.expenses.find((x) => x.id === id), {
  id: () => props.detailId || "", matches: () => props.detailMatches !== false, navigate: props.navigateDetail,
});
const history = computed(() =>
  props.s.entries.filter((e) => e.expense === current.value?.id),
);
const canRefund = computed(
  () =>
    history.value.some((e) => e.state === "posted" && e.kind !== "refund") &&
    !!current.value?.net,
);
const progress = computed(() =>
  current.value?.confirmed
    ? Math.round((current.value.net / current.value.confirmed) * 1000) / 10
    : null,
);
async function action(type: string) {
  const x = current.value;
  if (!(await close())) return;
  if (x) emit("action", type, x);
}
const note = (raw: string) => {
  try {
    return JSON.parse(raw)?.note || "";
  } catch {
    return "";
  }
};
const showHistoryStatus = computed(() =>
  history.value.some((e) => e.state !== "posted"),
);
const amount = (x: Expense) => props.fmt(x.confirmed === null ? null : x.due);
</script>
<template>
  <div
    v-show="!detailId"
    class="expense-list"
    :style="{ '--toolbar-height': toolbarHeight + 'px' }"
  >
    <div ref="toolbar" class="tools">
      <div class="controls">
        <label class="search"
          ><Search /><input
            type="search"
            v-model="keyword"
            aria-label="搜索费用名称"
            placeholder="搜索费用名称"
        /></label>
        <button
          class="mobile filter-toggle"
          :class="{ on: advanced || category || space || sort !== sorts[0] }"
          :aria-expanded="advanced"
          @click="advanced = !advanced"
        >
          <SlidersHorizontal />筛选
        </button>
        <div class="selectors" :class="{ expanded: advanced }">
          <select aria-label="分类筛选" v-model="category">
            <option value="">全部分类</option>
            <option v-for="[id, name] in categories" :key="id" :value="id">
              {{ name }}
            </option>
          </select>
          <select aria-label="空间筛选" v-model="space">
            <option value="">全部空间</option>
            <option value="_common">全屋公共</option>
            <option v-for="[id, name] in spaces" :key="id" :value="id">
              {{ name }}
            </option>
          </select>
          <label class="sort"
            ><ArrowUpDown /><select aria-label="费用排序" v-model="sort">
              <option v-for="v in choices" :key="v">{{ v }}</option>
            </select></label
          >
          <button @click="reset">重置</button>
        </div>
      </div>
      <div class="chips scroll">
        <button
          v-for="c in chips"
          :key="c.label"
          :aria-pressed="filter === c.label"
          @click="filter = c.label"
        >
          {{ c.label }} <span>{{ c.count }}</span>
        </button>
      </div>
      <div class="group-tools">
        <select aria-label="分组方式" v-model="group">
          <option v-for="g in groups" :key="g">{{ g }}</option>
        </select>
        <small>{{ rows.length }} 项费用</small>
        <button v-if="grouped && sections.length" @click="toggle()">
          {{ allOpen ? "全部折叠" : "全部展开" }}
        </button>
      </div>
      <div v-if="rows.length" class="columns desktop">
        <span>费用名称</span><span>计划金额</span><span>确认金额</span
        ><span>净已付</span><span>待支付</span><span>付款状态</span
        ><span>操作</span>
      </div>
    </div>
    <div v-if="!rows.length" class="empty">
      <ReceiptText />
      <p>
        {{
          !s.expenses.length
            ? "暂无费用明细"
            : searching
              ? "没有匹配的费用"
              : "暂无记录"
        }}
      </p>
      <button
        v-if="!s.expenses.length"
        @click="emit('action', s.categories.length ? '新增费用' : '分类')"
      >
        <Plus />{{ s.categories.length ? "新增费用" : "添加首个预算分类" }}
      </button>
      <button
        v-else-if="keyword || category || space || filter !== filters[0]"
        @click="reset"
      >
        清空筛选
      </button>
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
        ><span>{{ g.rows.length }} 项</span>
        <small
          >已付 {{ fmt(g.paid) }}　待付
          {{ fmt(g.unknown === g.rows.length ? null : g.due)
          }}<template v-if="g.unknown">
            · {{ g.unknown }} 项未定价</template
          ></small
        >
      </button>
      <template v-if="visible(g.key, i)">
        <div class="expense-row" v-for="x in g.rows" :key="x.id">
          <button
            class="expense"
            :aria-label="'查看费用 ' + x.name"
            @click="show(x)"
          >
            <span class="name" :title="x.name">{{ x.name }}</span>
            <span class="desktop">{{ fmt(x.plan) }}</span>
            <b :class="{ danger: !!excess(x) }">{{ fmt(x.confirmed) }}</b>
            <span class="desktop">{{ fmt(x.net) }}</span>
            <span class="desktop">{{ amount(x) }}</span>
            <span class="badge" :data-state="status(x)">{{ status(x) }}</span>
            <small class="mobile">{{
              x.confirmed === null
                ? "计划 " + fmt(x.plan) + " · 已付 " + fmt(x.net)
                : "已付 " +
                  fmt(x.net) +
                  " · " +
                  (x.over ? "超付 " + fmt(x.over) : "待付 " + amount(x))
            }}</small>
            <ChevronRight class="mobile" />
          </button>
          <button
            class="dots"
            :aria-label="x.name + ' 更多操作'"
            @click="show(x, $event)"
          >
            <Ellipsis />
          </button>
        </div>
      </template>
    </section>
  </div>
  <template v-if="detailId">
    <DetailBack :label="'返回' + tab" @back="close" />
    <section v-if="current" class="card page-detail">
          <div class="row heading">
            <h2>{{ current.name }}</h2>
          </div>
          <div class="body">
            <small
              >{{ categories.get(current.category) }} ·
              {{ spaces.get(current.space) || "全屋公共" }}</small
            >
            <div class="amount-card">
              <div class="row">
                <span>确认金额</span
                ><span class="badge" :data-state="status(current)">{{
                  status(current)
                }}</span>
              </div>
              <strong>{{ fmt(current.confirmed) }}</strong>
              <template v-if="progress !== null && !hide"
                ><div class="bar">
                  <i :style="{ width: Math.min(100, progress) + '%' }" />
                </div>
                付款进度 {{ progress }}%</template
              >
            </div>
            <div
              class="row metric"
              v-for="[title, value] in [
                ['计划金额', fmt(current.plan)],
                ['最新估算', fmt(current.estimate)],
                ['净已付', fmt(current.net)],
                ['待支付', amount(current)],
              ]"
              :key="title"
            >
              <span>{{ title }}</span><b>{{ value }}</b>
            </div>
            <div v-if="excess(current)" class="row metric danger">
              超出计划<b>{{ fmt(excess(current)) }}</b>
            </div>
            <div v-if="current.over" class="row metric danger">
              已超付<b>{{ fmt(current.over) }}</b>
            </div>
            <h2>资金流水记录</h2>
            <p v-if="!history.length">暂无资金流水</p>
            <div v-for="e in history" :key="e.id" class="record">
              <div class="row">
                <b>{{ kind(e) }}</b><strong>{{ flowAmount(e, fmt, hide) }}</strong>
              </div>
              <small>{{ displayDate(e.day || e.cutoff) }}<template v-if="showHistoryStatus"> · {{ state(e) }}</template></small>
              <p v-if="!hide && note(e.detail_json)">
                {{ note(e.detail_json) }}
              </p>
            </div>
          </div>
        <footer v-if="!hide">
          <button :disabled="!canRefund" @click="action('退款')">
            登记退款
          </button>
          <button @click="action('付款')">登记付款</button>
        </footer>
        <small v-else>请先显示金额再操作</small>
    </section>
    <section v-else class="card page-detail"><p>该费用不存在或当前项目无权访问。</p></section>
  </template>
  <dialog ref="panel" class="popup" :style="position" aria-label="费用更多操作" @cancel.prevent="close" @click.self="close">
    <div v-if="current && menu" class="drawer">
      <button @click="openDetail">查看详情</button>
        <footer v-if="!hide">
          <button @click="action('修改费用')">修改费用</button>
          <button :disabled="!canRefund" @click="action('退款')">
            登记退款
          </button>
          <button @click="action('付款')">登记付款</button>
        </footer>
        <small v-else>请先显示金额再操作</small>
    </div>
  </dialog>
</template>
<style scoped src="./budget-list.css"></style>
