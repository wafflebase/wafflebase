import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { slidesMessages } from "./slides.messages";

/** Asks for a section's name on a phone, whose strip has no room to type in. */
export function SectionNameDialog({
  initialName,
  onSave,
  onClose,
}: {
  initialName: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const t = slidesMessages();
  const [name, setName] = useState(initialName);
  const trimmed = name.trim();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!trimmed) return;
            if (trimmed !== initialName) onSave(trimmed);
            onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t.renameSection}</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            aria-label={t.sectionName}
            value={name}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setName(e.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={!trimmed}>
              {t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
