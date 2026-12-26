import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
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
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="bottom" aria-describedby={undefined}>
        <form
          className="grid"
          onSubmit={(e) => {
            e.preventDefault();
            if (!trimmed) return;
            if (trimmed !== initialName) onSave(trimmed);
            onClose();
          }}
        >
          <SheetHeader>
            <SheetTitle>{t.renameSection}</SheetTitle>
          </SheetHeader>
          <div className="px-4">
            <Input
              autoFocus
              aria-label={t.sectionName}
              value={name}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-2 p-4">
            <Button type="button" variant="outline" onClick={onClose}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={!trimmed}>
              {t.save}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
