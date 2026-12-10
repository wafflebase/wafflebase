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

  const confirm = () => {
    if (!channels) return;
    onClose();
    readChannels(channels).catch((err: unknown) =>
      toast.error(userFacingError(err, "Couldn't mark everything read.")),
    );
  };

  return (
    <Dialog open={channels !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark everything as read?</DialogTitle>
          <DialogDescription>
            {count === 1
              ? "1 conversation has unread messages."
              : `${count} conversations have unread messages.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={confirm}>
            Mark as read
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
