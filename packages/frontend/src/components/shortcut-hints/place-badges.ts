import type { HintTarget } from "./collect-hints";

/** Must match the keycap's `h-5`. */
const BADGE_HEIGHT = 20;
const EDGE = 4;
/** How far a badge tucks over its element's edge, so it reads as attached. */
const OVERLAP = 6;

export type PlacedBadge = { label: string; left: number; top: number };

/** A badge's width, estimated from its label so placement needs no layout pass. */
function badgeWidth(label: string): number {
  return Math.max(BADGE_HEIGHT, label.length * 7 + 12);
}

/**
 * Where each badge goes: centred under its element, tucked over the bottom
 * edge. A badge that would overlap one already placed tries above the
 * element instead, and stays below if that overlaps too. Clamped to the
 * viewport.
 */
export function placeBadges(
  targets: ReadonlyArray<HintTarget>,
  viewport: { width: number; height: number },
): PlacedBadge[] {
  const placed: Array<PlacedBadge & { width: number }> = [];
  const clamp = (v: number, max: number) => Math.min(Math.max(v, EDGE), Math.max(EDGE, max));
  const overlaps = (left: number, top: number, width: number) =>
    placed.some(
      (p) =>
        left < p.left + p.width &&
        p.left < left + width &&
        top < p.top + BADGE_HEIGHT &&
        p.top < top + BADGE_HEIGHT,
    );

  for (const { label, rect } of targets) {
    const width = badgeWidth(label);
    const left = clamp(
      rect.left + rect.width / 2 - width / 2,
      viewport.width - width - EDGE,
    );
    const maxTop = viewport.height - BADGE_HEIGHT - EDGE;
    const below = clamp(rect.top + rect.height - OVERLAP, maxTop);
    const above = clamp(rect.top - BADGE_HEIGHT + OVERLAP, maxTop);
    const top =
      overlaps(left, below, width) && !overlaps(left, above, width) ? above : below;
    placed.push({ label, left, top, width });
  }
  return placed.map(({ label, left, top }) => ({ label, left, top }));
}
