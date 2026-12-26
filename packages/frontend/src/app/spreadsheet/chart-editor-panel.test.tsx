import { beforeAll, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, configure, fireEvent, render, screen, within } from "@testing-library/react";
import {
  applyChartPatch,
  chartPointKey,
  createWorksheet,
  writeWorksheetCell,
  type ChartPatch,
} from "@wafflebase/sheets";
import type { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import { ChartEditorPanel } from "./chart-editor-panel";
import { NO_X_AXIS_COLUMN } from "./chart-utils";
import { WHOLE_CHART, type ChartTarget } from "./charts/chart-target";

// Looking up the computed style of every ancestor makes a role query take
// 100 ms and more in a panel of this size.
configure({ defaultHidden: true });

// jsdom lacks the pointer-capture and scroll APIs Radix Select calls when it
// opens its listbox.
beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<
    string,
    unknown
  >;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});

/** Builds a one-tab document from `{ A1: "x", ... }`. */
function makeDoc(cells: Record<string, string>): SpreadsheetDocument {
  const ws = createWorksheet();
  for (const [sref, v] of Object.entries(cells)) {
    const match = /^([A-Z]+)(\d+)$/.exec(sref)!;
    const c = match[1].charCodeAt(0) - 64;
    writeWorksheetCell(ws, { r: Number(match[2]), c }, { v });
  }
  return {
    tabs: { "tab-1": { id: "tab-1", name: "Sheet1", type: "sheet" } },
    tabOrder: ["tab-1"],
    sheets: { "tab-1": ws },
  };
}

// A header row over text labels: the first column labels the categories.
const labelled = makeDoc({
  A1: "Region",
  B1: "Sales",
  C1: "Cost",
  A2: "East",
  B2: "10",
  C2: "4",
  A3: "West",
  B3: "12",
  C3: "5",
});

// Numbers only, no header: every column is a series, no X-axis column.
const numericOnly = makeDoc({
  B2: "1",
  C2: "2",
  B3: "3",
  C3: "4",
});

function makeChart(patch: Partial<SheetChart>): SheetChart {
  return {
    id: "chart-1",
    type: "bar",
    sourceTabId: "tab-1",
    sourceRange: "A1:C3",
    anchor: "E1",
    offsetX: 0,
    offsetY: 0,
    width: 400,
    height: 300,
    ...patch,
  };
}

type Setup = {
  target?: ChartTarget;
  selection?: string | null;
  currentTabId?: string;
};

/** The panel over a chart that takes what the panel writes. */
function renderChart(
  root: SpreadsheetDocument,
  chart: SheetChart,
  { target, selection = null, currentTabId = "tab-1" }: Setup = {},
) {
  const onUpdateChart = vi.fn();
  const onTargetChange = vi.fn();
  const onClose = vi.fn();
  let pick: (target: ChartTarget) => void = () => {};
  let write: (patch: ChartPatch) => void = () => {};
  function Host() {
    const [picked, setPicked] = useState<ChartTarget>(target ?? WHOLE_CHART);
    const [current, setCurrent] = useState(chart);
    pick = setPicked;
    write = (patch) =>
      setCurrent((now) => {
        const next = structuredClone(now);
        applyChartPatch(next, patch);
        return next;
      });
    return (
      <ChartEditorPanel
        root={root}
        chart={current}
        open
        focusRequest={0}
        onClose={onClose}
        onUpdateChart={(id, patch) => {
          onUpdateChart(id, patch);
          write(patch);
        }}
        getSelectionRange={() => selection}
        currentTabId={currentTabId}
        target={picked}
        onTargetChange={(next) => {
          onTargetChange(next);
          setPicked(next);
        }}
      />
    );
  }
  render(<Host />);
  return {
    onUpdateChart,
    onTargetChange,
    onClose,
    pick: (next: ChartTarget) => act(() => pick(next)),
    write: (patch: ChartPatch) => act(() => write(patch)),
  };
}

function renderPanel(root: SpreadsheetDocument, chart: SheetChart) {
  return {
    ...renderChart(root, chart),
    trigger: screen.getByRole("combobox", { name: "X-axis" }),
  };
}

const expanded = () =>
  screen
    .getAllByRole("button", { expanded: true })
    .map((button) => button.textContent);

const openCustomize = () =>
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Customize" }));

const openSection = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

function choose(select: string, option: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: select }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("option", { name: option }));
}

function options(select: string): string[] {
  fireEvent.keyDown(screen.getByRole("combobox", { name: select }), {
    key: "Enter",
  });
  const labels = optionLabels(screen.getByRole("listbox"));
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
  return labels;
}

/** Types into a field, without leaving it. */
function type(name: string, text: string): HTMLElement {
  const input = screen.getByRole("textbox", { name });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  return input;
}

/** Opens the X-axis picker and returns its option labels. */
function openXAxis(trigger: HTMLElement): HTMLElement {
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.getByRole("listbox");
}

function optionLabels(listbox: HTMLElement): string[] {
  return within(listbox)
    .getAllByRole("option")
    .map((option) => option.textContent ?? "");
}

describe("ChartEditorPanel X-axis picker", () => {
  it("labels options with the header text, after a None option", () => {
    const { trigger } = renderPanel(labelled, makeChart({}));
    expect(optionLabels(openXAxis(trigger))).toEqual([
      "None",
      "Region",
      "Sales",
      "Cost",
    ]);
  });

  it("labels headerless columns by letter", () => {
    const { trigger } = renderPanel(
      numericOnly,
      makeChart({ sourceRange: "B2:C3" }),
    );
    expect(optionLabels(openXAxis(trigger))).toEqual([
      "None",
      "Column B",
      "Column C",
    ]);
  });

  it("shows the detected label column when the X-axis is unset", () => {
    const { trigger } = renderPanel(labelled, makeChart({}));
    expect(trigger).toHaveTextContent("Region");
  });

  it("shows None when detection finds no label column", () => {
    const { trigger } = renderPanel(
      numericOnly,
      makeChart({ sourceRange: "B2:C3" }),
    );
    expect(trigger).toHaveTextContent("None");
  });

  it("writes the empty-string sentinel when None is chosen", () => {
    const { trigger, onUpdateChart } = renderPanel(labelled, makeChart({}));
    fireEvent.click(
      within(openXAxis(trigger)).getByRole("option", { name: "None" }),
    );
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      xAxisColumn: NO_X_AXIS_COLUMN,
      // The series already charted stay; A is not added back on its own.
      seriesColumns: ["B", "C"],
    });
  });

  it("writes the column letter when a column is chosen", () => {
    const { trigger, onUpdateChart } = renderPanel(labelled, makeChart({}));
    fireEvent.click(
      within(openXAxis(trigger)).getByRole("option", { name: "Sales" }),
    );
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      xAxisColumn: "B",
      seriesColumns: ["C"],
      // Cost was the second series and stays in the second color.
      seriesStyles: { C: { colorIndex: 1 } },
    });
  });
});

describe("ChartEditorPanel chart variants", () => {
  const panel = (over: Partial<SheetChart>, setup?: Setup) =>
    renderChart(labelled, makeChart(over), setup).onUpdateChart;
  const seriesB: Setup = { target: { part: "series", series: "B" } };
  const seriesC: Setup = { target: { part: "series", series: "C" } };

  it("offers each type its own options", () => {
    panel({ type: "pie" });
    expect(screen.getByRole("checkbox", { name: "Donut" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Stacking" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Horizontal bars" })).toBeNull();
  });

  it("lays bars down, which leaves no series to draw as a line", () => {
    const onUpdateChart = panel({ horizontal: true });
    fireEvent.click(screen.getByRole("checkbox", { name: "Horizontal bars" }));
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", { horizontal: false });
  });

  it("does not offer lines over bars that lie down", () => {
    panel({ horizontal: true }, seriesB);
    expect(screen.queryByRole("combobox", { name: "Show Sales as" })).toBeNull();
  });

  it("draws a series as a line", () => {
    const onUpdateChart = panel({ lineColumns: ["C"] }, seriesB);
    choose("Show Sales as", "Line");
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      lineColumns: ["C", "B"],
    });
  });

  it("offers the right axis to lines only", () => {
    const onUpdateChart = panel({ lineColumns: ["C"] }, seriesC);
    fireEvent.click(screen.getByRole("checkbox", { name: "Right axis for Cost" }));
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      rightAxisColumns: ["C"],
    });
    choose("Apply to", "Sales");
    expect(screen.queryByRole("checkbox", { name: /^Right axis for/ })).toBeNull();
  });

  it("keeps one series on the left axis", () => {
    panel({ type: "line", rightAxisColumns: ["C"] }, seriesB);
    expect(
      screen.getByRole("checkbox", { name: "Right axis for Sales" }),
    ).toBeDisabled();
    choose("Apply to", "Cost");
    const right = screen.getByRole("checkbox", { name: "Right axis for Cost" });
    expect(right).toBeEnabled();
    expect(right).toBeChecked();
  });
});

describe("ChartEditorPanel data source", () => {
  const twoTabs: SpreadsheetDocument = {
    tabs: {
      ...labelled.tabs,
      "tab-2": { id: "tab-2", name: "Numbers", type: "sheet" },
      "tab-3": { id: "tab-3", name: "Query", type: "datasource" },
    },
    tabOrder: ["tab-1", "tab-2", "tab-3"],
    sheets: { ...labelled.sheets, "tab-2": numericOnly.sheets["tab-1"] },
  };
  const RESET = {
    seriesStyles: null,
    headerRow: null,
    lineColumns: null,
    rightAxisColumns: null,
  };

  it("takes the tab of the selection along with its range", () => {
    const { onUpdateChart } = renderChart(
      twoTabs,
      makeChart({ sourceTabId: "tab-1" }),
      { currentTabId: "tab-2", selection: "B2:C3" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Use selected range" }));
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      sourceTabId: "tab-2",
      sourceRange: "B2:C3",
      xAxisColumn: NO_X_AXIS_COLUMN,
      seriesColumns: ["B", "C"],
      ...RESET,
    });
  });

  it("says that the source was deleted and offers the other sheets", () => {
    const { onUpdateChart } = renderChart(
      twoTabs,
      makeChart({ sourceTabId: "gone" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("was deleted");
    expect(options("Source sheet")).toEqual(["Sheet1", "Numbers"]);
    choose("Source sheet", "Sheet1");
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      sourceTabId: "tab-1",
      sourceRange: "A1:C3",
      xAxisColumn: "A",
      seriesColumns: ["B", "C"],
      ...RESET,
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps a range that is not valid in the field, with the reason", () => {
    const { onUpdateChart } = renderChart(labelled, makeChart({}));
    const input = type("Data range", "A1:");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.blur(input);
    expect(input).toHaveValue("A1:");
    expect(input).toHaveAccessibleDescription(/valid A1 range/);
    expect(onUpdateChart).not.toHaveBeenCalled();
  });

  it("does not reset the series when the same range is entered again", () => {
    const { onUpdateChart } = renderChart(labelled, makeChart({}));
    fireEvent.blur(type("Data range", "a1:c3"));
    expect(onUpdateChart).not.toHaveBeenCalled();
  });

  it("shows whether a header row was detected, and can go back to that", () => {
    const { onUpdateChart } = renderChart(labelled, makeChart({}));
    const header = screen.getByRole("checkbox", {
      name: "Use first row as headers",
    });
    expect(header).toBeChecked();
    fireEvent.click(header);
    expect(onUpdateChart).toHaveBeenLastCalledWith("chart-1", { headerRow: false });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Reset Use first row as headers to automatic",
      }),
    );
    expect(onUpdateChart).toHaveBeenLastCalledWith("chart-1", { headerRow: null });
  });
});

describe("ChartEditorPanel series", () => {
  const four = makeDoc({
    A1: "Month", B1: "Sales", C1: "Cost", D1: "Tax",
    A2: "Jan", B2: "10", C2: "4", D2: "1",
    A3: "Feb", B3: "12", C3: "5", D3: "2",
  });
  const chart = (over: Partial<SheetChart> = {}) =>
    makeChart({ sourceRange: "A1:D3", ...over });

  it("pins the colors of the series that stay", () => {
    const { onUpdateChart } = renderChart(four, chart());
    fireEvent.click(screen.getByRole("checkbox", { name: "Sales" }));
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      seriesColumns: ["C", "D"],
      seriesStyles: { C: { colorIndex: 1 }, D: { colorIndex: 2 } },
    });
  });

  it("puts a series that returns back in column order", () => {
    const { onUpdateChart } = renderChart(four, chart({ seriesColumns: ["B", "D"] }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Cost" }));
    expect(onUpdateChart.mock.lastCall?.[1].seriesColumns).toEqual(["B", "C", "D"]);
  });

  it("reorders with buttons and keeps that order when a series is added", () => {
    const { onUpdateChart } = renderChart(four, chart({ seriesColumns: ["B", "C"] }));
    fireEvent.click(screen.getByRole("button", { name: "Move Cost up" }));
    expect(onUpdateChart).toHaveBeenLastCalledWith("chart-1", {
      seriesColumns: ["C", "B"],
      seriesStyles: { B: { colorIndex: 0 }, C: { colorIndex: 1 } },
    });
    expect(screen.getByRole("status")).toHaveTextContent("Cost moved to 1 of 2");
    const up = screen.getByRole("button", { name: "Move Cost up" });
    expect(up).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("checkbox", { name: "Tax" }));
    expect(onUpdateChart.mock.lastCall?.[1].seriesColumns).toEqual(["C", "B", "D"]);
  });

  it("pins nothing with the series in rows, whose colors do not move", () => {
    const { onUpdateChart } = renderChart(four, chart({ seriesInRows: true }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Sales" }));
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      seriesColumns: ["C", "D"],
    });
  });
});

describe("ChartEditorPanel target", () => {
  it("shows the options of what is picked on the chart", () => {
    const { pick, onTargetChange } = renderChart(labelled, makeChart({}));
    expect(screen.getByRole("tab", { name: "Setup" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    pick({ part: "series", series: "C" });
    expect(expanded()).toEqual(["Series"]);
    expect(screen.getByRole("combobox", { name: "Apply to" })).toHaveTextContent(
      "Cost",
    );
    pick({ part: "axis", axis: "categoryAxis" });
    expect(expanded()).toEqual(["Axes"]);
    expect(screen.getByRole("combobox", { name: "Apply to" })).toHaveTextContent(
      "Horizontal axis",
    );
    expect(onTargetChange).not.toHaveBeenCalled();
  });

  it("stays on the tab when the chart as a whole is picked", () => {
    const { pick } = renderChart(labelled, makeChart({}));
    pick({ part: "chart" });
    expect(screen.getByRole("combobox", { name: "Chart type" })).toBeInTheDocument();
  });

  it("tells the chart which series and section were chosen here", () => {
    const { onTargetChange } = renderChart(labelled, makeChart({}));
    openCustomize();
    openSection("Series");
    expect(onTargetChange).toHaveBeenLastCalledWith({ part: "series", series: "B" });
    choose("Apply to", "Cost");
    expect(onTargetChange).toHaveBeenLastCalledWith({ part: "series", series: "C" });
    openSection("Legend");
    expect(onTargetChange).toHaveBeenLastCalledWith({ part: "legend" });
    openSection("Legend");
    expect(onTargetChange).toHaveBeenLastCalledWith({ part: "chart" });
  });

  it("names axes as they are seen when bars lie down", () => {
    const { onUpdateChart } = renderChart(
      labelled,
      makeChart({ horizontal: true }),
      { target: { part: "axis", axis: "valueAxis" } },
    );
    expect(screen.getByRole("combobox", { name: "Apply to" })).toHaveTextContent(
      "Horizontal axis",
    );
    // Labels along the bottom can be slanted; those are the values here.
    fireEvent.blur(type("Slant labels (°)", "-45"));
    expect(onUpdateChart).toHaveBeenLastCalledWith("chart-1", {
      valueAxis: { labelRotation: -45 },
    });
    choose("Apply to", "Vertical axis");
    expect(screen.queryByRole("textbox", { name: "Minimum" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Slant labels (°)" })).toBeNull();
  });

  it("offers the right axis only while something is measured on it", () => {
    renderChart(labelled, makeChart({ type: "line", rightAxisColumns: ["C"] }), {
      target: { part: "axis", axis: "valueAxis" },
    });
    expect(options("Apply to")).toEqual([
      "Horizontal axis",
      "Vertical axis",
      "Right axis",
    ]);
  });
});

describe("ChartEditorPanel values", () => {
  const axis: Setup = { target: { part: "axis", axis: "valueAxis" } };

  it("writes a number once, when the field is left", () => {
    const { onUpdateChart } = renderChart(labelled, makeChart({}), axis);
    const input = type("Minimum", "5");
    expect(input).toHaveAttribute("placeholder", "Auto");
    expect(onUpdateChart).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onUpdateChart.mock.calls).toEqual([["chart-1", { valueAxis: { min: 5 } }]]);
  });

  it("writes on Enter, and drops the text on Escape", () => {
    const { onUpdateChart } = renderChart(labelled, makeChart({ title: "Old" }), {
      target: { part: "title" },
    });
    const input = type("Chart title", "New");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("Old");
    fireEvent.blur(input);
    expect(onUpdateChart).not.toHaveBeenCalled();
    type("Chart title", "New");
    // Ends a syllable of an input method, not the edit.
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onUpdateChart).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", { title: "New" });
  });

  it("goes back to automatic when emptied or reset", () => {
    const { onUpdateChart } = renderChart(
      labelled,
      makeChart({ valueAxis: { min: 5, max: 9 } }),
      axis,
    );
    fireEvent.blur(type("Minimum", ""));
    expect(onUpdateChart).toHaveBeenLastCalledWith("chart-1", {
      valueAxis: { min: null },
    });
    expect(
      screen.queryByRole("button", { name: "Reset Minimum to automatic" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Reset Maximum to automatic" }),
    );
    expect(onUpdateChart).toHaveBeenLastCalledWith("chart-1", {
      valueAxis: { max: null },
    });
  });

  it("refuses a minimum above the maximum until the maximum follows", () => {
    const { onUpdateChart } = renderChart(
      labelled,
      makeChart({ valueAxis: { max: 10 } }),
      axis,
    );
    const min = type("Minimum", "20");
    fireEvent.blur(min);
    expect(min).toBeInvalid();
    expect(min).toHaveAccessibleDescription(/less than the maximum/);
    expect(onUpdateChart).not.toHaveBeenCalled();
    fireEvent.blur(type("Maximum", "30"));
    expect(onUpdateChart.mock.calls.map(([, patch]) => patch)).toEqual([
      { valueAxis: { max: 30 } },
      { valueAxis: { min: 20 } },
    ]);
    expect(min).toBeValid();
  });

  it("checks numbers against the rules of the option", () => {
    const { onUpdateChart } = renderChart(
      labelled,
      makeChart({ type: "line" }),
      { target: { part: "series", series: "B" } },
    );
    const input = type("Line width (px)", "50");
    fireEvent.blur(input);
    expect(input).toHaveAccessibleDescription("Enter a number from 0.5 to 20.");
    expect(onUpdateChart).not.toHaveBeenCalled();
  });

  it("does not take what others write while one types", () => {
    const { write, onUpdateChart } = renderChart(
      labelled,
      makeChart({ title: "Old" }),
      { target: { part: "title" } },
    );
    const input = type("Chart title", "Mine");
    write({ title: "Theirs" });
    expect(input).toHaveValue("Mine");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("Theirs");
    expect(onUpdateChart).not.toHaveBeenCalled();
  });

  it("writes what was typed when its section goes away", () => {
    const { pick, onUpdateChart } = renderChart(labelled, makeChart({}), {
      target: { part: "title" },
    });
    type("Subtitle", "In euros");
    pick({ part: "legend" });
    expect(onUpdateChart.mock.calls).toEqual([
      ["chart-1", { subtitle: "In euros" }],
    ]);
  });

  it("shows bounds of a 100% axis in percent", () => {
    const { onUpdateChart } = renderChart(
      labelled,
      makeChart({ stacking: "percent", valueAxis: { min: 0.07 } }),
      axis,
    );
    expect(screen.getByRole("textbox", { name: "Minimum (%)" })).toHaveValue("7");
    fireEvent.blur(type("Maximum (%)", "57"));
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      valueAxis: { max: 0.57 },
    });
  });

  it("resets an axis but keeps its title and says nothing of the others", () => {
    const { onUpdateChart } = renderChart(
      labelled,
      makeChart({
        showGridlines: false,
        valueAxis: { title: "Euros", min: 1, text: { size: 12 } },
        categoryAxis: { reversed: true },
      }),
      axis,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Reset (?!.*to automatic)/ }));
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      valueAxis: { min: null, text: null },
      showGridlines: null,
    });
    expect(screen.queryByRole("button", { name: "Reset Vertical axis" })).toBeNull();
  });

  it("resets a series but not the color it was pinned to", () => {
    const { onUpdateChart } = renderChart(
      labelled,
      makeChart({ seriesStyles: { B: { colorIndex: 3, color: "#112233" } } }),
      { target: { part: "series", series: "B" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset Sales" }));
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", {
      seriesStyles: { B: { color: null } },
    });
  });

  it("writes a color of the system dialog once, when it closes", () => {
    const { onUpdateChart } = renderChart(labelled, makeChart({}), {
      target: { part: "series", series: "B" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Color: Auto" }));
    const input = screen.getByLabelText("Custom color");
    fireEvent.input(input, { target: { value: "#112233" } });
    fireEvent.input(input, { target: { value: "#445566" } });
    expect(onUpdateChart).not.toHaveBeenCalled();
    act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(onUpdateChart.mock.calls).toEqual([
      ["chart-1", { seriesStyles: { B: { color: "#445566" } } }],
    ]);
  });
});

describe("ChartEditorPanel by chart type", () => {
  it("shows a pie its slices and no axes", () => {
    const { onUpdateChart, onTargetChange } = renderChart(
      labelled,
      makeChart({ type: "pie" }),
    );
    openCustomize();
    expect(screen.getByRole("textbox", { name: "First slice angle (°)" })).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Gap between bars (%)" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Hole size (%)" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Axes" })).toBeNull();
    openSection("Slices");
    expect(screen.queryByRole("combobox", { name: "Trendline" })).toBeNull();
    choose("Slice", "West");
    const west = chartPointKey("West");
    expect(onTargetChange).toHaveBeenLastCalledWith({
      part: "point", series: "B", point: west, label: "West",
    });
    fireEvent.blur(type("Pull out (%)", "20"));
    expect(onUpdateChart).toHaveBeenLastCalledWith("chart-1", {
      seriesStyles: { B: { points: { [west]: { explode: 20 } } } },
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove highlight of West" }));
    expect(onUpdateChart).toHaveBeenLastCalledWith("chart-1", {
      seriesStyles: { B: { points: { [west]: null } } },
    });
  });

  it("offers trend lines where values are not stacked", () => {
    const target: Setup = { target: { part: "series", series: "B" } };
    const { write } = renderChart(labelled, makeChart({}), target);
    expect(screen.getByRole("combobox", { name: "Trendline" })).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Marker" })).toBeNull();
    write({ stacking: "stacked" });
    expect(screen.queryByRole("combobox", { name: "Trendline" })).toBeNull();
    write({ type: "scatter" });
    expect(screen.getByRole("combobox", { name: "Marker" })).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Line width (px)" })).toBeNull();
  });

  it("keeps something for data labels to say", () => {
    const { onUpdateChart } = renderChart(
      labelled,
      makeChart({ showDataLabels: true }),
      { target: { part: "labels" } },
    );
    const value = screen.getByRole("checkbox", { name: "Value" });
    expect(value).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Category" }));
    expect(onUpdateChart).toHaveBeenLastCalledWith("chart-1", {
      dataLabels: { content: ["value", "category"] },
    });
    fireEvent.click(value);
    fireEvent.click(value);
    fireEvent.click(screen.getByRole("checkbox", { name: "Category" }));
    expect(onUpdateChart).toHaveBeenLastCalledWith("chart-1", {
      dataLabels: { content: null },
    });
  });
});

describe("the keyboard and the source range", () => {
  const styled = () =>
    makeChart({
      xAxisColumn: "A",
      seriesColumns: ["B", "C"],
      seriesStyles: { B: { color: "#123456" } },
    });
  const enterRange = (text: string) => {
    const input = screen.getByLabelText("Data range");
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter" });
  };

  it("keeps the styles when the range only gets other rows", () => {
    const { onUpdateChart } = renderChart(labelled, styled());
    enterRange("A1:C2");
    expect(onUpdateChart).toHaveBeenCalledWith("chart-1", { sourceRange: "A1:C2" });
  });

  it("drops them when the columns change", () => {
    const { onUpdateChart } = renderChart(labelled, styled());
    enterRange("A1:B3");
    expect(onUpdateChart.mock.calls[0][1]).toMatchObject({ seriesStyles: null });
  });

  it.each(["Sheet1!A1:C3", "A1:ZZZ3"])("refuses %s", (text) => {
    const { onUpdateChart } = renderChart(labelled, styled());
    enterRange(text);
    expect(onUpdateChart).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("closes on Escape from a control of the panel", () => {
    const { onClose } = renderChart(labelled, styled());
    fireEvent.keyDown(screen.getByRole("button", { name: "Use selected range" }), {
      key: "Escape",
    });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("number format and focus", () => {
  const axis = (valueAxis: SheetChart["valueAxis"]) =>
    renderChart(labelled, makeChart({ valueAxis }), {
      target: { part: "axis", axis: "valueAxis" },
    });

  it("offers a currency only for the currency format, stored ones included", () => {
    axis({ numberFormat: "currency", currency: "XTS" });
    expect(screen.getByRole("combobox", { name: "Currency" }).textContent).toContain("XTS");
  });

  it("offers none for others", () => {
    axis({ numberFormat: "percent" });
    expect(screen.queryByRole("combobox", { name: "Currency" })).toBeNull();
    expect(screen.getByLabelText("Decimal places")).toBeTruthy();
  });

  it("keeps the focus in the section when its reset button goes away", () => {
    axis({ max: 5 });
    const button = screen.getByRole("button", { name: /^Reset (?!.*to automatic)/ });
    button.focus();
    fireEvent.click(button);
    expect(document.activeElement?.closest("[data-chart-section]")).toBeTruthy();
  });
});

describe("where the panel covers the chart", () => {
  const rect = (top: number, height: number) =>
    ({ top, bottom: top + height, left: 0, right: 393, height, width: 393 }) as DOMRect;
  /** The panel over a sheet at y = 100, with the chart from 300 to 500. */
  async function openAt(panelTop: number) {
    const onPan = vi.fn();
    render(
      <div data-testid="sheet">
        <div data-chart-id="chart-1" />
        <ChartEditorPanel
          root={labelled}
          chart={makeChart({})}
          open
          focusRequest={0}
          onClose={vi.fn()}
          onPan={onPan}
          onUpdateChart={vi.fn()}
          getSelectionRange={() => null}
          currentTabId="tab-1"
          target={WHOLE_CHART}
          onTargetChange={vi.fn()}
        />
      </div>,
    );
    const place = (el: Element, box: DOMRect) => {
      el.getBoundingClientRect = () => box;
    };
    place(screen.getByTestId("sheet"), rect(100, 600));
    place(document.querySelector("[data-chart-id]")!, rect(300, 200));
    place(screen.getByRole("complementary"), rect(panelTop, 300));
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    return onPan;
  }

  // The sheet is `fixed`, so it has no `offsetParent` to measure against.
  it("brings the chart out from under a bottom sheet", async () => {
    expect((await openAt(400)).mock.calls).toEqual([[100]]);
  });

  it("leaves the grid alone beside a docked column", async () => {
    expect(await openAt(100)).not.toHaveBeenCalled();
  });
});
