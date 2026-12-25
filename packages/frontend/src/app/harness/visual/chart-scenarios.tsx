import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { ChartDataset, PieDataset } from "@/app/spreadsheet/chart-utils";
import { ChartCanvas } from "@/app/spreadsheet/charts/chart-canvas";
import type { ChartScene } from "@/app/spreadsheet/charts/chart-scene";

// ---- Sample Data ----

const CARTESIAN_DATASET: ChartDataset = {
  xKey: "category",
  rows: [
    { category: "Jan", series_A: 120, series_B: 90, series_C: 60 },
    { category: "Feb", series_A: 150, series_B: 110, series_C: 80 },
    { category: "Mar", series_A: 180, series_B: 130, series_C: 95 },
    { category: "Apr", series_A: 140, series_B: 160, series_C: 110 },
    { category: "May", series_A: 200, series_B: 140, series_C: 130 },
    { category: "Jun", series_A: 170, series_B: 180, series_C: 105 },
  ],
  series: [
    { key: "series_A", label: "Revenue" },
    { key: "series_B", label: "Expenses" },
    { key: "series_C", label: "Profit" },
  ],
  config: {
    series_A: { label: "Revenue", color: "var(--color-primary)" },
    series_B: {
      label: "Expenses",
      color:
        "color-mix(in oklch, var(--color-primary) 78%, var(--color-background))",
    },
    series_C: {
      label: "Profit",
      color:
        "color-mix(in oklch, var(--color-primary) 68%, var(--color-foreground))",
    },
  },
};

const PIE_DATASET: PieDataset = {
  entries: [
    { name: "Electronics", value: 350, color: "#2563eb" },
    { name: "Clothing", value: 200, color: "#60a5fa" },
    { name: "Food", value: 180, color: "#3b82f6" },
    { name: "Books", value: 120, color: "#93c5fd" },
    { name: "Other", value: 80, color: "#bfdbfe" },
  ],
};

const SCATTER_DATASET: ChartDataset = {
  xKey: "category",
  rows: [
    { category: 10, series_A: 25, series_B: 15 },
    { category: 20, series_A: 40, series_B: 30 },
    { category: 30, series_A: 35, series_B: 45 },
    { category: 40, series_A: 55, series_B: 38 },
    { category: 50, series_A: 48, series_B: 52 },
    { category: 60, series_A: 70, series_B: 60 },
    { category: 70, series_A: 62, series_B: 72 },
    { category: 80, series_A: 85, series_B: 68 },
  ],
  series: [
    { key: "series_A", label: "Group A" },
    { key: "series_B", label: "Group B" },
  ],
  config: {
    series_A: { label: "Group A", color: "#2563eb" },
    series_B: { label: "Group B", color: "#60a5fa" },
  },
};

// ---- Scenario definitions ----

type ChartScenario = {
  id: string;
  title: string;
  description: string;
  scene: ChartScene;
};

const BASE_SCENE: ChartScene = {
  type: "bar",
  legendPosition: "bottom",
  showGridlines: true,
  stacking: "none",
  horizontal: false,
  donut: false,
  showDataLabels: false,
  lines: [],
  rightAxis: [],
  dataset: CARTESIAN_DATASET,
  pie: { entries: [] },
};

const CHART_SCENARIOS: ChartScenario[] = [
  {
    id: "chart-bar",
    title: "Bar Chart",
    description: "Three series side by side, with a legend and gridlines.",
    scene: BASE_SCENE,
  },
  {
    id: "chart-line",
    title: "Line Chart",
    description: "Three series as straight lines.",
    scene: {
      ...BASE_SCENE,
      type: "line",
      lines: ["series_A", "series_B", "series_C"],
    },
  },
  {
    id: "chart-area",
    title: "Area Chart",
    description: "Regions filled at 20% opacity under an outlined edge.",
    scene: { ...BASE_SCENE, type: "area" },
  },
  {
    id: "chart-pie",
    title: "Pie Chart",
    description: "Five slices with the legend at the right.",
    scene: {
      ...BASE_SCENE,
      type: "pie",
      legendPosition: "right",
      pie: PIE_DATASET,
    },
  },
  {
    id: "chart-scatter",
    title: "Scatter Chart",
    description: "Two series on two numeric axes.",
    scene: { ...BASE_SCENE, type: "scatter", dataset: SCATTER_DATASET },
  },
  {
    id: "chart-bar-stacked",
    title: "Stacked Bar Chart",
    description: "Series on top of each other, with labels that read on them.",
    scene: { ...BASE_SCENE, stacking: "stacked", showDataLabels: true },
  },
  {
    id: "chart-bar-horizontal",
    title: "Horizontal Bar Chart",
    description: "100% stacked bars that lie down, read from the top.",
    scene: { ...BASE_SCENE, horizontal: true, stacking: "percent" },
  },
  {
    id: "chart-combo",
    title: "Combo Chart",
    description: "Bars with a line on the right axis.",
    scene: { ...BASE_SCENE, lines: ["series_C"], rightAxis: ["series_C"] },
  },
  {
    id: "chart-donut",
    title: "Donut Chart",
    description: "Slices around a hole, labelled with their shares.",
    scene: {
      ...BASE_SCENE,
      type: "pie",
      donut: true,
      showDataLabels: true,
      legendPosition: "right",
      pie: PIE_DATASET,
    },
  },
];

// ---- Components ----

function ChartScenarioCard({ scenario }: { scenario: ChartScenario }) {
  return (
    <Card
      data-visual-scenario-id={scenario.id}
      data-visual-scenario-ready="true"
      data-visual-scenario-state="ready"
      className="border-border/80"
    >
      <CardHeader className="space-y-1">
        <CardTitle className="text-base">{scenario.title}</CardTitle>
        <CardDescription>{scenario.description}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="h-[280px] w-full rounded-md border bg-background p-2">
          <ChartCanvas scene={scenario.scene} label={scenario.title} />
        </div>
      </CardContent>
    </Card>
  );
}

export function ChartVisualScenarios() {
  return (
    <section
      className="space-y-4"
      data-testid="visual-harness-chart-section"
      data-visual-chart-ready="true"
    >
      <header className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight">
          Chart Visual Scenarios
        </h2>
        <p className="text-sm text-muted-foreground">
          Validates rendering of each chart type with sample data against
          browser baselines.
        </p>
      </header>
      <div className="grid gap-4 xl:grid-cols-2">
        {CHART_SCENARIOS.map((scenario) => (
          <ChartScenarioCard key={scenario.id} scenario={scenario} />
        ))}
      </div>
    </section>
  );
}
