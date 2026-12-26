import type { SheetChart } from "@/types/worksheet";
import { yorkiePlain } from "@/app/board/rituals/yorkie-plain";

/** How far a copy of a chart stands off from it, in px. */
const DUPLICATE_OFFSET = 16;

/**
 * A copy of `chart` to be stored as `id`. A plain one: the document would
 * store a proxy, or one nested in the copy, as a string.
 */
export function duplicateChart(chart: SheetChart, id: string): SheetChart {
  const copy = yorkiePlain<SheetChart>(chart)!;
  return {
    ...copy,
    id,
    offsetX: copy.offsetX + DUPLICATE_OFFSET,
    offsetY: copy.offsetY + DUPLICATE_OFFSET,
  };
}
