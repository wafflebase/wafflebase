import { useState } from "react";

/** Why a message or comment is collapsed for the reader. */
export type CollapseReason = "reported" | "blocked";

/** Reported wins: it is the reader's own judgement of this one item. */
export function collapseReason(
  reported: boolean,
  blocked: boolean,
): CollapseReason | null {
  if (reported) return "reported";
  if (blocked) return "blocked";
  return null;
}

/**
 * "Show" for a collapsed item (docs/design/report-and-block.md). A reveal
 * holds only for the moderation state it was given in: once the reason
 * changes (the reader reports a message they had revealed, or unblocks and
 * blocks its author again), the item collapses again, because that change is
 * the reader asking to see less of it.
 */
export function useReveal(reason: CollapseReason | null): {
  collapsed: CollapseReason | null;
  reveal: () => void;
} {
  const [revealed, setRevealed] = useState(false);
  const [seen, setSeen] = useState(reason);
  if (seen !== reason) {
    // Adjusting state while rendering, React's documented pattern for
    // resetting on a prop change, so no frame shows the stale reveal.
    setSeen(reason);
    setRevealed(false);
  }
  return {
    collapsed: reason !== null && !(revealed && seen === reason) ? reason : null,
    reveal: () => setRevealed(true),
  };
}
