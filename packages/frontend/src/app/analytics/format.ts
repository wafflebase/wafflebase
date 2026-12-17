/** Shared formatting helpers for the analytics dashboards. */

import { intlLocale } from "@/lib/i18n/format";
import { analyticsMessages } from "./messages";

let countFormat: { tag: string; format: Intl.NumberFormat } | null = null;

/** A count with the viewer's locale's group separators: `12,345`. */
export function formatCount(n: number): string {
  const tag = intlLocale();
  if (countFormat?.tag !== tag) {
    countFormat = { tag, format: new Intl.NumberFormat(tag) };
  }
  return countFormat.format.format(n);
}

/**
 * Format a dwell duration (seconds) as `2m 03s`, or `43s` under a minute.
 * Negative/NaN inputs clamp to `0s`.
 */
export function formatDwell(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  const t = analyticsMessages().duration;
  if (mins === 0) return t.seconds(secs);
  return t.minutes(mins, String(secs).padStart(2, "0"));
}

/**
 * Returning visitors as a percentage of unique visitors, e.g. `40%`. Guards
 * against a zero denominator (no unique visitors yet).
 */
export function returningRate(returning: number, unique: number): string {
  if (!unique || unique <= 0) return "0%";
  return `${Math.round((returning / unique) * 100)}%`;
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/**
 * A workspace's storage total, e.g. `1.5 GB`. The documents list has
 * `formatFileSize` (`app/documents/file-meta.ts`) for one file; importing it
 * here splits the chunk it shares with the file API in two, and a
 * workspace total can pass a terabyte, which that table stops short of.
 */
export function formatBytes(bytes: number): string {
  let value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${BYTE_UNITS[unit]}`;
}
