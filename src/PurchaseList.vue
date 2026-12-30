<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, onMounted } from "vue";
import { stages } from "../progress.mjs";
import { displayDate } from "./listChrome";
import { categoryIds, categoryPaths, type Item } from "./budgetView";
import {
  ChevronDown,
  Ellipsis,
  SlidersHorizontal,
  ChevronRight,
  Plus,
  Search,
  ShoppingBag,
} from "lucide-vue-next";
type Row = {
  id: string;
  name: string;
  category?: string;
  room: string;
  count: number;
  deadline: string;
  state: string;
  payment: string;
  offer?: string;
  amount: string;
};
const props = defineProps<{
  categories: (Item & { parent: string })[];
  rows: Row[];
  spaces: { id: string; name: string }[];
  hasItems: boolean;
}>();
const emit = defineEmits<{ add: []; show: [id: string]; edit: [id: string] }>();
const menu = ref<HTMLDialogElement>();
const menuRow = ref<Row>();
function more(row: Row, event: MouseEvent) {
  menuRow.value = row;
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  if (menu.value) {
    menu.value.style.left = Math.max(8, box.right - 174) + "px";
    menu.value.style.top = Math.max(8, Math.min(window.innerHeight - 116, box.bottom + 4)) + "px";
    menu.value.showModal();
  }
}
function choose(edit: boolean) {
  menu.value?.close();
  if (menuRow.value) edit ? emit("edit", menuRow.value.id) : emit("show", menuRow.value.id);
}
const query = defineModel<string>("query", { required: true });
const space = defineModel<string>("space", { required: true });
const status = defineModel<string>("status", { required: true });
const category = defineModel<string>("category", { required: true });
const paths = computed(() => categoryPaths(props.categories));
const sort = ref("");
const advanced = ref(false);
const keyOf = (x: Row) =>
  x.category && paths.value.has(x.category) ? x.category : "-";
const base = computed(() => {
  if (!category.value) return props.rows;
  const ids = categoryIds(props.categories, category.value);
  return props.rows.filter((x) => ids.has(keyOf(x)));
});
const filtered = computed(() =>
  base.value
    .filter((x) => !status.value || x.state === status.value)
    .sort((a, b) =>
      sort.value === "name"
        ? a.name.localeCompare(b.name, "zh-CN")
        : sort.value === "deadline"
          ? (a.deadline || "9999-99-99").localeCompare(
              b.deadline || "9999-99-99",
            )
          : sort.value === "offers"
            ? b.count - a.count
            : 0,
    ),
);
const chips = computed(() =>
  ["", ...stages].map((value) => ({
    value,
    count: value
      ? base.value.filter((x) => x.state === value).length
      : base.value.length,
  })),
);
const sections = computed(() => {
  const grouped = new Map<string, Row[]>();
  for (const row of filtered.value) {
    const key = keyOf(row);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(row);
  }
  return Array.from(grouped, ([key, rows]) => ({
    key,
    rows,
    name: paths.value.get(key) || "未分类",
  }));
});
const expanded = ref(new Map<string, boolean>());
const searching = computed(
  () => !!(query.value || status.value || category.value || space.value),
);
const transient = ref(new Map<string, boolean>());
watch([query, status, category, space], () => transient.value.clear());
const flags = computed(() =>
  searching.value ? transient.value : expanded.value,
);
const visible = (key: string, i: number) =>
  flags.value.get(key) ??
  (searching.value || filtered.value.length <= 12 || i === 0);
const allOpen = computed(() =>
  sections.value.every((g, i) => visible(g.key, i)),
);
function toggleAll() {
  const open = !allOpen.value;
  for (const g of sections.value) flags.value.set(g.key, open);
}
const toolbar = ref<HTMLElement>();
const toolbarHeight = ref(0);
let observer: ResizeObserver;
onMounted(() => {
  observer = new ResizeObserver(() => {
    toolbarHeight.value = toolbar.value?.offsetHeight ?? 0;
  });
  observer.observe(toolbar.value!);
});
onBeforeUnmount(() => observer.disconnect());
function reset() {
  sort.value = "";
  category.value = "";
  query.value = space.value = status.value = "";
}
</script>
<template>
  <div
    class="card expense-list purchase-list"
    :style="{ '--toolbar-height': toolbarHeight + 'px' }"
  >
    <div class="row">
      <h2>采购清单 · {{ filtered.length }}</h2>
      <button class="on" @click="emit('add')"><Plus />新增采购</button>
    </div>
    <div ref="toolbar" class="tools">
      <div class="controls">
        <label class="search"
          ><Search /><input
            type="search"
            v-model="query"
            aria-label="搜索商品、品牌或商家"
            placeholder="搜索商品、品牌或商家"
        /></label>
        <button
          class="mobile filter-toggle"
          :class="{ on: advanced || category || space || sort }"
          :aria-expanded="advanced"
          @click="advanced = !advanced"
        >
          <SlidersHorizontal />筛选
        </button>
        <div class="selectors" :class="{ expanded: advanced }">
          <select v-model="category" aria-label="分类筛选">
            <option value="">全部分类</option>
            <option v-for="[id, name] in paths" :key="id" :value="id">
              {{ name }}
            </option>
            <option value="-">未分类</option>
          </select>
          <select v-model="space" aria-label="空间筛选">
            <option value="">全部空间</option>
            <option value="-">全屋公共</option>
            <option v-for="x in spaces" :key="x.id" :value="x.id">
              {{ x.name }}
            </option>
          </select>
          <select v-model="sort" aria-label="采购排序">
            <option value="">默认排序</option>
            <option value="deadline">下单期限优先</option>
            <option value="offers">方案数量优先</option>
            <option value="name">名称排序</option>
          </select>
          <button @click="reset">重置</button>
        </div>
      </div>
      <div class="chips scroll" role="group" aria-label="状态筛选">
        <button
          v-for="c in chips"
          :key="c.value"
          :aria-pressed="status === c.value"
          @click="status = c.value"
        >
          {{ c.value || "全部" }} <span>{{ c.count }}</span>
        </button>
      </div>
      <div v-if="filtered.length" class="group-tools">
        <small
          >{{ sections.length }} 个分类 · {{ filtered.length }} 项采购</small
        ><button @click="toggleAll">
          {{ allOpen ? "全部折叠" : "全部展开" }}
        </button>
      </div>
      <div v-if="filtered.length" class="columns desktop">
        <span>采购名称</span><span>空间</span><span>方案数</span
        ><span>已选方案</span><span>选定金额 / 付款</span><span>最晚下单</span
        ><span>采购状态</span><span></span>
      </div>
    </div>
    <div v-if="!filtered.length" class="empty">
      <ShoppingBag />
      <p>{{ hasItems ? "没有符合条件的采购项" : "准备买些什么？" }}</p>
      <button v-if="hasItems" @click="reset">清空筛选</button>
    </div>
    <section class="group" v-for="(g, i) in sections" :key="g.key">
      <button
        class="group-heading"
        :aria-expanded="visible(g.key, i)"
        @click="flags.set(g.key, !visible(g.key, i))"
      >
        <component :is="visible(g.key, i) ? ChevronDown : ChevronRight" /><b>{{
          g.name
        }}</b
        ><span>{{ g.rows.length }} 项</span>
      </button>
      <template v-if="visible(g.key, i)">
        <div class="expense-row" v-for="x in g.rows" :key="x.id">
          <button class="expense" @click="emit('show', x.id)">
            <span class="name" :title="x.name">{{ x.name }}</span>
            <span class="desktop clip" :title="x.room">{{ x.room }}</span>
            <span class="desktop">{{ x.count }}</span>
            <span class="desktop clip" :title="x.offer">{{
              x.offer || "—"
            }}</span>
            <b
              >{{ x.amount
              }}<span class="desktop payment">{{ x.payment }}</span></b
            >
            <span class="desktop">{{ displayDate(x.deadline) }}</span>
            <span class="badge" :data-state="x.state">{{ x.state }}</span>
            <small class="mobile"
              >{{ x.room }} · {{ x.payment }} · {{ x.count }} 个方案{{
                x.deadline ? " · 最晚下单 " + displayDate(x.deadline) : ""
              }}{{ x.offer ? " · " + x.offer : "" }}</small
            >
            <ChevronRight class="mobile" />
          </button>
          <button class="dots" :aria-label="x.name + ' 更多操作'" @click="more(x, $event)"><Ellipsis /></button>
        </div>
      </template>
    </section>
    <dialog ref="menu" class="popup" aria-label="采购更多操作" @click.self="menu?.close()">
      <div class="drawer"><button @click="choose(false)">查看详情</button><button @click="choose(true)">编辑采购</button></div>
    </dialog>
  </div>
</template>
<style scoped src="./budget-list.css"></style>
<style scoped>
.purchase-list {
  --cols: minmax(88px, 0.56fr) minmax(64px, 1fr) 54px minmax(80px, 1.4fr)
    minmax(110px, 1.2fr) 96px 76px;
  --end: 48px;
}
.selectors {
  flex: 1;
  min-width: min(380px, 100%);
}
.chips {
  padding-bottom: 10px;
}
.clip,
.expense small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.expense svg {
  color: var(--muted);
}
@media (min-width: 801px) {
  .payment {
    display: block;
    font-size: 12px;
    font-weight: 400;
    color: var(--muted);
  }
}
.chips button {
  flex: none;
}
.badge[data-state="已下单"] {
  color: light-dark(#6940a5, #d6baff);
  background: light-dark(#f1eaff, #45305e);
}
.badge[data-state="已到货"] {
  color: light-dark(#006771, #89e2eb);
  background: light-dark(#daf5f7, #174449);
}
.badge[data-state="待安装"] {
  color: light-dark(#a13759, #ffb6cb);
  background: light-dark(#ffe9ef, #562839);
}
@media (min-width: 801px) {
  .expense {
    grid-template-columns: var(--cols);
  }
}
</style>
