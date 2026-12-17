import { useState } from "react";
import { toast } from "sonner";

import type { ChannelSummary } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { chatDialogMessages } from "./dialogs.messages";
import { useMarkChannelsRead } from "@/components/chat/use-read-controls";

interface MarkAllReadDialogProps {
  workspaceId: string;
  /** What Shift+Esc found unread; null keeps the dialog closed. */
  channels: ChannelSummary[] | null;
  onClose: () => void;
}

/**
 * Asks before Shift+Esc reads every channel, as Slack does: one key that
 * clears a whole morning's unread cannot be taken back.
 */
export function MarkAllReadDialog({
  workspaceId,
  channels,
  onClose,
}: MarkAllReadDialogProps) {
  const readChannels = useMarkChannelsRead(workspaceId);
  // Held past `channels` going null, so the closing animation keeps its count.
  const [shown, setShown] = useState(channels);
  if (channels && channels !== shown) setShown(channels);
  const count = (channels ?? shown)?.length ?? 0;
  const t = chatDialogMessages();

  const confirm = () => {
    if (!channels) return;
    onClose();
    readChannels(channels).catch((err: unknown) =>
      toast.error(userFacingError(err, t.markAllRead.failed)),
    );
  };

  return (
    <Dialog open={channels !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.markAllRead.title}</DialogTitle>
          <DialogDescription>
            {t.markAllRead.description(count)}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button type="button" onClick={confirm}>
            {t.markAllRead.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
