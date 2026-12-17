import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { libMessages } from "@/lib/messages"

/**
 * Combines class names with Tailwind-aware conflict resolution.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Returns a human-readable relative time string for a timestamp.
 * Recent times are expressed as relative (e.g. "just now", "3m ago"),
 * older times fall back to an absolute date (YYYY-MM-DD).
 */
export function formatRelativeTime(
  timestamp: number,
  now: number = Date.now(),
): string {
  const diffMs = now - timestamp;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  const t = libMessages();
  if (diffSec < 60) return t.justNow;
  if (diffMin < 60) return t.minutesAgo(diffMin);
  if (diffHour < 24) return t.hoursAgo(diffHour);
  if (diffDay === 1) return t.yesterday;
  if (diffDay < 7) return t.daysAgo(diffDay);
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
