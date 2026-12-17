import type { CategoryEntry } from "../slides/shape-picker-helpers";
import { boardMessages } from "./messages";

/**
 * The shapes the board's Shape picker opens on (FigJam / Miro offer about
 * a dozen). The full OOXML catalogue the Slides picker shows (70-odd
 * shapes in eight groups) is one "More shapes…" click further in.
 *
 * Labels are whiteboard words, not OOXML ones: a `wedgeRoundRectCallout`
 * is a speech bubble and a `can` a cylinder. Every `kind` is an entry of
 * `SHAPE_PICKER_CATEGORIES` (pinned by `board-shapes.test.ts`), so the
 * curated list can never offer a shape the full picker does not.
 */
const BOARD_SHAPE_KINDS = [
  "rect",
  "roundRect",
  "ellipse",
  "diamond",
  "triangle",
  "parallelogram",
  "rightArrow",
  "leftRightArrow",
  "star5",
  "wedgeRoundRectCallout",
  "can",
  "hexagon",
] as const;

/** The curated shapes, labelled in the UI language. */
export function boardShapes(): CategoryEntry[] {
  const labels = boardMessages().shapes;
  return BOARD_SHAPE_KINDS.map((kind) => ({ kind, label: labels[kind] }));
}
