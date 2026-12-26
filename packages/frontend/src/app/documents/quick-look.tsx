import { useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { Document } from "@/types/documents";
import { fileUrl } from "@/api/files";
import { thumbnailUrl } from "@/api/thumbnails";
import { PhotoStage } from "@/components/image-lightbox-stage";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useDateFormat } from "@/lib/date-format-preference";
import { typeMeta } from "./document-type-meta";
import { formatFullDateTime, formatListDate } from "./document-list-utils";
import { documentsMessages } from "./messages";

/** The name of one document of `type`: "Doc", "PDF", "Slides". */
function singularLabel(type: string): string {
  const { types } = documentsMessages().quickLook;
  return Object.prototype.hasOwnProperty.call(types, type)
    ? types[type]
    : types.file;
}

/**
 * The large preview for one document, tried best-first: an image's original
 * (a same-site `<img>` request carries the auth cookie, so no fetch or object
 * URL is needed), then the stored `lg` thumbnail, then a type icon with a
 * "No preview yet" note. Keyed by document id (`PhotoStage`), so the
 * fallback state resets when the user steps to the next document.
 */
function Preview({ doc }: { doc: Document }) {
  const candidates: string[] = [];
  if (doc.type === "image") candidates.push(fileUrl(doc.id));
  if (doc.thumbnailVersion) {
    candidates.push(thumbnailUrl(doc.id, "lg", doc.thumbnailVersion));
  }
  const [failed, setFailed] = useState(0);
  const src = candidates[failed];

  if (src) {
    return (
      <img
        key={src}
        src={src}
        alt={doc.title}
        decoding="async"
        onError={() => setFailed((n) => n + 1)}
        draggable={false}
        // The app turns the touch callout off app-wide; a hold on the picture
        // should still offer Save Image.
        className="h-full w-full object-contain [-webkit-touch-callout:default]"
      />
    );
  }

  const { Icon, color } = typeMeta(doc.type);
  return (
    <div className="flex flex-col items-center justify-center gap-3 text-muted-foreground">
      <Icon className={`h-20 w-20 stroke-1 ${color}`} />
      <p className="text-sm">{documentsMessages().quickLook.noPreview}</p>
    </div>
  );
}

/**
 * A lightbox over the documents list: one document's large preview plus its
 * title, type, owner and modified time. ←/→ step through `docs` (clamped at
 * both ends, so holding an arrow stops on the last document instead of
 * wrapping past where the user started), Esc closes, Enter or "Open" opens.
 * Touch zooms, swipes and drags to close (`PhotoStage`).
 *
 * Controlled entirely by `index`: null is closed. On a phone the dialog fills
 * the screen; from `sm` up it is a centered panel.
 */
export function QuickLook({
  docs,
  index,
  onIndexChange,
  onOpen,
}: {
  docs: Document[];
  index: number | null;
  onIndexChange: (index: number | null) => void;
  onOpen: (doc: Document) => void;
}) {
  const format = useDateFormat();
  const contentRef = useRef<HTMLDivElement>(null);
  const doc = index !== null ? docs[index] : undefined;
  const hasPrev = index !== null && index > 0;
  const hasNext = index !== null && index < docs.length - 1;

  const step = (delta: -1 | 1) => {
    if (index === null || docs.length === 0) return;
    const next = Math.min(docs.length - 1, Math.max(0, index + delta));
    if (next !== index) onIndexChange(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
    } else if (event.key === "Enter" && doc) {
      // A focused button already turns Enter into its own click — the
      // prev/next buttons must not also open the document.
      if ((event.target as HTMLElement).closest("button, a")) return;
      event.preventDefault();
      onOpen(doc);
    }
  };

  const modified = doc ? (doc.updatedAt ?? doc.createdAt) : undefined;
  const t = documentsMessages().quickLook;

  return (
    <Dialog
      open={!!doc}
      onOpenChange={(open) => {
        if (!open) onIndexChange(null);
      }}
    >
      {doc && (
        <DialogContent
          ref={contentRef}
          onKeyDown={handleKeyDown}
          // Radix would focus the first button — "Previous", "Next" or
          // "Open" depending on position — and Enter would then press it.
          // Focusing the panel itself keeps Enter meaning "open" and the
          // arrows meaning "step" from the first keystroke.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            contentRef.current?.focus();
          }}
          // Full screen on a phone, so the stock close button — placed from
          // the content's top edge — would sit under the status bar or the
          // Dynamic Island. Ours lives in the preview pane, below the
          // safe-area padding.
          showCloseButton={false}
          className="flex h-dvh max-h-dvh outline-none max-w-full flex-col gap-0 rounded-none p-0 pt-[var(--safe-top)] pb-[var(--safe-bottom)] sm:h-[min(85dvh,52rem)] sm:max-h-[min(85dvh,52rem)] sm:max-w-4xl sm:rounded-xl sm:pt-0 sm:pb-0"
        >
          <PhotoStage
            itemKey={doc.id}
            onStep={step}
            onClose={() => onIndexChange(null)}
            hasPrevious={hasPrev}
            hasNext={hasNext}
            controls={
              <>
                <DialogClose asChild>
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t.close}
                    className="absolute top-3 right-3 rounded-full opacity-80 hover:opacity-100"
                  >
                    <X />
                  </Button>
                </DialogClose>
                {hasPrev && (
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t.previous}
                    onClick={() => step(-1)}
                    className="absolute top-1/2 left-3 -translate-y-1/2 rounded-full opacity-80 hover:opacity-100"
                  >
                    <ChevronLeft />
                  </Button>
                )}
                {hasNext && (
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t.next}
                    onClick={() => step(1)}
                    className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full opacity-80 hover:opacity-100"
                  >
                    <ChevronRight />
                  </Button>
                )}
              </>
            }
          >
            <Preview doc={doc} />
          </PhotoStage>
          <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
              <DialogTitle className="truncate leading-normal">{doc.title}</DialogTitle>
              <DialogDescription className="truncate text-xs">
                {singularLabel(doc.type)}
                {doc.author ? ` · ${doc.author.username}` : ""}
                {" · "}
                <span title={formatFullDateTime(modified)}>
                  {t.modified(formatListDate(modified, format))}
                </span>
                {docs.length > 1
                  ? ` · ${t.position((index ?? 0) + 1, docs.length)}`
                  : ""}
              </DialogDescription>
            </div>
            <Button className="shrink-0" onClick={() => onOpen(doc)}>
              {t.open}
            </Button>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
