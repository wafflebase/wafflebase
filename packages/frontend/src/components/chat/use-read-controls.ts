import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { markRead, markUnread, type ChannelSummary } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { chatKeys, markChannelRead } from "./chat-cache";
import { chatMessages } from "./messages";

/**
 * Mark unread from a message (docs/design/chat.md *Mark unread*). The server
 * moves the read position to just before it and answers the recount, which
 * replaces the channel's row in the list.
 *
 * `held` stays true until the reader leaves the channel or `release`s it:
 * the open conversation would otherwise read the channel again at once,
 * since its newest message is still in view. Keyed on the channel rather
 * than reset by an effect, so the first render in another channel is
 * already let go.
 */
export function useMarkUnread(workspaceId: string, channelId: string) {
  const queryClient = useQueryClient();
  const [heldIn, setHeldIn] = useState<string | null>(null);

  const mark = useCallback(
    (seq: number) => {
      setHeldIn(channelId);
      markUnread(workspaceId, channelId, seq)
        .then((summary) =>
          queryClient.setQueryData<ChannelSummary[]>(
            chatKeys.channels(workspaceId),
            (old) => old?.map((c) => (c.id === summary.id ? summary : c)),
          ),
        )
        .catch((err: unknown) => {
          setHeldIn(null);
          toast.error(userFacingError(err, chatMessages().notices.markUnreadFailed));
        });
    },
    [queryClient, workspaceId, channelId],
  );
  const release = useCallback(() => setHeldIn(null), []);

  return { held: heldIn === channelId, markUnread: mark, release };
}

/**
 * Read these channels to their end without opening them: the channel-row
 * menu's Mark as read, Shift+Esc's every channel, Esc's the open one. Their
 * counts clear at once; a read that fails refetches the list, so the counts
 * come back rather than lie, and the promise rejects for the caller to say so.
 */
export function useMarkChannelsRead(workspaceId: string) {
  const queryClient = useQueryClient();
  return useCallback(
    async (channels: ChannelSummary[]) => {
      const key = chatKeys.channels(workspaceId);
      queryClient.setQueryData<ChannelSummary[]>(key, (old) =>
        channels.reduce(
          (list, c) => (list ? markChannelRead(list, c.id, c.lastSeq) : list),
          old,
        ),
      );
      const results = await Promise.allSettled(
        channels.map((c) => markRead(workspaceId, c.id, c.lastSeq)),
      );
      const failed = results.find((r) => r.status === "rejected");
      if (failed) {
        void queryClient.invalidateQueries({ queryKey: key });
        throw failed.reason;
      }
    },
    [queryClient, workspaceId],
  );
}
