import { useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { broadcastConfirmCopy } from "./broadcast";
import { chatMessages } from "./messages";
import type { PendingBroadcast } from "./use-broadcast-confirm";

interface BroadcastConfirmDialogProps {
  /** What is being asked; null keeps the dialog closed. */
  pending: PendingBroadcast | null;
  onAnswer: (ok: boolean) => void;
}

/**
 * "Notify 42 people in #q4-planning?" before a broadcast reaching six or
 * more people is queued. An alert dialog: focus is trapped, Esc cancels,
 * and the count is in the title so it is read first. The action is the
 * dialog's one primary control.
 */
export function BroadcastConfirmDialog({
  pending,
  onAnswer,
}: BroadcastConfirmDialogProps) {
  // Held past `pending` going null, so the closing animation keeps its copy.
  const [shown, setShown] = useState(pending);
  if (pending && pending !== shown) setShown(pending);
  const current = pending ?? shown;
  const copy = current
    ? broadcastConfirmCopy(current.kind, current.count, current.channelName)
    : null;
  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open && pending) onAnswer(false);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy?.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => onAnswer(false)}>
            {chatMessages().common.cancel}
          </AlertDialogCancel>
          <AlertDialogAction onClick={() => onAnswer(true)}>
            {copy?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
