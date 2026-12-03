import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface BlockDialogProps {
  /** Who is about to be blocked; null keeps the dialog closed. */
  name: string | null;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Asks before blocking. Blocking is undone in Settings, so the copy says
 * what changes and where to reverse it.
 */
export function BlockDialog({
  name,
  pending,
  onConfirm,
  onCancel,
}: BlockDialogProps) {
  return (
    <Dialog open={name !== null} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{`Block ${name ?? ""}?`}</DialogTitle>
          <DialogDescription>
            {`${name ?? "They"} won't be able to send you direct messages, and their messages and comments will be hidden for you. You can unblock them in Settings.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={onConfirm}
          >
            Block
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
