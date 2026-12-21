import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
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
 * Which ends of a horizontal scroller still hide content. Recomputed on
 * scroll and whenever the scroller or its content changes size.
 */
function useScrollEdges() {
  // A callback ref, because the list mounts only once there are enough docs.
  const [el, setEl] = useState<HTMLUListElement | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  useEffect(() => {
    if (!el) return;
    const update = () => {
      // One pixel of slack absorbs subpixel widths at fractional zoom.
      const start = el.scrollLeft > 1;
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((prev) =>
        prev.start === start && prev.end === end ? prev : { start, end },
      );
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [el]);

  return { el, ref: setEl, edges };
}

/** Fades whichever edge still has cards beyond it. */
function edgeMask({ start, end }: { start: boolean; end: boolean }) {
  if (!start && !end) return undefined;
  const fade = "2.5rem";
  const from = start ? `transparent, black ${fade}` : "black";
  const to = end ? `black calc(100% - ${fade}), transparent` : "black";
  const image = `linear-gradient(to right, ${from}, ${to})`;
  return { maskImage: image, WebkitMaskImage: image };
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
  const { el, ref, edges } = useScrollEdges();

  const page = (direction: 1 | -1) => {
    el?.scrollBy({ left: direction * el.clientWidth * 0.8, behavior: "smooth" });
  };

  if (docs.length < MIN_DOCS || recents.length === 0) return null;

  return (
    <section aria-label={t.recent} className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">{t.recent}</h2>
      <div className="group/recents relative">
        <ul
          ref={ref}
          style={edgeMask(edges)}
          className="-mx-1 grid snap-x snap-mandatory auto-cols-[minmax(10rem,1fr)] grid-flow-col gap-3 overflow-x-auto overscroll-x-contain px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
        {/* Pointer-only shortcuts: keyboard users reach every card by Tab,
            which scrolls it into view, so the arrows stay out of the tab
            order and the accessibility tree. */}
        {edges.start && (
          <ScrollArrow side="start" onClick={() => page(-1)} />
        )}
        {edges.end && <ScrollArrow side="end" onClick={() => page(1)} />}
      </div>
    </section>
  );
}

function ScrollArrow({
  side,
  onClick,
}: {
  side: "start" | "end";
  onClick: () => void;
}) {
  const Icon = side === "start" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-hidden
      tabIndex={-1}
      onClick={onClick}
      className={`absolute top-[calc(50%-1.25rem)] z-10 hidden size-8 items-center justify-center rounded-full border bg-background/90 text-foreground opacity-0 shadow-md backdrop-blur transition-opacity hover:bg-accent group-hover/recents:opacity-100 pointer-fine:flex ${
        side === "start" ? "left-1" : "right-1"
      }`}
    >
      <Icon className="size-4" />
    </button>
  );
}
