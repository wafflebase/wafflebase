import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { fetchMe } from "@/api/auth";
import { fetchChannels, fetchDocumentsDiscussed } from "@/api/chat";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { useWorkspaceChatEnabled } from "@/hooks/use-workspace-chat-enabled";

import { chatKeys } from "./chat-cache";
import { useDocumentSharedChannelId } from "./chat-panel-channel";
import {
  chatToggleNotice,
  discussionSignals,
  type DiscussionSignal,
} from "./discussion-signal";

const NONE = new Map<string, DiscussionSignal>();

/**
 * The workspace's channel list under the key `useChannels` and the badge
 * use, so the signal reads the list the stream keeps live rather than a copy.
 */
function useChannelList(workspaceId: string | undefined) {
  return useQuery({
    queryKey: chatKeys.channels(workspaceId ?? ""),
    queryFn: () => fetchChannels(workspaceId!),
    enabled: !!workspaceId,
  }).data;
}

function useMeId(): number {
  const { data } = useQuery({ queryKey: ["me"], queryFn: fetchMe });
  return data?.id ?? -1;
}

/**
 * The workspace id behind a route's `:workspaceId`, which is usually the
 * slug. Chat's cache is keyed by the id — the stream, the read controls and
 * the send invalidation all write under it — so a slug-keyed copy would be
 * one none of them reach.
 */
function useWorkspaceUuid(idOrSlug: string | undefined): string | undefined {
  const { data: workspaces } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
    enabled: !!idOrSlug,
  });
  if (!idOrSlug) return undefined;
  return workspaces?.find((w) => w.id === idOrSlug || w.slug === idOrSlug)?.id;
}

/**
 * The documents-list chip for each document recently shared in one of the
 * reader's channels, by document id. Takes the route's id or slug. Empty
 * without a workspace: the cross-workspace `/documents` list has no chat to
 * point at.
 *
 * A minute stale is fine — a "being discussed" hint a little late costs
 * nothing — so it does not ride the stream; the reader's own post with a
 * document card invalidates it (`useSendMessage`).
 */
export function useDiscussedDocuments(
  workspaceIdOrSlug: string | undefined,
): Map<string, DiscussionSignal> {
  // Chat is opt-in: a workspace with it off has no conversations to point at.
  const chatEnabled = useWorkspaceChatEnabled(workspaceIdOrSlug);
  const uuid = useWorkspaceUuid(workspaceIdOrSlug);
  const workspaceId = chatEnabled ? uuid : undefined;
  const { data: refs } = useQuery({
    queryKey: chatKeys.discussed(workspaceId ?? ""),
    queryFn: () => fetchDocumentsDiscussed(workspaceId!),
    enabled: !!workspaceId,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const channels = useChannelList(workspaceId);
  const me = useMeId();
  return useMemo(
    () =>
      workspaceId && refs && channels
        ? discussionSignals(refs, channels, me)
        : NONE,
    [workspaceId, refs, channels, me],
  );
}

/**
 * The editor chat toggle's dot (`chatToggleNotice`): unread messages in the
 * channel the panel would open for this document by its share.
 */
export function useChatToggleNotice(
  workspaceId: string | undefined,
  documentId: string | undefined,
): string | null {
  const sharedIn = useDocumentSharedChannelId(workspaceId, documentId);
  const channels = useChannelList(workspaceId);
  const me = useMeId();
  return chatToggleNotice(channels, sharedIn, me);
}
