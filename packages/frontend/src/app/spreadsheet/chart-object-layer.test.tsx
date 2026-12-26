import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyChartPatch, type Spreadsheet } from "@wafflebase/sheets";
import type { ChartEnv } from "@wafflebase/slides";
import type { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import { ChartObjectLayer } from "./chart-object-layer";
import { setCopiedChartStyle } from "./charts/chart-style";
import { WHOLE_CHART, type ChartTarget } from "./charts/chart-target";

// jsdom has no canvas: two bars and a legend, wherever the chart is.
vi.mock("@wafflebase/slides", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wafflebase/slides")>()),
  paintChart: (...args: unknown[]) => {
    const env = args[4] as ChartEnv;
    env.onRegion?.({ part: "legend", box: { x: 0, y: 180, w: 400, h: 20 } });
    for (const point of [0, 1]) {
      env.onRegion?.({
        part: "bar",
        box: { x: 100 * point + 20, y: 20, w: 60, h: 100 },
        series: 0,
        point,
      });
    }
  },
}));

const rect = { left: 0, top: 0, width: 800, height: 600 };
const spreadsheet = {
  getZoom: () => 1,
  getGridViewportRect: () => rect,
  getScrollableGridViewportRect: () => rect,
  getCellRectInScrollableViewport: () => ({ left: 0, top: 0, width: 100, height: 20 }),
  cellRefFromPoint: () => ({ r: 1, c: 1 }),
} as unknown as Spreadsheet;

const chart: SheetChart = {
  id: "c1", type: "bar", title: "Sales", sourceTabId: "t1", sourceRange: "A1:B3",
  xAxisColumn: "A", seriesColumns: ["B"],
  anchor: "A1", offsetX: 0, offsetY: 0, width: 400, height: 240,
};
const rootOf = (own: SheetChart) =>
  ({
    tabs: {},
    sheets: {
      t1: {
        cells: {
          "1|1": { v: "Month" }, "1|2": { v: "Sales" },
          "2|1": { v: "Jan" }, "2|2": { v: "1" },
          "3|1": { v: "Feb" }, "3|2": { v: "2" },
        },
        rowOrder: ["1", "2", "3"],
        colOrder: ["1", "2"],
        charts: { c1: own },
      },
    },
  }) as unknown as SpreadsheetDocument;

const spies = {
  edit: vi.fn(), remove: vi.fn(), duplicate: vi.fn(), update: vi.fn(),
};
let state: { selected: string | null; target: ChartTarget; chart: SheetChart };

function Layer({ initial, readOnly = false }: { initial: SheetChart; readOnly?: boolean }) {
  const [own, setOwn] = useState(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [target, setTarget] = useState<ChartTarget>(WHOLE_CHART);
  state = { selected, target, chart: own };
  return (
    <ChartObjectLayer
      spreadsheet={spreadsheet}
      root={rootOf(own)}
      tabId="t1"
      readOnly={readOnly}
      selectedChartId={selected}
      onSelectChart={setSelected}
      onRequestEditChart={(id) => {
        spies.edit(id);
        setSelected(id);
      }}
      onDeleteChart={spies.remove}
      onDuplicateChart={spies.duplicate}
      onUpdateChart={(id, patch) => {
        spies.update(id, patch);
        setOwn((now) => {
          const next = structuredClone(now);
          applyChartPatch(next, patch);
          return next;
        });
      }}
      target={target}
      onTargetChange={setTarget}
      renderVersion={0}
    />
  );
}

const canvas = () => document.querySelector("canvas")!;
function pointer(el: Element, type: string, x: number, y: number, pointerType = "mouse") {
  const event = new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX: x, clientY: y,
  });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  act(() => void fireEvent(el, event));
}
function click(el: Element, x: number, y: number, { detail = 1, pointerType = "mouse" } = {}) {
  pointer(el, "pointerdown", x, y, pointerType);
  pointer(el, "pointerup", x, y, pointerType);
  fireEvent.click(el, { clientX: x, clientY: y, detail });
}
function doubleClick(el: Element, x: number, y: number) {
  click(el, x, y);
  click(el, x, y, { detail: 2 });
  fireEvent.doubleClick(el, { clientX: x, clientY: y });
}
const key = (name: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.body, { key: name, ...init });

beforeEach(() => {
  setCopiedChartStyle(null);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    setTransform: () => {},
    clearRect: () => {},
    fillRect: () => {},
    getImageData: () => ({ data: [0, 0, 0, 255] }),
  } as never);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.values(spies).forEach((spy) => spy.mockReset());
});

const seriesB = { part: "series", series: "B" };

describe("selecting parts of a chart", () => {
  it("selects the chart, then a series, then a point", () => {
    render(<Layer initial={chart} />);
    click(canvas(), 150, 60);
    expect(state).toMatchObject({ selected: "c1", target: WHOLE_CHART });
    click(canvas(), 150, 60);
    expect(state.target).toEqual(seriesB);
    expect(document.querySelectorAll("[data-chart-outline] > rect")).toHaveLength(2);
    click(canvas(), 150, 60);
    expect(state.target).toMatchObject({ part: "point", label: "Feb" });
    expect(document.querySelectorAll("[data-chart-outline] > rect")).toHaveLength(1);
    click(canvas(), 300, 60);
    expect(state.target).toEqual(WHOLE_CHART);
    // Clicks write nothing to the document.
    expect(spies.update).not.toHaveBeenCalled();
  });

  it("moves the chart on a drag and picks nothing", () => {
    render(<Layer initial={chart} />);
    click(canvas(), 150, 60);
    pointer(canvas(), "pointerdown", 150, 60);
    pointer(canvas(), "pointermove", 180, 80);
    pointer(canvas(), "pointerup", 180, 80);
    fireEvent.click(canvas(), { clientX: 180, clientY: 80, detail: 1 });
    expect(state.target).toEqual(WHOLE_CHART);
    expect(state.chart).toMatchObject({ offsetX: 30, offsetY: 20 });
  });

  it("picks by tap, and opens the editor on a double-tap", () => {
    render(<Layer initial={chart} />);
    const now = vi.spyOn(performance, "now");
    const tap = (at: number) => {
      now.mockReturnValue(at);
      click(canvas(), 150, 60, { pointerType: "touch" });
    };
    tap(0);
    expect(state).toMatchObject({ selected: "c1", target: WHOLE_CHART });
    tap(1000);
    expect(state.target).toEqual(seriesB);
    expect(spies.edit).not.toHaveBeenCalled();
    tap(1100);
    expect(spies.edit).toHaveBeenCalledWith("c1");
    expect(state.target).toEqual(seriesB);
  });

  it("picks no part of a chart that is read-only", () => {
    render(<Layer initial={chart} readOnly />);
    click(canvas(), 150, 60);
    doubleClick(canvas(), 150, 60);
    expect(state).toMatchObject({ selected: "c1", target: WHOLE_CHART });
    expect(spies.edit).not.toHaveBeenCalled();
  });

  it("opens the editor on the part under a double-click", () => {
    render(<Layer initial={chart} />);
    doubleClick(canvas(), 150, 60);
    expect(spies.edit).toHaveBeenCalledWith("c1");
    expect(state.target).toEqual(seriesB);
  });
});

describe("keys with a part selected", () => {
  const select = (clicks: number, own = chart) => {
    render(<Layer initial={own} />);
    for (let i = 0; i < clicks; i++) click(canvas(), 150, 60);
  };

  it("steps out with Escape", () => {
    select(3);
    key("Escape");
    expect(state.target).toEqual(seriesB);
    key("Escape");
    expect(state).toMatchObject({ selected: "c1", target: WHOLE_CHART });
    key("Escape");
    expect(state.selected).toBeNull();
  });

  it("deletes the part and never the chart", () => {
    select(1);
    click(canvas(), 300, 190);
    expect(state.target).toEqual({ part: "legend" });
    key("Delete");
    expect(state.chart.legendPosition).toBe("none");
    key("Delete");
    expect(state).toMatchObject({ selected: "c1", target: { part: "legend" } });
    // The only series stays, as does a point.
    click(canvas(), 150, 60);
    key("Backspace");
    click(canvas(), 150, 60);
    key("Backspace");
    expect(spies.remove).not.toHaveBeenCalled();
    expect(spies.update).toHaveBeenCalledTimes(1);
  });

  it("deletes the whole chart, but not with a key still held", () => {
    select(1);
    key("Delete", { repeat: true });
    expect(spies.remove).not.toHaveBeenCalled();
    key("Delete");
    expect(spies.remove).toHaveBeenCalledWith("c1");
  });

  it("duplicates the chart in place of filling down", () => {
    select(1);
    const passed = vi.fn();
    document.body.addEventListener("keydown", passed);
    key("d", { code: "KeyD", ctrlKey: true });
    document.body.removeEventListener("keydown", passed);
    expect(spies.duplicate).toHaveBeenCalledWith("c1");
    expect(passed).not.toHaveBeenCalled();
  });
});

describe("the title", () => {
  const edit = () => {
    render(<Layer initial={chart} />);
    doubleClick(screen.getByText("Sales"), 10, 5);
    return screen.getByRole("textbox") as HTMLInputElement;
  };

  it("is edited in place", () => {
    const input = edit();
    expect(input.value).toBe("Sales");
    expect(spies.edit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "Profit" } });
    // Enter that ends a Hangul composition is not a commit.
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(spies.update).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(state.chart.title).toBe("Profit");
    expect(spies.update).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("commits on blur and reverts on Escape", () => {
    const input = edit();
    fireEvent.change(input, { target: { value: "No" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(state).toMatchObject({ selected: "c1", chart: { title: "Sales" } });
    doubleClick(screen.getByText("Sales"), 10, 5);
    const again = screen.getByRole("textbox");
    fireEvent.change(again, { target: { value: "  " } });
    fireEvent.blur(again);
    expect(state.chart.title).toBeUndefined();
  });

  it("keeps Delete in the field to the field", () => {
    const input = edit();
    fireEvent.keyDown(input, { key: "Backspace" });
    expect(spies.remove).not.toHaveBeenCalled();
    expect(spies.update).not.toHaveBeenCalled();
  });

  it("takes the text options", () => {
    render(
      <Layer
        initial={{
          ...chart,
          subtitle: "2026",
          altText: "Sales rose",
          background: "#000000",
          titleText: { size: 18, bold: true },
        }}
      />,
    );
    expect(screen.getByText("Sales").style).toMatchObject({
      fontSize: "24px", fontWeight: "700", color: "rgb(255, 255, 255)",
    });
    expect(screen.getByText("2026")).toBeTruthy();
    expect(canvas().getAttribute("aria-label")).toBe("Sales rose");
  });
});

describe("the menu", () => {
  const open = () =>
    fireEvent.keyDown(screen.getByRole("button", { name: "Open chart menu" }), {
      key: "Enter",
    });
  const item = (name: string) => screen.getByRole("menuitem", { name });

  it("duplicates the chart", () => {
    render(<Layer initial={chart} />);
    open();
    fireEvent.click(item("Duplicate chart"));
    expect(spies.duplicate).toHaveBeenCalledWith("c1");
  });

  it("pastes a style once one is copied", () => {
    const { unmount } = render(
      <Layer initial={{ ...chart, seriesStyles: { B: { color: "#112233" } } }} />,
    );
    open();
    expect(item("Paste style").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(item("Copy style"));
    unmount();
    render(<Layer initial={{ ...chart, background: "#ffffff" }} />);
    open();
    fireEvent.click(item("Paste style"));
    expect(state.chart.background).toBeUndefined();
    expect(state.chart.seriesStyles).toEqual({ B: { color: "#112233" } });
    expect(state.target).toEqual(WHOLE_CHART);
  });
});
