<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  ref,
  watch,
  onBeforeUnmount,
} from "vue";
import { categoryPaths, type Expense, type Item } from "./budgetView";
import type { Entry } from "./flowView";
import { analyze, compareQuotes, type QuoteLine } from "./insights";
const ExpenseChart = defineAsyncComponent(() => import("./ExpenseChart.vue"));
const props = defineProps<{
  s: {
    expenses: Expense[];
    entries: Entry[];
    categories: (Item & { parent: string })[];
    spaces: Item[];
    netPaid: number;
  };
  fmt: (v: number | null) => string;
  cents: (v: string) => number | null;
  quote: boolean;
  hide: boolean;
}>();
const paths = computed(() => categoryPaths(props.s.categories));
const spaces = computed(
  () => new Map(props.s.spaces.map((x) => [x.id, x.name])),
);
const base = computed(() =>
  props.s.expenses.map((x) => ({
    name: x.name,
    category: paths.value.get(x.category) || "",
    space: spaces.value.get(x.space) || "",
    amount: x.plan,
  })),
);
const report = computed(() => {
  try {
    return analyze(props.s.expenses, props.s.entries);
  } catch {
    return null;
  }
});
const deviation = ref(false);
const compact = new Intl.NumberFormat("zh-CN", {
  notation: "compact",
  maximumFractionDigits: 1,
});
function shortMoney(cents: number) {
  return Math.abs(cents) >= 1000000
    ? "¥" + compact.format(cents / 100)
    : props.fmt(cents);
}
const chartKind = computed(() =>
  deviation.value ? "deviation" : props.s.netPaid ? "share" : "amount",
);
const categoryRows = computed(() =>
  (report.value?.groups ?? []).map((g) => {
    const share = props.s.netPaid ? (100 * g.net) / props.s.netPaid : null;
    const shareText = share === null ? "—" : share.toFixed(1) + "%";
    const deltaText =
      g.delta === null
        ? "计划待补"
        : g.delta === 0
          ? "符合计划"
          : (g.delta > 0 ? "超出 " : "低于 ") + props.fmt(Math.abs(g.delta));
    return {
      name: paths.value.get(g.id) || "未分类",
      value: deviation.value ? g.delta : share === null ? g.net : share,
      label: deviation.value
        ? g.delta === null
          ? ""
          : (g.delta > 0 ? "+" : "") + shortMoney(g.delta)
        : (share === null ? "" : shareText + "\n") + shortMoney(g.net),
      color: deviation.value
        ? (g.delta ?? 0) > 0
          ? ("danger" as const)
          : (g.delta ?? 0) < 0
            ? ("success" as const)
            : ("muted" as const)
        : ("accent" as const),
      detail: [
        "净支出 " + props.fmt(g.net) + " · " + shareText,
        "付款 " + props.fmt(g.paid) + " · 退款 " + props.fmt(g.refund),
        deltaText,
      ],
    };
  }),
);
const monthlyRows = computed(() =>
  [...(report.value?.trend ?? [])].reverse().map((m) => ({
    name: m.month,
    value: m.value,
    label: shortMoney(m.value),
    color: m.value < 0 ? ("muted" as const) : ("accent" as const),
    detail: ["净支出 " + props.fmt(m.value)],
  })),
);
const picker = ref<HTMLInputElement>();
const source = ref(""),
  err = ref(""),
  busy = ref(false),
  onlyIssues = ref(true);
const quotes = ref<QuoteLine[]>([]);
watch(
  () => props.hide,
  (hidden) => {
    if (hidden) {
      quotes.value = [];
      source.value = err.value = "";
    }
  },
);
function confirmLeave() {
  if (!props.quote || !source.value.trim()) return true;
  if (!confirm("离开后将清除手动录入的报价，确定继续吗？")) return false;
  source.value = "";
  quotes.value = [];
  return true;
}
function preventExit(e: BeforeUnloadEvent) {
  if (props.quote && source.value.trim()) {
    e.preventDefault();
    e.returnValue = "";
  }
}
window.addEventListener("beforeunload", preventExit);
onBeforeUnmount(() => window.removeEventListener("beforeunload", preventExit));
defineExpose({ confirmLeave });
const result = computed(() => compareQuotes(base.value, quotes.value));
const issues = computed(() => result.value.filter((r) => r.flags.length));
function check() {
  err.value = "";
  try {
    const rows = source.value
      .split(/\r?\n/)
      .filter((x) => x.trim())
      .map((line, i) => {
        const fields = line.split(/\t|[|｜]/).map((x) => x.trim());
        const [category, space, name, price] = fields;
        if (fields.length !== 4 || !name || !category)
          throw Error("第 " + (i + 1) + " 行请按四列填写");
        const amount = props.cents(price);
        if (amount !== null && !Number.isSafeInteger(amount))
          throw Error("金额超出范围");
        return { category, space, name, amount };
      });
    if (!rows.length) throw Error("请先输入报价");
    quotes.value = rows;
  } catch (e) {
    quotes.value = [];
    err.value = (e as Error).message;
  }
}
async function upload(event: Event) {
  const el = event.target as HTMLInputElement,
    file = el.files?.[0];
  el.value = "";
  if (!file || busy.value) return;
  if (source.value.trim() && !confirm("导入将替换手动录入的报价，确定继续吗？"))
    return;
  busy.value = true;
  err.value = "";
  try {
    if (file.size > 4194304) throw Error("请选择 4 MB 以内的表格");
    const { readBudget } = await import("./transfer");
    const rows = await readBudget(file);
    quotes.value = rows.map(
      ([category, space, name, plan, estimate, confirmed]) => ({
        category,
        space: space ?? "",
        name,
        amount: confirmed ?? estimate ?? plan,
      }),
    );
    source.value = "";
  } catch (e) {
    quotes.value = [];
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="insights">
    <p v-if="hide" class="empty">请先显示金额，再查看分析或核验报价。</p>
    <template v-else-if="quote">
      <h2>工程报价核验</h2>
      <p>
        按分类路径、空间和费用名称与计划金额匹配。每行一项，支持从表格粘贴四列。公共空间留空。
      </p>
      <textarea
        aria-label="报价明细"
        v-model="source"
        @input="
          quotes = [];
          err = '';
        "
        :disabled="busy"
        rows="4"
        placeholder="分类 | 空间 | 费用名称 | 报价（元）"
      ></textarea>
      <div class="actions">
        <button class="on" :disabled="busy" @click="check">核验报价</button
        ><button :disabled="busy" @click="picker?.click()">
          {{ busy ? "读取中…" : "导入预算模板" }}</button
        ><input
          hidden
          ref="picker"
          type="file"
          accept=".xlsx,.xml"
          @change="upload"
        />
      </div>
      <small
        >六列模板按确认、估算、计划依次取首个已填金额。仅本次核对，不写入账本。</small
      >
      <p v-if="err" class="warn" role="alert">{{ err }}</p>
      <template v-if="quotes.length">
        <div class="row">
          <b>待核对 {{ issues.length }} / {{ result.length }} 项</b
          ><button @click="onlyIssues = !onlyIssues">
            {{ onlyIssues ? "查看全部" : "只看异常" }}
          </button>
        </div>
        <p v-if="!issues.length && onlyIssues">未发现重复、漏项或差额。</p>
        <div v-for="r in onlyIssues ? issues : result" class="record">
          <div class="row">
            <b>{{ r.row.name }}</b><strong :class="{ danger: r.flags.length }"
              >{{ r.flags.join(" · ") || "一致" }}
              {{ r.diff ? fmt(Math.abs(r.diff)) : "" }}</strong
            >
          </div>
          <small>{{ r.row.category }} · {{ r.row.space || "全屋公共" }}</small>
          <p>
            计划 {{ r.base.map((x) => fmt(x.amount)).join("、") || "—" }}　报价
            {{ r.quote.map((x) => fmt(x.amount)).join("、") || "—" }}
          </p>
        </div>
      </template></template
    >
    <p v-else-if="!report" class="warn">合计超出金额范围，请分项核对。</p>
    <p v-else-if="!report.groups.length" class="empty">
      添加费用后可查看分类占比和预算偏差。
    </p>
    <template v-else>
      <div class="row">
        <h2>分类净支出</h2>
        <strong>{{ fmt(s.netPaid) }}</strong>
      </div>
      <small
        >占比按付款减退款计算。偏差为预计支出减计划，缺少计划时不计算。</small
      >
      <div class="scroll">
        <button :class="{ on: !deviation }" @click="deviation = false">
          净支出占比</button
        ><button :class="{ on: deviation }" @click="deviation = true">
          预算偏差
        </button>
      </div>
      <div v-if="deviation" class="expense-chart-legend">
        <small><i class="chart-over"></i>超出计划</small>
        <small><i class="chart-under"></i>低于计划</small>
        <small>计划待补的分类不计偏差</small>
      </div>
      <small v-else-if="!s.netPaid"
        >净支出合计为零，无法计算占比，按金额展示。</small
      >
      <p
        v-if="deviation && categoryRows.every((row) => row.value === null)"
        class="empty"
      >
        暂无已填写计划的分类，补充预算计划后可查看偏差。
      </p>
      <ExpenseChart
        v-else
        :rows="categoryRows"
        :kind="chartKind"
        :title="deviation ? '预算偏差' : '分类净支出'"
      />
      <h2 class="expense-monthly-title">月度净支出</h2>
      <small v-if="report.undated"
        >{{ report.undated }} 笔补录无交易日，仅计入分类汇总。</small
      >
      <p v-if="!report.trend.length">暂无已入账且有交易日期的流水。</p>
      <ExpenseChart
        v-else
        :rows="monthlyRows"
        kind="monthly"
        title="月度净支出"
      />
    </template>
  </section>
</template>
