import type {
  MemberRemovalImpact,
  WebhookDetail,
  WebhookDisabledReason,
  WebhookTestResult,
  WebhookUrlErrorCode,
} from "@/api/webhooks";
import { intlLocale } from "@/lib/i18n/format";
import { webhooksMessages } from "./messages";

/**
 * The words the webhook screens say about failures, kept apart from the
 * components so they can be tested as sentences.
 *
 * "Errors that teach" (docs/design/webhooks.md): the first failure most
 * self-hosters hit is an internal n8n address, and "Invalid URL" leaves them
 * nowhere. Each refusal names what was wrong and, where an operator can
 * change it, the setting that would.
 */
export function urlErrorMessage(
  code: WebhookUrlErrorCode | null,
  address?: string | null,
  fallback?: string | null,
): string {
  const t = webhooksMessages().urlError;
  switch (code) {
    case "private_address":
      return t.privateAddress(address || null);
    case "scheme_not_allowed":
      return t.schemeNotAllowed;
    case "invalid_url":
      return t.invalidUrl;
    case "dns_failed":
      return t.dnsFailed;
    case "redirect":
      return t.redirect;
    case "timeout":
      return t.timeout;
    case "too_large":
      return t.tooLarge;
    case "network":
      return t.network;
    default:
      return fallback || t.unreachable;
  }
}

/** One line for a test ping or a delivery attempt: what came back. */
export function testResultLine(result: WebhookTestResult): string {
  const t = webhooksMessages().testResult;
  const latency =
    result.durationMs === null ? null : formatDuration(result.durationMs);
  if (result.status !== null) {
    return result.ok
      ? t.answered(result.status, latency)
      : t.answeredNot2xx(result.status, latency);
  }
  return urlErrorMessage(result.errorCode, null, result.error);
}

export function formatDuration(ms: number): string {
  const t = webhooksMessages().duration;
  return ms < 1000 ? t.ms(Math.round(ms)) : t.seconds((ms / 1000).toFixed(1));
}

/** Status badge text for a row: "Active", or "Off" with the reason. */
export function statusLabel(
  status: "active" | "disabled",
  reason: WebhookDisabledReason | null,
): string {
  const t = webhooksMessages().status;
  if (status === "active") return t.active;
  switch (reason) {
    case "failing":
      return t.offFailing;
    case "gone":
      return t.offGone;
    case "creator_removed":
      return t.offCreatorLeft;
    case "creator_suspended":
      return t.offCreatorSuspended;
    default:
      return t.off;
  }
}

/**
 * The disabled banner: why, in words. Names the last response when there is
 * one, since that is what the owner goes to fix.
 */
export function disabledExplanation(
  webhook: Pick<
    WebhookDetail,
    "disabledReason" | "lastDeliveryStatus" | "createdBy"
  >,
): string {
  const t = webhooksMessages().disabled;
  switch (webhook.disabledReason) {
    case "failing":
      return t.failing(webhook.lastDeliveryStatus);
    case "gone":
      return t.gone;
    case "creator_removed":
      return t.creatorRemoved;
    case "creator_suspended":
      return t.creatorSuspended;
    case "manual":
      return t.manual;
    default:
      return t.other;
  }
}

/** "23 h", "40 min": how long until a rotation overlap ends. */
export function timeUntil(iso: string, now: number = Date.now()): string {
  const t = webhooksMessages().time;
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return t.aMoment;
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return t.minutes(minutes);
  return t.hours(Math.ceil(minutes / 60));
}

/** "3 min ago" for the list and log, or the date once it is old. */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const t = webhooksMessages().time;
  const ms = now - new Date(iso).getTime();
  if (ms < 60_000) return t.justNow;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return t.minutesAgo(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t.hoursAgo(hours);
  return new Date(iso).toLocaleDateString(intlLocale());
}

/** The sentences the dialog lists; empty when nothing else is affected. */
export function removalConsequences(
  impact: MemberRemovalImpact,
  isSelf: boolean,
): string[] {
  const t = webhooksMessages().removal;
  const lines: string[] = [];
  if (impact.privateChannelsDeleted > 0) {
    lines.push(t.privateChannels(impact.privateChannelsDeleted, isSelf));
  }
  if (impact.webhooksDisabled > 0) {
    lines.push(t.webhooks(impact.webhooksDisabled, isSelf));
  }
  const bots = impact.botsRemoved ?? 0;
  if (bots > 0) {
    lines.push(t.bots(bots, isSelf));
  }
  return lines;
}
