// @vitest-environment dom-free
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import type { ChatMessageDto } from "@/api/chat";
import {
  dateInputInstant,
  dateInputValue,
  dateLandingNote,
  linkLandingNote,
  presetInstant,
} from "@/components/chat/jump-to-date";
import { intlLocale } from "@/lib/i18n/format";

// A fixed zone with DST, so "local midnight" is checked where it is hard:
// New York springs forward at 02:00 on Sun, Mar 8, 2026.
const savedTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  process.env.TZ = savedTz;
});

describe("presetInstant", () => {
  // Mon, Mar 9, 2026, 15:30 local (EDT, UTC-4).
  const now = new Date(2026, 2, 9, 15, 30);

  it("Today is local midnight", () => {
    expect(presetInstant("today", now).toISOString()).toBe(
      "2026-03-09T04:00:00.000Z",
    );
  });

  it("Yesterday crosses the DST change to the right midnight", () => {
    // Mar 8 began in EST (UTC-5): midnight is 05:00Z, not 04:00Z.
    expect(presetInstant("yesterday", now).toISOString()).toBe(
      "2026-03-08T05:00:00.000Z",
    );
  });

  it("Last week and Last month are those days' midnights", () => {
    expect(presetInstant("week", now).toISOString()).toBe(
      "2026-03-02T05:00:00.000Z",
    );
    expect(presetInstant("month", now).toISOString()).toBe(
      "2026-02-09T05:00:00.000Z",
    );
  });

  it("The beginning is the epoch", () => {
    expect(presetInstant("beginning", now).toISOString()).toBe(
      "1970-01-01T00:00:00.000Z",
    );
  });
});

describe("dateInputInstant", () => {
  it("reads a date input as local midnight, not UTC", () => {
    expect(dateInputInstant("2026-03-08")?.toISOString()).toBe(
      "2026-03-08T05:00:00.000Z",
    );
  });

  it("refuses empty and impossible values", () => {
    expect(dateInputInstant("")).toBeNull();
    expect(dateInputInstant("2026-02-30")).toBeNull();
    expect(dateInputInstant("yesterday")).toBeNull();
  });

  it("round-trips with dateInputValue", () => {
    expect(dateInputValue(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

// Labels follow the reader's locale, so expectations use the same formatter.
const short = (d: Date) =>
  d.toLocaleDateString(intlLocale(), {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
const long = (d: Date) =>
  d.toLocaleDateString(intlLocale(), {
    weekday: "long",
    month: "short",
    day: "numeric",
  });

describe("dateLandingNote", () => {
  // Built inside each test: the zone is set in `beforeAll`.
  const now = () => new Date(2026, 9, 20, 12, 0);
  const sep30 = () => new Date(2026, 8, 30);

  it("says where it landed on the day asked", () => {
    const at = new Date(2026, 8, 30, 10);
    const note = dateLandingNote(sep30(), false, at.toISOString(), now());
    expect(note).toEqual({
      text: `Showing messages from ${long(sep30())}.`,
      miss: false,
    });
  });

  it("says so when the day had no messages", () => {
    const oct2 = new Date(2026, 9, 2, 10);
    const note = dateLandingNote(sep30(), false, oct2.toISOString(), now());
    expect(note).toEqual({
      text: `No messages on ${short(sep30())}. Showing ${short(oct2)}.`,
      miss: true,
    });
  });

  it("says so past the last message", () => {
    expect(dateLandingNote(sep30(), false, null, now())).toEqual({
      text: `No messages since ${short(sep30())}. Showing the latest.`,
      miss: true,
    });
  });

  it("the beginning never reads as a missed 1970", () => {
    const first = new Date(2026, 0, 2);
    const note = dateLandingNote(new Date(0), true, first.toISOString(), now());
    expect(note.miss).toBe(false);
    expect(note.text).toContain("beginning");
    expect(note.text).not.toContain("1970");
  });
});

describe("linkLandingNote", () => {
  it("names who and when, and how to get back while detached", () => {
    const at = new Date(2026, 9, 1, 10, 2);
    const m = {
      id: "m1",
      author: { id: 2, username: "Minji", photo: null },
      createdAt: at.toISOString(),
    } as ChatMessageDto;
    const now = new Date(2026, 9, 20);
    const plain = linkLandingNote(m, false, now);
    expect(plain.startsWith(`Showing a message from Minji, ${long(at)} at `)).toBe(
      true,
    );
    expect(plain).not.toContain("Jump to latest");
    expect(linkLandingNote(m, true, now)).toMatch(
      /Jump to latest returns to the present\.$/,
    );
  });
  it("names Wafflebase, not a deleted user, for the welcome", () => {
    const m = {
      id: "m1",
      author: null,
      systemKind: "welcome",
      createdAt: new Date(2026, 9, 1, 10, 2).toISOString(),
    } as ChatMessageDto;
    expect(linkLandingNote(m, false)).toMatch(
      /^Showing a message from Wafflebase, /,
    );
    expect(linkLandingNote({ ...m, systemKind: null }, false)).toMatch(
      /^Showing a message from a deleted user, /,
    );
  });
});

describe("landing notes in Korean", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it("says where a jump landed in Korean", () => {
    setLocale("ko");
    const now = new Date(2026, 9, 20, 12, 0);
    expect(dateLandingNote(new Date(0), true, null, now).text).toBe(
      "아직 메시지가 없습니다.",
    );
    const sep30 = new Date(2026, 8, 30);
    const note = dateLandingNote(sep30, false, null, now);
    expect(note.text).toBe(
      `${short(sep30)} 이후 메시지가 없습니다. 최신 메시지를 표시합니다.`,
    );
  });
});
