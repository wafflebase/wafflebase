import { useMemo } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import type { ChatMessageDto } from "@/api/chat";
import {
  blockUser,
  fetchBlocks,
  fetchMyCommentReports,
  reportChatMessage,
  reportComment,
  unblockUser,
  type ReportReason,
} from "@/api/moderation";
import { chatKeys, messageCacheKeys } from "@/components/chat/chat-cache";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import type { Comment } from "@/types/comments";
import type { CommentDocument } from "@/components/comments/comment-document";

export const moderationKeys = {
  blocks: ["moderation", "blocks"] as const,
  commentReports: (documentId: string) =>
    ["moderation", "comment-reports", documentId] as const,
};

/**
 * Whether `meId` owns the workspace: an owner may delete anybody's chat
 * message in a channel they can read. Shares the workspace-detail cache.
 */
export function useIsWorkspaceOwner(
  workspaceId: string,
  meId: number | undefined,
): boolean {
  const { roles } = useWorkspaceMembersQuery(workspaceId);
  return (
    meId !== undefined &&
    !!roles?.some((m) => m.user.id === meId && m.role === "owner")
  );
}

/** The people the caller blocked. */
export function useBlocks(enabled = true) {
  return useQuery({
    queryKey: moderationKeys.blocks,
    queryFn: fetchBlocks,
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

/** The ids the caller blocked, as strings (a `CommentAuthor.userId`). */
export function useBlockedIds(enabled = true): ReadonlySet<string> {
  const { data } = useBlocks(enabled);
  return useMemo(
    () => new Set((data ?? []).map((b) => String(b.user.id))),
    [data],
  );
}

/** The comments the caller reported in `documentId`. */
export function useMyCommentReports(documentId: string | undefined) {
  return useQuery({
    queryKey: moderationKeys.commentReports(documentId ?? ""),
    queryFn: () => fetchMyCommentReports(documentId!),
    enabled: !!documentId,
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * Every cached chat log (channel, thread, detached window) gets the author's
 * `authorBlocked` flipped, so a block collapses their messages everywhere
 * at once without refetching any of them. The server sets the same flag on
 * every later read.
 */
export function setChatAuthorBlocked(
  queryClient: QueryClient,
  userId: number,
  blocked: boolean,
): void {
  for (const prefix of [
    chatKeys.allMessages,
    chatKeys.allThreads,
    ["chat", "window"] as const,
  ]) {
    queryClient.setQueriesData<ChatMessageDto[]>(
      { queryKey: prefix },
      (old) =>
        Array.isArray(old)
          ? old.map((m) =>
              m.author?.id === userId ? { ...m, authorBlocked: blocked } : m,
            )
          : old,
    );
  }
  // Single messages held on their own (a deep-linked thread root).
  queryClient.setQueriesData<ChatMessageDto>(
    { queryKey: ["chat", "message"] },
    (old) =>
      old && !Array.isArray(old) && old.author?.id === userId
        ? { ...old, authorBlocked: blocked }
        : old,
  );
}

/**
 * Report a chat message; on success every cached copy of it is marked
 * `reportedByMe`, so it collapses for the reporter at once.
 */
export function useReportMessage(workspaceId: string) {
  const queryClient = useQueryClient();
  return async (
    message: ChatMessageDto,
    input: { reason: ReportReason; note?: string },
  ): Promise<void> => {
    await reportChatMessage(workspaceId, {
      targetType: "chat_message",
      targetId: message.id,
      ...input,
    });
    for (const key of messageCacheKeys({
      channelId: message.channelId,
      messageId: message.id,
      threadRootId: message.threadRootId,
    })) {
      queryClient.setQueryData<ChatMessageDto[]>(key, (old) =>
        old?.map((m) => (m.id === message.id ? { ...m, reportedByMe: true } : m)),
      );
    }
    // A thread opened from a deep link may hold its root on its own
    // (`thread-view.tsx`); undefined when it is not cached, which is a no-op.
    queryClient.setQueryData<ChatMessageDto>(
      ["chat", "message", message.id],
      (old) => (old ? { ...old, reportedByMe: true } : old),
    );
  };
}

/**
 * Report a comment; on success the document's reported set gains it, so it
 * collapses for the reporter at once.
 */
export function useReportComment(document: CommentDocument) {
  const queryClient = useQueryClient();
  const { documentId, shareToken } = document;
  return async (
    comment: Comment,
    threadId: string,
    input: { reason: ReportReason; note?: string },
  ): Promise<void> => {
    const authorId = Number(comment.author.userId);
    await reportComment(documentId, {
      // A share-link reader outside the workspace reports by the link.
      ...(shareToken ? { shareToken } : {}),
      targetType: "comment",
      targetId: comment.id,
      threadId,
      // The server caps a reporter-supplied snapshot at 4,000 characters.
      snapshot: comment.body.slice(0, 4000),
      ...(Number.isSafeInteger(authorId) && authorId > 0 ? { authorId } : {}),
      ...input,
    });
    queryClient.setQueryData<Set<string>>(
      moderationKeys.commentReports(documentId),
      (old) => new Set([...(old ?? []), comment.id]),
    );
  };
}

/** Block or unblock a person, keeping the list and chat caches in step. */
export function useSetBlocked() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { userId: number; blocked: boolean }) => {
      await (input.blocked ? blockUser : unblockUser)(input.userId);
      return input;
    },
    onSuccess: ({ userId, blocked }) => {
      setChatAuthorBlocked(queryClient, userId, blocked);
      void queryClient.invalidateQueries({ queryKey: moderationKeys.blocks });
    },
  });
}
