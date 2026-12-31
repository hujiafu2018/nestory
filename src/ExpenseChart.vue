<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { init, use, type EChartsType } from "echarts/core";
import { BarChart } from "echarts/charts";
import {
  GridComponent,
  MarkLineComponent,
  TooltipComponent,
} from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import {
  expenseChartOption,
  type ChartKind,
  type ChartRow,
} from "./expenseChart";

use([
  BarChart,
  GridComponent,
  MarkLineComponent,
  TooltipComponent,
  SVGRenderer,
]);

const props = defineProps<{
  rows: ChartRow[];
  kind: ChartKind;
  title: string;
}>();
const viewport = ref<HTMLElement>();
const surface = ref<HTMLElement>();
const canScroll = ref(false);
const failed = ref(false);
const minWidth = computed(() => Math.max(0, props.rows.length * 92 + 72));
let chart: EChartsType | undefined;
let resizeObserver: ResizeObserver | undefined;
let themeObserver: MutationObserver | undefined;

function tooltip(index: number) {
  const row = props.rows[index];
  const box = document.createElement("div");
  if (!row) return box;
  const heading = document.createElement("strong");
  heading.textContent = row.name;
  box.append(heading);
  for (const line of row.detail) {
    const item = document.createElement("div");
    item.textContent = line;
    box.append(item);
  }
  return box;
}

function render() {
  if (!chart || !surface.value) return;
  try {
    const css = getComputedStyle(surface.value);
    const color = (name: string) => css.getPropertyValue(`--${name}`).trim();
    chart.setOption(
      expenseChartOption(
        props.rows,
        props.kind,
        css.fontFamily,
        color,
        tooltip,
      ),
      { notMerge: true },
    );
  } catch {
    failed.value = true;
  }
}

function resize() {
  if (viewport.value)
    canScroll.value =
      viewport.value.scrollWidth > viewport.value.clientWidth + 1;
  if (chart && surface.value?.clientWidth) chart.resize();
}

onMounted(() => {
  if (!surface.value || !viewport.value) return;
  try {
    chart = init(surface.value, undefined, { renderer: "svg" });
    render();
    resize();
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(viewport.value);
    resizeObserver.observe(surface.value);
    const shell = surface.value.closest(".shell");
    if (shell) {
      themeObserver = new MutationObserver(render);
      themeObserver.observe(shell, {
        attributes: true,
        attributeFilter: ["class", "data-theme"],
      });
    }
  } catch {
    failed.value = true;
  }
});
watch(
  () => [props.rows, props.kind],
  () => {
    render();
    resize();
  },
  { flush: "post" },
);
onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  themeObserver?.disconnect();
  chart?.dispose();
});
</script>

<template>
  <div class="expense-chart" :data-kind="kind">
    <div
      v-show="!failed"
      ref="viewport"
      class="expense-chart-viewport"
      :tabindex="canScroll ? 0 : undefined"
    >
      <div
        ref="surface"
        class="expense-chart-surface"
        :style="{ minWidth: minWidth + 'px' }"
        role="img"
        :aria-label="title + '柱状图'"
      ></div>
    </div>
    <small v-if="canScroll && !failed" class="expense-chart-hint"
      >左右滑动查看更多分类或月份</small
    >
    <p v-if="failed" class="warn" role="alert">
      图表暂时无法显示，可查看下方明细。
    </p>
    <details class="expense-chart-details" :open="failed || undefined">
      <summary>查看明细</summary>
      <div
        v-for="(row, index) in rows"
        :key="index"
        class="expense-chart-detail"
      >
        <b>{{ row.name }}</b>
        <small v-for="line in row.detail" :key="line">{{ line }}</small>
      </div>
    </details>
  </div>
</template>
