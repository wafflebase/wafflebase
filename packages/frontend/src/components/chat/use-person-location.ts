import { useQuery } from "@tanstack/react-query";

import {
  fetchLocation,
  type PresenceLocation,
  type StreamLocationEvent,
} from "@/api/chat-live";

/**
 * Where a person is, for their profile card. Keyed by person first so a
 * `location` frame, which names only the person, refetches them in every
 * workspace at once.
 */
export const personLocationKeys = {
  person: (userId: number) => ["chat", "presence", "location", userId] as const,
  inWorkspace: (userId: number, workspaceId: string) =>
    ["chat", "presence", "location", userId, workspaceId] as const,
};

/** Parse a `location` frame, or null for anything that is not one. */
export function parseStreamLocation(raw: string): StreamLocationEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const { userId } = v as Record<string, unknown>;
  if (!Number.isSafeInteger(userId)) return null;
  return { userId: userId as number };
}

/**
 * `userId`'s location while `enabled` (the card is open and they are
 * around). Always refetched on open: a location is only worth showing when
 * it is current, and `location` frames keep it so while the card stays.
 */
export function usePersonLocation(
  workspaceId: string,
  userId: number,
  enabled: boolean,
): PresenceLocation | null | undefined {
  return useQuery({
    queryKey: personLocationKeys.inWorkspace(userId, workspaceId),
    queryFn: () => fetchLocation(workspaceId, userId),
    enabled,
    staleTime: 0,
    // Dropped once the card closes: reopening must not paint where the
    // person was before the refetch says where they are.
    gcTime: 0,
  }).data;
}
