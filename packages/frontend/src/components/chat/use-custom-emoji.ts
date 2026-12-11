import { useMemo } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { customEmojiId } from "@wafflebase/core/emoji";
import type { StreamEmojiEvent } from "@/api/chat";
import { fetchCustomEmoji, type CustomEmojiDto } from "@/api/chat-emoji";
import { chatKeys } from "./chat-cache";

/*
 * A workspace's custom emoji (docs/design/chat-custom-emoji.md). Fetched
 * once and kept until the stream's `emoji` event invalidates it.
 */

export interface CustomEmojiSet {
  list: readonly CustomEmojiDto[];
  byId: ReadonlyMap<string, CustomEmojiDto>;
  byName: ReadonlyMap<string, CustomEmojiDto>;
}

const EMPTY: CustomEmojiSet = {
  list: [],
  byId: new Map(),
  byName: new Map(),
};

/** No custom emoji: the default where a caller has no workspace. */
export const NO_CUSTOM_EMOJI = EMPTY;

/** Parse an `emoji` stream frame, or null for anything that is not one. */
export function parseStreamEmoji(raw: string): StreamEmojiEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { workspaceId } = parsed as Record<string, unknown>;
  return typeof workspaceId === "string" ? { workspaceId } : null;
}

/** The list query, for a caller that reads the cache without a hook. */
export function customEmojiQuery(workspaceId: string) {
  return {
    queryKey: chatKeys.customEmoji(workspaceId),
    queryFn: () => fetchCustomEmoji(workspaceId),
    staleTime: Infinity,
  };
}

/** Index a list by id and by name. */
export function indexCustomEmoji(
  list: readonly CustomEmojiDto[] | undefined,
): CustomEmojiSet {
  if (!list || list.length === 0) return EMPTY;
  return {
    list,
    byId: new Map(list.map((e) => [e.id, e])),
    byName: new Map(list.map((e) => [e.name, e])),
  };
}

/**
 * The workspace's custom emoji, indexed. Empty while loading, without a
 * workspace, or when the backend predates custom emoji.
 */
export function useCustomEmoji(
  workspaceId: string | undefined,
): CustomEmojiSet {
  const query = useQuery({
    ...customEmojiQuery(workspaceId ?? ""),
    enabled: !!workspaceId,
    refetchOnWindowFocus: false,
  });
  return useMemo(() => indexCustomEmoji(query.data), [query.data]);
}

/** The cached set without subscribing, for event handlers. */
export function peekCustomEmoji(
  client: QueryClient,
  workspaceId: string,
): CustomEmojiSet {
  return indexCustomEmoji(
    client.getQueryData<CustomEmojiDto[]>(chatKeys.customEmoji(workspaceId)),
  );
}

/**
 * The custom emoji a reaction key names in this workspace, `undefined` for
 * a Unicode emoji, and `null` for a custom key this workspace does not
 * have (deleted, or another workspace's recent).
 */
export function resolveCustomKey(
  set: CustomEmojiSet,
  key: string,
): CustomEmojiDto | null | undefined {
  const id = customEmojiId(key);
  if (id === null) return undefined;
  return set.byId.get(id) ?? null;
}

/**
 * Drop custom keys this workspace does not have, keeping Unicode emoji: the
 * per-user recents span workspaces.
 */
export function usableEmoji(
  set: CustomEmojiSet,
  keys: readonly string[],
): string[] {
  return keys.filter((k) => resolveCustomKey(set, k) !== null);
}

/** How a reaction key reads in a label: the emoji itself, or `:name:`. */
export function emojiLabel(set: CustomEmojiSet, key: string): string {
  const custom = resolveCustomKey(set, key);
  if (custom === undefined) return key;
  return custom ? `:${custom.name}:` : ":deleted-emoji:";
}
