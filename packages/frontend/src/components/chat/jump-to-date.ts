import { startOfDay, subDays, subMonths, subWeeks } from "date-fns";

import type { ChatMessageDto } from "@/api/chat";
import { chatAuthorName } from "./author-name";

/** The day-divider menu's choices, in order (Slack's wording). */
export type JumpPreset = "today" | "yesterday" | "week" | "month" | "beginning";

export const JUMP_PRESETS: { preset: JumpPreset; label: string }[] = [
  { preset: "today", label: "Today" },
  { preset: "yesterday", label: "Yesterday" },
  { preset: "week", label: "Last week" },
  { preset: "month", label: "Last month" },
  { preset: "beginning", label: "The beginning" },
];

/**
 * The instant a jump asks the server for: local midnight of the chosen day
 * (`startOfDay`, so a DST day is right), or the epoch for "The beginning" —
 * the first message at or after it is the channel's first.
 */
export function presetInstant(preset: JumpPreset, now: Date = new Date()): Date {
  switch (preset) {
    case "today":
      return startOfDay(now);
    case "yesterday":
      return startOfDay(subDays(now, 1));
    case "week":
      return startOfDay(subWeeks(now, 1));
    case "month":
      return startOfDay(subMonths(now, 1));
    case "beginning":
      return new Date(0);
  }
}

/**
 * Local midnight of an `<input type="date">` value (`YYYY-MM-DD`), or null
 * for an empty or impossible one. Built from parts, never `new Date(value)`,
 * which reads a bare date as UTC midnight — the evening before, west of UTC.
 */
export function dateInputInstant(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const date = new Date(y, mo, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo || date.getDate() !== d) {
    return null;
  }
  return startOfDay(date);
}

/** Today as a date input's value, for its `max`. */
export function dateInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function shortDay(d: Date, now: Date): string {
  return d.toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

function longDay(d: Date, now: Date): string {
  return d.toLocaleDateString([], {
    weekday: "long",
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/**
 * What a jump to date says once it lands — in the polite region always, and
 * as a toast when it could not land where it was asked (`miss`).
 */
export function dateLandingNote(
  asked: Date,
  beginning: boolean,
  /** The anchor's `createdAt`; null when the server found nothing at or after. */
  landedAt: string | null,
  now: Date = new Date(),
): { text: string; miss: boolean } {
  if (landedAt === null) {
    return beginning
      ? { text: "No messages yet.", miss: true }
      : {
          text: `No messages since ${shortDay(asked, now)}. Showing the latest.`,
          miss: true,
        };
  }
  const landed = new Date(landedAt);
  if (beginning) {
    return {
      text: `Showing the beginning of the channel, ${longDay(landed, now)}.`,
      miss: false,
    };
  }
  if (landed.toDateString() !== asked.toDateString()) {
    return {
      text: `No messages on ${shortDay(asked, now)}. Showing ${shortDay(landed, now)}.`,
      miss: true,
    };
  }
  return { text: `Showing messages from ${longDay(asked, now)}.`, miss: false };
}

/** What a landed link says in the polite region. */
export function linkLandingNote(
  message: ChatMessageDto,
  detached: boolean,
  now: Date = new Date(),
): string {
  const at = new Date(message.createdAt);
  const who = chatAuthorName(message, "a deleted user");
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const where = `Showing a message from ${who}, ${longDay(at, now)} at ${time}.`;
  return detached
    ? `${where} Newer messages are not loaded; Jump to latest returns to the present.`
    : where;
}
