import type { EChartsCoreOption } from "echarts/core";

export type ChartRow = {
  name: string;
  value: number | null;
  label: string;
  detail: string[];
  color?: "accent" | "success" | "danger" | "muted";
};

export type ChartKind = "share" | "amount" | "deviation" | "monthly";

function axisName(rows: ChartRow[], kind: ChartKind, index: string) {
  const row = rows[Number(index)];
  if (!row) return "";
  if (kind === "monthly") return row.name;
  const chars = Array.from(row.name);
  const name =
    chars.length > 12
      ? chars.slice(0, 6).join("") + "\n" + chars.slice(6, 11).join("") + "…"
      : chars.slice(0, 6).join("") +
        (chars.length > 6 ? "\n" + chars.slice(6).join("") : "");
  return (
    name + (kind === "deviation" && row.value === null ? "\n待补计划" : "")
  );
}

const compact = new Intl.NumberFormat("zh-CN", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export function expenseChartOption(
  rows: ChartRow[],
  kind: ChartKind,
  fontFamily: string,
  color: (name: string) => string,
  tooltip: (index: number) => HTMLElement | string,
): EChartsCoreOption {
  const percent = kind === "share";
  return {
    animation: false,
    textStyle: { color: color("ink"), fontFamily: fontFamily },
    grid: {
      top: 38,
      left: 8,
      right: 12,
      bottom: 10,
      outerBoundsMode: "same",
      outerBoundsContain: "axisLabel",
    },
    tooltip: {
      trigger: "axis",
      triggerOn: "mousemove|click",
      axisPointer: {
        type: "shadow",
        shadowStyle: { color: color("soft"), opacity: 0.7 },
      },
      confine: true,
      backgroundColor: color("paper"),
      borderColor: color("border"),
      textStyle: { color: color("ink"), fontSize: 12 },
      extraCssText:
        "max-width:240px; white-space:normal; overflow-wrap:anywhere;",
      formatter: (params: { dataIndex: number }[]) =>
        tooltip(params[0]?.dataIndex ?? -1),
    },
    xAxis: {
      type: "category",
      data: rows.map((_, index) => String(index)),
      axisLabel: {
        color: color("muted"),
        fontSize: 12,
        interval: 0,
        formatter: (index: string) => axisName(rows, kind, index),
        margin: 10,
      },
      axisLine: { onZero: false, lineStyle: { color: color("border") } },
      axisTick: { show: false },
    },
    yAxis: {
      type: "value",
      name: percent ? "占比" : "金额（元）",
      nameTextStyle: { color: color("muted"), align: "left", fontSize: 11 },
      nameGap: 12,
      scale: false,
      axisLabel: {
        color: color("muted"),
        fontSize: 11,
        formatter: (value: number) =>
          percent ? `${compact.format(value)}%` : compact.format(value / 100),
      },
      splitNumber: 4,
      splitLine: { lineStyle: { color: color("border"), type: "dashed" } },
    },
    series: [
      {
        type: "bar",
        barMaxWidth: 54,
        data: rows.map((row) => ({
          value: row.value,
          itemStyle: {
            color: color(row.color || "accent"),
            borderRadius: (row.value ?? 0) < 0 ? [0, 0, 4, 4] : [4, 4, 0, 0],
          },
          label: {
            show: row.value !== null,
            formatter: row.label,
            position: (row.value ?? 0) < 0 ? "bottom" : "top",
            color: color("ink"),
            fontSize: 11,
            lineHeight: 14,
          },
        })),
        emphasis: { itemStyle: { opacity: 0.8 } },
        ...(kind === "deviation"
          ? {
              markLine: {
                silent: true,
                symbol: "none",
                label: { show: false },
                lineStyle: {
                  color: color("muted"),
                  type: "solid",
                  width: 1,
                },
                data: [{ yAxis: 0 }],
              },
            }
          : {}),
      },
    ],
  };
}
