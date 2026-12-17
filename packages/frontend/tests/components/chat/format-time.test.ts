// @vitest-environment dom-free
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import {
  dayLabel,
  formatFullTime,
  formatShortTime,
  formatTime,
  lastReplyLabel,
} from "@/components/chat/format-time";
import { intlLocale } from "@/lib/i18n/format";

describe("lastReplyLabel", () => {
  const now = new Date(2026, 10, 25, 12, 0);
  const at = (d: number) => new Date(2026, 10, d, 16, 2).toISOString();

  it("gives today's and yesterday's replies their clock time", () => {
    expect(lastReplyLabel(at(25), now)).toBe(`today at ${formatTime(at(25))}`);
    expect(lastReplyLabel(at(24), now)).toBe(
      `yesterday at ${formatTime(at(24))}`,
    );
  });

  it("counts days within the week, then names the day", () => {
    expect(lastReplyLabel(at(22), now)).toBe("3 days ago");
    expect(lastReplyLabel(at(10), now)).toBe(`on ${dayLabel(at(10), now)}`);
  });
});

describe("formatFullTime", () => {
  it("carries the date as well as the time", () => {
    const full = formatFullTime(new Date(2026, 10, 25, 16, 2).toISOString());
    expect(full).toContain("2026");
    expect(full).toContain("25");
  });
});

describe("formatShortTime", () => {
  it("drops the AM/PM marker that wrapped the gutter onto two lines", () => {
    const iso = new Date(2026, 10, 21, 23, 22).toISOString();
    const short = formatShortTime(iso);
    expect(short).toMatch(/^\d{1,2}:22$/);
  });
});

describe("dayLabel", () => {
  const now = new Date(2026, 10, 25, 12, 0);
  const at = (y: number, m: number, d: number) =>
    new Date(y, m, d, 9, 0).toISOString();

  it("says Today and Yesterday", () => {
    expect(dayLabel(at(2026, 10, 25), now)).toBe("Today");
    expect(dayLabel(at(2026, 10, 24), now)).toBe("Yesterday");
  });

  it("is compact within this year and dated in full before it", () => {
    expect(dayLabel(at(2026, 10, 18), now)).toBe(
      new Date(2026, 10, 18).toLocaleDateString(intlLocale(), {
        weekday: "short",
        month: "short",
        day: "numeric",
      }),
    );
    const older = dayLabel(at(2025, 10, 18), now);
    expect(older).toContain("2025");
    expect(older).toBe(
      new Date(2025, 10, 18).toLocaleDateString(intlLocale(), {
        month: "long",
        day: "numeric",
        year: "numeric",
      }),
    );
  });
});

describe("in Korean", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));
  const now = new Date(2026, 10, 25, 12, 0);
  const at = (d: number) => new Date(2026, 10, d, 16, 2).toISOString();

  it("names the days and counts back in Korean", () => {
    setLocale("ko");
    expect(dayLabel(at(25), now)).toBe("오늘");
    expect(dayLabel(at(24), now)).toBe("어제");
    expect(lastReplyLabel(at(22), now)).toBe("3일 전");
    expect(lastReplyLabel(at(25), now)).toBe(`오늘 ${formatTime(at(25))}`);
  });
});
