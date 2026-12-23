import { useMemo, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Document } from "@/types/documents";
import { useDateFormat } from "@/lib/date-format-preference";
import { useOverflowEdges } from "@/components/ui/use-overflow-edges";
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
 * while a desktop shows the whole row at once. The native scrollbar is
 * hidden: a faded edge says more cards are there, and on a mouse, arrow
 * buttons appear on hover to page through them. Hidden for small folders,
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
      <RecentsStrip>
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
      </RecentsStrip>
    </section>
  );
}

/**
 * The scroller itself, mounted only once the row has cards so the overflow
 * hook measures a list that exists. `useOverflowEdges` keeps
 * `data-overflow` current; the edge fade and the arrows read it from CSS,
 * so scrolling never re-renders the row.
 */
function RecentsStrip({ children }: { children: ReactNode }) {
  const ref = useOverflowEdges<HTMLUListElement>();

  const page = (direction: 1 | -1) => {
    const el = ref.current;
    el?.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: "smooth" });
  };

  return (
    <div className="group/recents relative">
      {/* `scroll-px-1` matches the `px-1` inset: without it, mandatory snap
          aligns the first card to the scrollport's edge, scrolling 4px in
          on load, so the strip read as scrolled and faded its start edge
          beside a first card with nothing before it. */}
      <ul
        ref={ref}
        className={[
          "peer/recents -mx-1 grid snap-x snap-mandatory auto-cols-[minmax(10rem,1fr)] grid-flow-col gap-3 overflow-x-auto overscroll-x-contain px-1 scroll-px-1 pb-1",
          "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          // Each edge fades over as much as is hidden past it, up to
          // 2.5rem: the start fade grows in with the first scroll and the
          // end fade shrinks away as the last card arrives, instead of
          // either popping in at full width.
          "[mask-image:linear-gradient(to_right,transparent,#000_min(var(--overflow-start,0px),2.5rem),#000_calc(100%-min(var(--overflow-end,0px),2.5rem)),transparent)]",
        ].join(" ")}
      >
        {children}
      </ul>
      {/* Pointer-only shortcuts: keyboard users reach every card by Tab,
          which scrolls it into view, so the arrows stay out of the tab
          order and the accessibility tree. */}
      <ScrollArrow
        side="start"
        onClick={() => page(-1)}
        className="left-1 pointer-fine:peer-data-[overflow=start]/recents:flex pointer-fine:peer-data-[overflow=both]/recents:flex"
      />
      <ScrollArrow
        side="end"
        onClick={() => page(1)}
        className="right-1 pointer-fine:peer-data-[overflow=end]/recents:flex pointer-fine:peer-data-[overflow=both]/recents:flex"
      />
    </div>
  );
}

/**
 * Invisible until the strip is hovered, and inert until then too, so a tap
 * on a touch-screen laptop (a fine primary pointer with no hover) lands on
 * the card under the arrow rather than on a button nobody can see.
 */
function ScrollArrow({
  side,
  onClick,
  className,
}: {
  side: "start" | "end";
  onClick: () => void;
  className: string;
}) {
  const Icon = side === "start" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-hidden
      tabIndex={-1}
      data-side={side}
      onClick={onClick}
      className={`absolute top-[calc(50%-1.25rem)] z-10 hidden size-8 items-center justify-center rounded-full border bg-background/90 text-foreground pointer-events-none opacity-0 shadow-md backdrop-blur transition-opacity hover:bg-accent group-hover/recents:pointer-events-auto group-hover/recents:opacity-100 ${className}`}
    >
      <Icon className="size-4" />
    </button>
  );
}
