import { Fragment, useRef, useState } from 'react';
import { IconMessage } from '@tabler/icons-react';
import { palette } from '@wafflebase/core/tokens';

import type { PdfAnchor, PdfRect, Thread } from '@/types/comments.ts';
import { filesMessages } from '@/app/files/messages';
import {
  anchorBounds,
  anchorRects,
  normalizeDragRect,
  rectToStyle,
} from './comments/rect.ts';

// A single click (no drag) drops a default marker of this pixel size at the
// click point, so commenting a spot doesn't require dragging a box.
const DEFAULT_MARK_PX = 24;

/**
 * Comment marks are painted on the PDF page, which stays white in both themes
 * (`pdf-viewer.tsx`), so they take the light-mode brand values directly rather
 * than the theme-flipping tokens: dark mode's syrup-bright would be 2.6:1 on
 * that page, and `--wb-syrup-deep` turns butter. The wash is `--wb-butter`,
 * which never flips — the same butter the editors use for "this is chosen".
 */
const MARK_EDGE = palette.syrup;
const MARK_INK = palette.syrupDeep;

type Props = {
  pageIndex: number;
  threads: ReadonlyArray<Thread<PdfAnchor>>;
  creating: boolean;
  onCreateRegion: (pageIndex: number, rect: PdfRect) => void;
  onSelectThread: (threadId: string) => void;
  activeThreadId: string | null;
};

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/**
 * Overlay for one PDF page (parent must be `position: relative`). For each
 * unresolved thread anchored to this page it draws a faint region highlight
 * plus a compact pin at the region's top-left corner. While `creating`, a
 * transparent surface turns a drag into a normalized region — or a plain
 * click into a small default-sized marker at the click point.
 */
export function PdfCommentLayer({
  pageIndex,
  threads,
  creating,
  onCreateRegion,
  onSelectThread,
  activeThreadId,
}: Props) {
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  // Live rectangle drawn while dragging, so the region gets slides-style
  // ghost feedback before it's committed on pointer-up.
  const [ghost, setGhost] = useState<PdfRect | null>(null);
  const pageThreads = threads.filter(
    (t) => t.anchor.pageIndex === pageIndex && !t.resolved,
  );

  const localPoint = (e: React.PointerEvent, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
  };

  return (
    <div className="pointer-events-none absolute inset-0">
      {pageThreads.map((t) => {
        const active = t.id === activeThreadId;
        // A drawn region is one box; a text selection is one box per line, so
        // the highlight follows the words instead of covering the block
        // between the first and last character.
        const isText = t.anchor.kind === 'pdf-text';
        const bounds = anchorBounds(t.anchor);
        return (
          <Fragment key={t.id}>
            {anchorRects(t.anchor).map((rect, i) => (
              <div
                key={i}
                className={
                  isText
                    ? // Text reads through its own highlight, so tint without
                      // a border — a box per line would otherwise draw a
                      // ladder of rules through the paragraph.
                      `absolute rounded-[2px] ${
                        active ? 'bg-wb-butter/60' : 'bg-wb-butter/40'
                      }`
                    : 'absolute rounded-sm border border-wb-butter bg-wb-butter/20'
                }
                style={{
                  ...rectToStyle(rect),
                  ...(!isText && active ? { borderColor: MARK_EDGE } : null),
                }}
              />
            ))}
            {/* Clickable pin at the anchor's top-left corner. It sits on top
                of the page's own content, so the *marker* stays small and
                translucent and only resolves to full strength on hover or
                when its thread is open — the highlight already says a comment
                is here. The button around it is 24px, the minimum pointer
                target, because the highlights take no pointer events and this
                is the only way to open a thread. It is centred on the corner,
                so only its lower-right quadrant covers the quoted text; that
                much occlusion of the text layer is the price of a hit area a
                mouse can land on. A finger gets 44px, through a pseudo-element, so
                the marker does not grow over the text. */}
            <button
              type="button"
              aria-label={filesMessages().pdf.commentBy(
                t.comments[0]?.author.username ??
                  filesMessages().pdf.unknownAuthor,
              )}
              onClick={() => onSelectThread(t.id)}
              className={`pointer-events-auto absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center transition-opacity hover:opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 ${
                active ? 'opacity-100' : 'opacity-60'
              }`}
              style={{
                left: `${bounds.x * 100}%`,
                top: `${bounds.y * 100}%`,
              }}
            >
              <span
                className={`flex h-3.5 w-3.5 items-center justify-center rounded-full border ${
                  active ? 'bg-wb-butter' : 'bg-wb-butter/80'
                }`}
                style={{
                  borderColor: active ? MARK_EDGE : MARK_INK,
                  boxShadow: active ? `0 0 0 1px ${MARK_EDGE}` : undefined,
                }}
              >
                <IconMessage size={9} style={{ color: MARK_INK }} />
              </span>
            </button>
          </Fragment>
        );
      })}

      {creating && (
        <div
          data-testid="pdf-region-capture"
          className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none"
          onPointerDown={(e) => {
            const p = localPoint(e, e.currentTarget);
            dragStart.current = { x: p.x, y: p.y };
            setGhost(null);
            // Some environments (jsdom) don't implement pointer capture.
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            const start = dragStart.current;
            if (!start) return;
            const p = localPoint(e, e.currentTarget);
            setGhost(normalizeDragRect(start, { x: p.x, y: p.y }, p.w, p.h));
          }}
          onPointerCancel={() => {
            dragStart.current = null;
            setGhost(null);
          }}
          onPointerUp={(e) => {
            const start = dragStart.current;
            dragStart.current = null;
            setGhost(null);
            if (!start) return;
            const p = localPoint(e, e.currentTarget);
            const rect = normalizeDragRect(start, { x: p.x, y: p.y }, p.w, p.h);
            // A plain click (no meaningful drag area) drops a default-sized
            // marker at the click point instead of being ignored.
            if (rect.w < 0.01 || rect.h < 0.01) {
              const w = Math.min(DEFAULT_MARK_PX / p.w, 1);
              const h = Math.min(DEFAULT_MARK_PX / p.h, 1);
              onCreateRegion(pageIndex, {
                x: clamp01(start.x / p.w - w / 2),
                y: clamp01(start.y / p.h - h / 2),
                w,
                h,
              });
              return;
            }
            onCreateRegion(pageIndex, rect);
          }}
        >
          {/* Live ghost of the region being dragged (slides-style). */}
          {ghost && (ghost.w > 0 || ghost.h > 0) && (
            <div
              data-testid="pdf-region-ghost"
              className="pointer-events-none absolute rounded-sm border-2 border-dashed bg-wb-butter/30"
              style={{ ...rectToStyle(ghost), borderColor: MARK_EDGE }}
            />
          )}
        </div>
      )}
    </div>
  );
}
