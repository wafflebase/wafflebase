import type { ComponentType } from "react";
import type { ChartType } from "@/types/worksheet";
import {
  IconChartBar,
  IconChartLine,
  IconChartArea,
  IconChartPie,
  IconChartDots,
} from "@tabler/icons-react";

export type ChartCategory = "cartesian" | "radial" | "scatter";

export type EditorCapabilities = {
  xAxis: boolean;
  series: boolean;
  multiSeries: boolean;
  /** It is drawn along axes, which have options of their own. */
  axes: boolean;
  legendPosition: boolean;
  /** Series can stand on each other. */
  stacking: boolean;
  /** Bars can lie down. */
  horizontal: boolean;
  /** A hole can be cut in the middle. */
  donut: boolean;
};

export type ChartRegistryEntry = {
  type: ChartType;
  icon: ComponentType<{ size: number }>;
  category: ChartCategory;
  editorCapabilities: EditorCapabilities;
};

const registry = new Map<ChartType, ChartRegistryEntry>();

const entries: ChartRegistryEntry[] = [
  {
    type: "bar",
    icon: IconChartBar,
    category: "cartesian",
    editorCapabilities: {
      xAxis: true,
      series: true,
      multiSeries: true,
      axes: true,
      legendPosition: true,
      stacking: true,
      horizontal: true,
      donut: false,
    },
  },
  {
    type: "line",
    icon: IconChartLine,
    category: "cartesian",
    editorCapabilities: {
      xAxis: true,
      series: true,
      multiSeries: true,
      axes: true,
      legendPosition: true,
      stacking: false,
      horizontal: false,
      donut: false,
    },
  },
  {
    type: "area",
    icon: IconChartArea,
    category: "cartesian",
    editorCapabilities: {
      xAxis: true,
      series: true,
      multiSeries: true,
      axes: true,
      legendPosition: true,
      stacking: true,
      horizontal: false,
      donut: false,
    },
  },
  {
    type: "pie",
    icon: IconChartPie,
    category: "radial",
    editorCapabilities: {
      xAxis: true,
      series: true,
      multiSeries: false,
      axes: false,
      legendPosition: true,
      stacking: false,
      horizontal: false,
      donut: true,
    },
  },
  {
    type: "scatter",
    icon: IconChartDots,
    category: "scatter",
    editorCapabilities: {
      xAxis: true,
      series: true,
      multiSeries: true,
      axes: true,
      legendPosition: true,
      stacking: false,
      horizontal: false,
      donut: false,
    },
  },
];

for (const entry of entries) {
  if (registry.has(entry.type)) {
    throw new Error(`Duplicate chart type in registry: ${entry.type}`);
  }
  registry.set(entry.type, entry);
}

export function getChartEntry(type: ChartType): ChartRegistryEntry {
  const entry = registry.get(type);
  if (!entry) {
    throw new Error(`Unknown chart type: ${type}`);
  }
  return entry;
}

export function getAllChartEntries(): ChartRegistryEntry[] {
  return [...registry.values()];
}
