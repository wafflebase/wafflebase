import { useEffect, useRef } from "react";
import { SLIDE_WIDTH } from "@wafflebase/slides";

import { CommentComposer } from "@/components/comments/components/CommentComposer";
import { CommentSheet } from "@/components/comments/components/CommentSheet";
import { commentsMessages } from "@/components/comments/messages";
import { usePhoneViewport } from "@/hooks/use-phone-viewport";
import { cn } from "@/lib/utils";
import { slidesMessages } from "../slides.messages";
import { useSlidesComments } from "./slides-comments-context";

const PIN_SIZE = 28;

interface Pin {
  key: string;
  /** On the slide; the slide as a whole is pinned in its top-left corner. */
  point?: { x: number; y: number };
  /** How many pins on the same point come before it. */
  stacked: number;
}

/**
 * The comment pins of `slideId` and the composer of a new thread, laid over a
 * box the size of the slide: every position is a share of that box, so zoom and
 * resize need no work here. The layer lets the pointer through to the editor
 * everywhere but on a pin. On a phone the composer is a `CommentSheet`, where
 * the open thread's panel is a bottom sheet too, and only its pin is here.
 */
export function SlidesCommentLayer({ slideId }: { slideId: string | undefined }) {
  const comments = useSlidesComments();
  const phone = usePhoneViewport();
  const activePinRef = useRef<HTMLButtonElement>(null);
  const activeThreadId = comments?.activeThreadId;

  // Bring the open thread's pin into view on a zoomed slide.
  useEffect(() => {
    if (!activeThreadId) return;
    activePinRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeThreadId, slideId]);

  if (!comments || !slideId) return null;
  const { places, pending, slideHeight } = comments;
  const msg = slidesMessages();

  const taken = new Map<string, number>();
  const pin = (key: string, point: Pin["point"]): Pin => {
    const spot = point ? `${Math.round(point.x)},${Math.round(point.y)}` : "slide";
    const stacked = taken.get(spot) ?? 0;
    taken.set(spot, stacked + 1);
    return { key, point, stacked };
  };
  const left = (x: number) => `${(x / SLIDE_WIDTH) * 100}%`;
  const top = (y: number) => `${(y / slideHeight) * 100}%`;
  const pinStyle = ({ point, stacked }: Pin) => ({
    width: PIN_SIZE,
    height: PIN_SIZE,
    left: left(point?.x ?? 0),
    top: top(point?.y ?? 0),
    // The tip, bottom left, sits on the point.
    transform: `translate(${stacked * PIN_SIZE}px, ${point ? "-100%" : "0"})`,
  });
  const inside = (p: { x: number; y: number }) =>
    p.x >= 0 && p.x <= SLIDE_WIDTH && p.y >= 0 && p.y <= slideHeight;

  const shown = comments.threads.flatMap((thread) => {
    const place = places.get(thread.id);
    const active = thread.id === activeThreadId;
    if (thread.anchor.slideId !== slideId || !place) return [];
    if (thread.resolved && !active) return [];
    return [{ thread, active, orphan: place.orphan, pin: pin(thread.id, place.point) }];
  });
  const draft = pending?.slideId === slideId ? pending : null;
  const draftPoint =
    draft?.x !== undefined && draft.y !== undefined
      ? { x: draft.x, y: draft.y }
      : undefined;
  const draftPin = draft && pin("pending", draftPoint);
  // The composer opens towards the middle of the slide.
  const anchorAt = draftPoint ?? { x: 0, y: 0 };
  const fromRight = anchorAt.x > SLIDE_WIDTH / 2;
  const fromBottom = anchorAt.y > slideHeight / 2;
  const composer = (
    <CommentComposer
      submitLabel={commentsMessages().comment}
      autoFocus
      members={comments.members}
      onCancel={comments.cancelComment}
      onSubmit={comments.submitComment}
    />
  );

  return (
    <div className="pointer-events-none absolute inset-0 z-10" data-slides-comments="">
      {shown.map(({ thread, active, orphan, pin }) => (
        <button
          key={pin.key}
          ref={active && (!pin.point || inside(pin.point)) ? activePinRef : undefined}
          type="button"
          data-slides-comment-pin=""
          aria-label={msg.commentPin(thread.comments.length, orphan)}
          className={cn(
            PIN_CLASS,
            "focus-ring pointer-events-auto cursor-pointer pointer-coarse:after:absolute pointer-coarse:after:-inset-2",
            active
              ? "bg-primary text-primary-foreground"
              : "bg-background text-foreground",
            orphan && "opacity-70",
          )}
          style={pinStyle(pin)}
          onClick={() => comments.openThread(thread)}
        >
          {thread.comments.length}
        </button>
      ))}
      {draftPin && (
        <>
          <span
            aria-hidden="true"
            className={cn(PIN_CLASS, "bg-primary text-primary-foreground")}
            style={pinStyle(draftPin)}
          >
            +
          </span>
          {phone ? (
            <CommentSheet
              label={commentsMessages().panel.add}
              onClose={comments.cancelComment}
            >
              {composer}
            </CommentSheet>
          ) : (
            <div
              role="dialog"
              aria-label={commentsMessages().panel.add}
              // The slide around it takes no text selection and no browser menu.
              onContextMenu={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute z-20 w-72 select-text max-w-[90%] rounded-md border bg-background p-3 shadow-lg"
              style={{
                ...(fromRight
                  ? { right: `max(8px, ${left(SLIDE_WIDTH - anchorAt.x)})` }
                  : { left: `max(8px, ${left(anchorAt.x)})` }),
                ...(fromBottom
                  ? { bottom: `calc(${top(slideHeight - anchorAt.y)} + ${PIN_SIZE + 6}px)` }
                  : { top: `calc(${top(anchorAt.y)} + ${draftPoint ? 6 : PIN_SIZE + 6}px)` }),
              }}
            >
              {composer}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const PIN_CLASS =
  "absolute flex items-center justify-center rounded-full rounded-bl-none border-2 border-white text-xs font-semibold shadow-md ring-1 ring-black/25 transition-colors";
