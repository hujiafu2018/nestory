import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { init, use } from "echarts/core";
import { BarChart } from "echarts/charts";
import {
  GridComponent,
  MarkLineComponent,
  TooltipComponent,
} from "echarts/components";
import { SVGRenderer } from "echarts/renderers";

const source = readFileSync(
  new URL("../src/expenseChart.ts", import.meta.url),
  "utf8",
);
const { expenseChartOption } = await import(
  "data:text/javascript;base64," +
    Buffer.from(stripTypeScriptTypes(source)).toString("base64")
);
use([
  BarChart,
  GridComponent,
  MarkLineComponent,
  TooltipComponent,
  SVGRenderer,
]);

const palettes = [
  {
    ink: "#202e26",
    muted: "#58685f",
    border: "#e4e9e2",
    paper: "#ffffff",
    soft: "#e8f0eb",
    accent: "#31634e",
    danger: "#be5141",
    success: "#20683b",
  },
  {
    ink: "#e8eef6",
    muted: "#b1bfd0",
    border: "#414f60",
    paper: "#242d38",
    soft: "#303e50",
    accent: "#a8c8e6",
    danger: "#ffb3a9",
    success: "#a0e5b6",
  },
];
const cases = [
  {
    kind: "share",
    rows: [
      { name: "基础装修", value: 100, label: "100.0%\n¥1.8万", detail: [] },
      { name: "另一分类", value: 0, label: "0.0%\n¥0.00", detail: [] },
    ],
  },
  {
    kind: "deviation",
    rows: [
      {
        name: "基础装修",
        value: 500000,
        label: "+¥5,000.00",
        detail: [],
        color: "danger",
      },
      {
        name: "主材",
        value: -150000,
        label: "¥-1,500.00",
        detail: [],
        color: "success",
      },
      { name: "家具软装", value: null, label: "", detail: [], color: "muted" },
    ],
  },
  {
    kind: "monthly",
    rows: [
      { name: "2026-12", value: 1800000, label: "¥1.8万", detail: [] },
      {
        name: "2027-01",
        value: -50000,
        label: "¥-500.00",
        detail: [],
        color: "muted",
      },
    ],
  },
  {
    kind: "amount",
    rows: [{ name: "零元", value: 0, label: "¥0.00", detail: [] }],
  },
];

test("UI04 chart options keep null, zero, signed values, axis units and tooltip identity", () => {
  for (const { kind, rows } of cases) {
    const option = expenseChartOption(
      rows,
      kind,
      "sans-serif",
      (name) => palettes[0][name],
      (index) => rows[index]?.name || "",
    );
    assert.deepEqual(
      option.series[0].data.map((datum) => datum.value),
      rows.map((row) => row.value),
    );
    assert.equal(option.yAxis.name, kind === "share" ? "占比" : "金额（元）");
    assert.equal(option.tooltip.formatter([{ dataIndex: 0 }]), rows[0].name);
    if (kind === "deviation") {
      assert.equal(option.series[0].data[2].label.show, false);
      assert.equal(option.series[0].markLine.data[0].yAxis, 0);
      assert.match(option.xAxis.axisLabel.formatter("2"), /待补计划/);
    }
  }
});

test("UI04 real ECharts renders four modes at four widths in light and dark palettes", () => {
  for (const width of [375, 390, 430, 1350])
    for (const colors of palettes)
      for (const { kind, rows } of cases) {
        const chart = init(null, undefined, {
          renderer: "svg",
          ssr: true,
          width,
          height: width < 800 ? 290 : 330,
        });
        try {
          chart.setOption(
            expenseChartOption(
              rows,
              kind,
              "sans-serif",
              (name) => colors[name],
              () => "",
            ),
          );
          const svg = chart.renderToSVGString();
          assert.ok(svg.startsWith(`<svg width="${width}"`));
          assert.ok(!svg.includes("NaN"), `${kind} ${width}`);
          if (kind === "share") assert.ok(svg.includes("100.0%"));
          if (kind === "deviation") {
            assert.ok(svg.includes(colors.danger));
            assert.ok(svg.includes(colors.success));
            assert.ok(svg.includes("待补计划"));
          }
          if (kind === "monthly") assert.ok(svg.includes("2026-12"));
          if (kind === "amount") assert.ok(svg.includes("¥0.00"));
        } finally {
          chart.dispose();
        }
      }
});
