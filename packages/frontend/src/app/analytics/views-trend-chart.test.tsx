import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SourceTrendChart, ViewsTrendChart } from "./views-trend-chart";
import { DateRangePicker } from "./date-range";
import { densifyDailyWith } from "./series";

// Spy on the densifier (the chart itself is 0-sized in jsdom) so the zero
// row SourceTrendChart builds for a skipped day can be checked.
vi.mock("./series", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./series")>();
  return { ...actual, densifyDailyWith: vi.fn(actual.densifyDailyWith) };
});

describe("ViewsTrendChart", () => {
  it("shows an empty state when there is no series", () => {
    render(<ViewsTrendChart data={[]} />);
    expect(screen.getByText(/no views in this range/i)).toBeTruthy();
  });

  it("mounts the chart without throwing when given a series", () => {
    // recharts renders inside a ResponsiveContainer (0-sized in jsdom); the
    // point of this smoke is that ChartContainer + AreaChart mount cleanly.
    const { container } = render(
      <ViewsTrendChart
        data={[
          { date: "2026-07-01", value: 3 },
          { date: "2026-07-02", value: 5 },
        ]}
      />,
    );
    expect(container.querySelector("[data-chart]")).toBeTruthy();
  });
});

describe("SourceTrendChart", () => {
  it("shows an empty state when there is no series", () => {
    const { container } = render(<SourceTrendChart data={[]} />);
    expect(screen.getByText(/no views in this range/i)).toBeTruthy();
    expect(container.querySelector("[data-chart]")).toBeNull();
  });

  it("mounts the chart when given a series", () => {
    const { container } = render(
      <SourceTrendChart
        data={[
          { date: "2026-12-01", members: 2, shareLinks: 1 },
          { date: "2026-12-03", members: 4, shareLinks: 2 },
        ]}
      />,
    );
    expect(container.querySelector("[data-chart]")).toBeTruthy();
    expect(screen.queryByText(/no views in this range/i)).toBeNull();
    // The skipped day is filled with a zero for both sources.
    expect(vi.mocked(densifyDailyWith).mock.results.at(-1)?.value).toEqual([
      { date: "2026-12-01", members: 2, shareLinks: 1 },
      { date: "2026-12-02", members: 0, shareLinks: 0 },
      { date: "2026-12-03", members: 4, shareLinks: 2 },
    ]);
  });
});

describe("DateRangePicker", () => {
  it("mounts a combobox trigger", () => {
    render(<DateRangePicker value="30" onChange={() => {}} />);
    expect(screen.getByRole("combobox")).toBeTruthy();
  });
});
