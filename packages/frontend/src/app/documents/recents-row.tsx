import { useMemo } from "react";
import type { Document } from "@/types/documents";
import { useDateFormat } from "@/lib/date-format-preference";
import { DocThumbnail } from "./doc-thumbnail";
import { typeMeta } from "./document-type-meta";
import { formatFullDateTime, formatListDate } from "./document-list-utils";
import { documentListMessages } from "./document-list.messages";

/** Fewer documents than this and the row is noise above the list itself. */
const MIN_DOCS = 3;

const DEFAULT_MAX = 6;

/**
 * Last-modified time used for ordering. A document the list endpoint has no
 * Yorkie time for falls back to its creation time rather than sinking to the
 * end, and an unparseable value sorts last instead of poisoning the compare.
 */
function modifiedAt(doc: Document): number {
  const time = Date.parse(doc.updatedAt ?? doc.createdAt);
  return Number.isNaN(time) ? 0 : time;
}

/** The `max` most recently modified documents, newest first. */
function pickRecents(docs: Document[], max: number = DEFAULT_MAX): Document[] {
  return [...docs]
    .sort((a, b) => modifiedAt(b) - modifiedAt(a))
    .slice(0, Math.max(0, max));
}

/**
 * One row of large preview cards for the documents touched most recently.
 * The grid flows into columns and scrolls sideways with snap when the
 * container is too narrow for all of them, so a phone shows a swipeable strip
 * while a desktop shows the whole row at once. Hidden for small folders,
 * where the list below already fits on screen.
 */
export function RecentsRow({
  docs,
  onOpen,
  max = DEFAULT_MAX,
}: {
  docs: Document[];
  onOpen: (doc: Document) => void;
  max?: number;
}) {
  const recents = useMemo(() => pickRecents(docs, max), [docs, max]);
  const format = useDateFormat();
  const t = documentListMessages();

  if (docs.length < MIN_DOCS || recents.length === 0) return null;

  return (
    <section aria-label={t.recent} className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">{t.recent}</h2>
      <ul
        className="-mx-1 grid snap-x snap-mandatory auto-cols-[minmax(10rem,1fr)] grid-flow-col gap-3 overflow-x-auto overscroll-x-contain px-1 pb-1"
      >
        {recents.map((doc) => {
          const { Icon, color } = typeMeta(doc.type);
          const modified = doc.updatedAt ?? doc.createdAt;
          return (
            <li key={doc.id} className="snap-start">
              <button
                type="button"
                onClick={() => onOpen(doc)}
                aria-label={t.open(doc.title)}
                className="group flex w-full flex-col overflow-hidden rounded-xl border bg-card text-left outline-none transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <div className="aspect-[16/10] w-full overflow-hidden border-b bg-muted">
                  <DocThumbnail doc={doc} size="lg" className="h-full w-full" />
                </div>
                <div className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
                  <span className="truncate text-sm font-medium">{doc.title}</span>
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <Icon className={`h-3.5 w-3.5 shrink-0 ${color}`} />
                    <span className="truncate tabular-nums" title={formatFullDateTime(modified)}>
                      {formatListDate(modified, format)}
                    </span>
                  </span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
