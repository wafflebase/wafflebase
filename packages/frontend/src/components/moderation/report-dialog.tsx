import { useId, useState } from "react";
import { toast } from "sonner";

import { userFacingError } from "@/api/http-error";
import {
  REPORT_NOTE_MAX,
  REPORT_REASON_LABELS,
  REPORT_REASONS,
  type ReportReason,
} from "@/api/moderation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";

export const REPORT_SENT =
  "Thanks. Moderators will review this within 24 hours.";

interface ReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "message" or "comment": what the title and the copy name. */
  noun: "message" | "comment";
  /** Sends the report; a throw keeps the dialog open with a toast. */
  onSubmit: (input: { reason: ReportReason; note?: string }) => Promise<void>;
}

/**
 * Report a chat message or a comment (docs/design/report-and-block.md): a
 * reason, required, and an optional note. The caller sends it, so one dialog
 * serves both targets; it closes and thanks the reporter on success.
 */
export function ReportDialog({
  open,
  onOpenChange,
  noun,
  onSubmit,
}: ReportDialogProps) {
  const [reason, setReason] = useState<ReportReason | "">("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const noteId = useId();

  const reset = () => {
    setReason("");
    setNote("");
  };

  const submit = async () => {
    if (!reason || sending) return;
    setSending(true);
    try {
      const trimmed = note.trim();
      await onSubmit({ reason, ...(trimmed ? { note: trimmed } : {}) });
      toast.success(REPORT_SENT);
      reset();
      onOpenChange(false);
    } catch (err) {
      toast.error(userFacingError(err, "Couldn't send the report. Try again."));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{`Report ${noun}`}</DialogTitle>
          <DialogDescription>
            {`Moderators will see this ${noun} and your reason. The author won't know who reported it. It will be hidden for you.`}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <RadioGroup
            aria-label="Reason"
            value={reason}
            onValueChange={(value) => setReason(value as ReportReason)}
            className="gap-1"
          >
            {REPORT_REASONS.map((value) => {
              const id = `${noteId}-${value}`;
              return (
                <Label
                  key={value}
                  htmlFor={id}
                  className="min-h-9 cursor-pointer rounded-md px-2 font-normal hover:bg-muted pointer-coarse:min-h-11"
                >
                  <RadioGroupItem id={id} value={value} />
                  {REPORT_REASON_LABELS[value]}
                </Label>
              );
            })}
          </RadioGroup>
          <div className="flex flex-col gap-2">
            <Label htmlFor={noteId}>Anything else? (optional)</Label>
            <Textarea
              id={noteId}
              value={note}
              maxLength={REPORT_NOTE_MAX}
              onChange={(e) => setNote(e.target.value)}
              className="min-h-16 resize-none"
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!reason || sending}>
              {sending ? "Reporting…" : "Report"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
