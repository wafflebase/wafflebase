import type { BotDto } from "@/api/bots";
import type { ChannelSummary } from "@/api/chat";
import { timeAgo } from "../webhooks/webhook-copy";
import { botsMessages } from "./messages";

export const BOTS_SECTION_ID = "bots";

/** The server's rule for a bot name (lowercase, starts alphanumeric, 2–32). */
export const BOT_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,31}$/;

/** A host counts as listening when it polled for work this recently. */
const LISTENING_WINDOW_MS = 60_000;

/** How often the Connect dialog re-reads the bot until a host shows up. */
export const CONNECT_POLL_MS = 5_000;

export type HostState = "none" | "listening" | "offline";

/**
 * The bot's host status as words: never polled, polled within the last
 * minute, or polled once and gone quiet since.
 */
export function hostStatus(
  lastSeenAt: string | null,
  now: number = Date.now(),
): { state: HostState; text: string } {
  const t = botsMessages().status;
  if (!lastSeenAt) return { state: "none", text: t.notConnected };
  if (now - new Date(lastSeenAt).getTime() < LISTENING_WINDOW_MS) {
    return { state: "listening", text: t.listening };
  }
  return {
    state: "offline",
    text: t.offlineSince(timeAgo(lastSeenAt, now)),
  };
}

/** The bot's own status: when one of its live hosts last polled. */
export function botStatus(
  bot: Pick<BotDto, "hosts">,
  now: number = Date.now(),
): { state: HostState; text: string } {
  // From the live hosts only: the bot-level `lastSeenAt` keeps the poll of
  // a host since disconnected, which can no longer answer.
  const t = botsMessages().status;
  if (bot.hosts.length === 0) return { state: "none", text: t.notConnected };
  const latest = bot.hosts.reduce<string | null>(
    (a, h) => (h.lastUsedAt && (!a || h.lastUsedAt > a) ? h.lastUsedAt : a),
    null,
  );
  if (!latest) return { state: "none", text: t.pairedNotListening };
  return hostStatus(latest, now);
}

/** Whether `userId` may hand the bot work (the server's `mayInvoke`). */
export function mayAsk(
  bot: Pick<BotDto, "invokers" | "owner">,
  userId: number | undefined,
): boolean {
  if (bot.invokers === "members") return true;
  return userId !== undefined && bot.owner?.id === userId;
}

/**
 * What a member about to write to a bot should know: a short label for the
 * `@` list, and — when the bot will not answer now — the sentence the
 * composer shows. Mirrors the server: a task is queued only for someone who
 * may ask, and a host picks it up only while one listens.
 */
export interface BotReach {
  label: string;
  tone: "success" | "muted";
  notice: string | null;
}

export function botReach(
  bot: BotDto,
  meId: number | undefined,
  now: number = Date.now(),
): BotReach {
  const name = bot.username;
  const { status: s, reach: r } = botsMessages();
  if (!mayAsk(bot, meId)) {
    return {
      label: s.ownerOnly,
      tone: "muted",
      notice: bot.owner
        ? r.onlyOwner(bot.owner.username, name)
        : r.noOwner(name),
    };
  }
  const status = botStatus(bot, now);
  if (status.state === "listening") {
    return { label: s.listening, tone: "success", notice: null };
  }
  if (status.state === "none") {
    return {
      label: s.notConnected,
      tone: "muted",
      notice: r.notConnected(name),
    };
  }
  return {
    label: s.offline,
    tone: "muted",
    notice: r.offline(name),
  };
}

/**
 * The sentence for each bot this draft reaches that will not answer it now:
 * not the reader's to ask, or no host listening. A bot that will answer, or
 * one whose state is not loaded yet, says nothing.
 */
export function unansweredBotNotices(
  members:
    | readonly { userId: string; kind?: "person" | "bot"; reach?: BotReach }[]
    | undefined,
  addressedBots: string[] | undefined,
  mentionedIds: string[],
): string[] {
  if (!members) return [];
  const reached = new Set([...(addressedBots ?? []), ...mentionedIds]);
  const notices: string[] = [];
  for (const m of members) {
    if (m.kind === "bot" && reached.has(m.userId) && m.reach?.notice) {
      notices.push(m.reach.notice);
    }
  }
  return notices;
}

/**
 * The bots a DM addresses with every message, mention or not: the server
 * queues a task for each (`ChatAgentTaskTrigger`), so the composer speaks
 * for them as it does for a mentioned bot.
 */
export function dmBotIds(channel: ChannelSummary | undefined): string[] {
  if (channel?.kind !== "dm") return [];
  return channel.members
    .filter((m) => m.kind === "bot")
    .map((m) => String(m.id));
}

/**
 * How often the Connect dialog re-reads the bots: every few seconds while
 * a code is out, until the host it paired listens; never without a code.
 * `knownHosts` are the bot's hosts from before the code was minted.
 */
export function connectPollMs(
  bot: Pick<BotDto, "hosts"> | undefined,
  hasCode: boolean,
  knownHosts: ReadonlySet<string> | null,
  now: number = Date.now(),
): number | false {
  if (!hasCode) return false;
  // Any host this dialog's codes paired that listens ends the wait.
  const listening = bot?.hosts.some(
    (h) =>
      !knownHosts?.has(h.apiKeyId) &&
      hostStatus(h.lastUsedAt, now).state === "listening",
  );
  return listening ? false : CONNECT_POLL_MS;
}
