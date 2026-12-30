<script setup lang="ts">
import { computed, ref } from "vue";
import { today } from "./businessDate.mjs";
type Plan = { id: string; day: string; expense: string; amount: number };
const props = defineProps<{
  plans: Plan[];
  expenses: { id: string; name: string }[];
  fmt: (n: number) => string;
  hide: boolean;
}>();
defineEmits<{ close: [string]; add: [] }>();
const query = ref(""),
  period = ref(""),
  sort = ref(""),
  folded = ref<string[]>([]);
const names = computed(
  () => new Map(props.expenses.map((e) => [e.id, e.name])),
);
function reset() {
  query.value = period.value = sort.value = "";
  folded.value = [];
}
const groups = computed(() => {
  const map = new Map<string, Plan[]>(),
    now = today();
  const rows = props.plans.filter(
    (p) =>
      (!period.value ||
        (period.value === "late" ? p.day < now : p.day >= now)) &&
      [names.value.get(p.expense), p.day]
        .join(" ")
        .toLowerCase()
        .includes(query.value.trim().toLowerCase()),
  );
  if (sort.value === "latest") rows.reverse();
  for (const p of rows) {
    const month = p.day.slice(0, 7);
    if (!map.has(month)) map.set(month, []);
    map.get(month)!.push(p);
  }
  if (sort.value === "amount" && !props.hide)
    for (const list of map.values()) list.sort((a, b) => b.amount - a.amount);
  return [...map];
});
function toggle(k: string) {
  folded.value = folded.value.includes(k)
    ? folded.value.filter((x) => x !== k)
    : [...folded.value, k];
}
</script>
<template>
  <div class="plan-list">
    <div class="row">
      <h2>付款计划</h2>
      <button class="on" @click="$emit('add')">添加计划</button>
    </div>
    <small>计划仅作提醒，登记付款后请单独关闭提醒。</small>
    <div v-if="plans.length" class="plan-tools">
      <input
        type="search"
        placeholder="搜索费用或日期"
        aria-label="搜索付款计划"
        v-model="query"
      />
      <select v-model="period" aria-label="计划筛选">
        <option value="">全部日期</option>
        <option value="late">已逾期</option>
        <option value="next">未到期及今天</option>
      </select>
      <select v-model="sort" aria-label="计划排序">
        <option value="">日期从早到晚</option>
        <option value="latest">日期从晚到早</option>
        <option v-if="!hide" value="amount">月内金额降序</option>
      </select>
      <button @click="reset">重置</button>
    </div>
    <div v-if="!groups.length" class="empty">
      <p>{{ plans.length ? "没有匹配的计划" : "暂无待处理的付款计划" }}</p>
      <button v-if="plans.length" @click="reset">清空筛选</button>
    </div>
    <div v-for="[month, rows] in groups" :key="month">
      <button
        class="row"
        :aria-expanded="!folded.includes(month)"
        @click="toggle(month)"
      >
        {{ month }} · {{ rows.length }} 项
        {{ folded.includes(month) ? "展开" : "收起" }}
      </button>
      <template v-if="!folded.includes(month)"
        ><div class="line" v-for="p in rows" :key="p.id">
          <span
            >{{ names.get(p.expense) }} · {{ fmt(p.amount)
            }}<small :class="{ danger: p.day < today() }">{{
              p.day
            }}</small></span
          ><button @click="$emit('close', p.id)">关闭计划</button>
        </div></template
      >
    </div>
  </div>
</template>
<style scoped>
.plan-list {
  padding-top: 14px;
}
.plan-tools {
  display: grid;
  gap: 8px;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  margin: 12px 0;
}
.plan-tools > * {
  min-width: 0;
  max-width: 100%;
}
.plan-list .line span {
  overflow-wrap: anywhere;
  min-width: 0;
}
.plan-list .line button {
  flex: none;
}
@media (max-width: 800px) {
  .plan-tools {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
