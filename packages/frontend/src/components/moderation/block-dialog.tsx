import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { moderationMessages } from "@/components/moderation/messages";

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
  const t = moderationMessages().block;
  return (
    <Dialog open={name !== null} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title(name ?? "")}</DialogTitle>
          <DialogDescription>
            {t.description(name)}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t.cancel}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={onConfirm}
          >
            {t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
