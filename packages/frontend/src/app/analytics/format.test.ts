// @vitest-environment dom-free
import { describe, it, expect } from "vitest";
import { formatBytes, formatDwell, returningRate } from "./format";

describe("formatDwell", () => {
  it("shows bare seconds under a minute", () => {
    expect(formatDwell(0)).toBe("0s");
    expect(formatDwell(43)).toBe("43s");
  });

  it("zero-pads the seconds once minutes appear", () => {
    expect(formatDwell(123)).toBe("2m 03s");
    expect(formatDwell(600)).toBe("10m 00s");
  });

  it("clamps negative / non-finite input to 0s", () => {
    expect(formatDwell(-5)).toBe("0s");
    expect(formatDwell(NaN)).toBe("0s");
    expect(formatDwell(Infinity)).toBe("0s");
  });
});

describe("returningRate", () => {
  it("returns a rounded percentage of unique visitors", () => {
    expect(returningRate(2, 5)).toBe("40%");
    expect(returningRate(1, 3)).toBe("33%");
  });

  it("guards a zero denominator", () => {
    expect(returningRate(0, 0)).toBe("0%");
    expect(returningRate(3, 0)).toBe("0%");
  });
});

describe("formatBytes", () => {
  it("steps through units by 1024, up to terabytes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.5 GB");
    expect(formatBytes(3 * 1024 ** 4)).toBe("3.0 TB");
  });

  it("clamps negative / non-finite input to 0 B", () => {
    expect(formatBytes(-1)).toBe("0 B");
    expect(formatBytes(NaN)).toBe("0 B");
  });
});
