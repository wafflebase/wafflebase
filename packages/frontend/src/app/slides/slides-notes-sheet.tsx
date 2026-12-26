import { focusSurface } from "@/lib/focus-surface";
import { useEffect, useRef, useState } from "react";
import { slideNotesBlocks, slideNotesText } from "@wafflebase/slides";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { YorkieSlidesStore } from "./yorkie-slides-store";
import { slidesMessages } from "./slides.messages";

/** The current slide's speaker notes on a phone, which has no notes panel. */
export function SlidesNotesSheet({
  store,
  slideId,
  editable,
  onClose,
}: {
  store: YorkieSlidesStore;
  slideId: string;
  editable: boolean;
  onClose: () => void;
}) {
  const t = slidesMessages();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  useEffect(() => {
    const read = () => {
      // As in the desktop panel, a peer's edit waits while this field is
      // being typed into: taking it would drop the caret and the text.
      const field = fieldRef.current;
      if (field && document.activeElement === field) return;
      const slide = store.read().slides.find((s) => s.id === slideId);
      setText(slide ? slideNotesText(slide.notes) : "");
    };
    read();
    return store.onChange(read);
  }, [store, slideId]);

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        className="gap-0"
        aria-describedby={undefined}
        // Reading the notes must not raise the keyboard; a tap in the field does.
        onOpenAutoFocus={focusSurface}
      >
        <SheetHeader>
          <SheetTitle>{t.speakerNotes}</SheetTitle>
        </SheetHeader>
        <div className="px-4 pb-4">
          {editable ? (
            <Textarea
              ref={fieldRef}
              className="min-h-32"
              aria-label={t.speakerNotes}
              placeholder={t.speakerNotesPlaceholder}
              value={text}
              onChange={(e) => {
                const next = e.target.value;
                setText(next);
                if (!store.read().slides.some((s) => s.id === slideId)) return;
                store.batch(() => store.withNotes(slideId, () => slideNotesBlocks(next)));
              }}
            />
          ) : text.trim() === "" ? (
            <p className="text-sm text-muted-foreground">{t.noSpeakerNotes}</p>
          ) : (
            <p className="text-base whitespace-pre-wrap">{text}</p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
