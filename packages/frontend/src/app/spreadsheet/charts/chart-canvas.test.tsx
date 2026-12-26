import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChartEnv } from "@wafflebase/slides";
import { ChartCanvas } from "./chart-canvas";
import type { ChartScene } from "./chart-scene";

// jsdom has no canvas; the point of each value is all the tooltip needs.
vi.mock("@wafflebase/slides", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wafflebase/slides")>()),
  paintChart: (
    _ctx: unknown,
    _size: unknown,
    data: { categories: string[] },
    _format: unknown,
    env: ChartEnv,
  ) =>
    data.categories.forEach((_, point) =>
      env.onPoint?.({
        series: 0,
        point,
        x: 50 + point * 100,
        y: 50,
        plot: { x: 0, y: 0, w: 400, h: 200 },
      }),
    ),
}));

function sceneOf(rows: [string, number][]): ChartScene {
  return {
    type: "bar",
    legendPosition: "bottom",
    showGridlines: true,
    stacking: "none",
    horizontal: false,
    donut: false,
    showDataLabels: false,
    lines: [],
    rightAxis: [],
    dataset: {
      xKey: "category",
      rows: rows.map(([category, series_B]) => ({ category, series_B })),
      categories: rows.map(([category]) => category),
      series: [{ key: "series_B", label: "Sales", source: "B" }],
      config: { series_B: { label: "Sales", color: "#112233" } },
    } as ChartScene["dataset"],
    pie: { entries: [] },
    options: {},
  };
}

describe("ChartCanvas tooltip", () => {
  beforeEach(() => {
    const ctx = {
      setTransform: () => {},
      clearRect: () => {},
      fillRect: () => {},
      getImageData: () => ({ data: [0, 0, 0, 255] }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      ctx as never,
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows the value under the pointer, and survives its row going away", () => {
    const { container, rerender } = render(
      <ChartCanvas scene={sceneOf([["Jan", 1], ["Feb", 2]])} label="Sales" />,
    );
    const body = container.firstElementChild!;
    act(() => {
      fireEvent(
        body,
        new MouseEvent("pointermove", { bubbles: true, clientX: 150, clientY: 60 }),
      );
    });
    expect(container.textContent).toContain("Feb");

    // A collaborator deletes the row while the pointer rests on it.
    rerender(<ChartCanvas scene={sceneOf([["Jan", 1]])} label="Sales" />);
    expect(container.textContent).not.toContain("Feb");
  });

  it("shows nothing while a menu or the title is open over it", () => {
    const scene = sceneOf([["Jan", 1], ["Feb", 2]]);
    const { container, rerender } = render(<ChartCanvas scene={scene} label="Sales" />);
    const move = () =>
      act(() => {
        fireEvent(
          container.firstElementChild!,
          new MouseEvent("pointermove", { bubbles: true, clientX: 150, clientY: 60 }),
        );
      });
    move();
    expect(container.textContent).toContain("Feb");
    rerender(<ChartCanvas scene={scene} label="Sales" isQuiet />);
    expect(container.textContent).not.toContain("Feb");
    move();
    expect(container.textContent).not.toContain("Feb");
  });

  it("keeps what a tap shows until the finger drags or taps elsewhere", () => {
    const { container } = render(
      <ChartCanvas scene={sceneOf([["Jan", 1], ["Feb", 2]])} label="Sales" />,
    );
    const body = container.firstElementChild!;
    const touch = (target: Element, type: string, clientX: number) =>
      act(() => {
        const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 60 });
        Object.defineProperty(event, "pointerType", { value: "touch" });
        fireEvent(target, event);
      });
    const tap = () => {
      touch(body, "pointerdown", 150);
      touch(body, "pointerout", 150);
      expect(container.textContent).toContain("Feb");
    };
    tap();
    touch(body, "pointermove", 190);
    expect(container.textContent).not.toContain("Feb");
    tap();
    touch(document.body, "pointerdown", 0);
    expect(container.textContent).not.toContain("Feb");
  });
});
