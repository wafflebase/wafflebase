import type { CellStyle } from '../model/core/types';
import type { RangeStylePatch } from '../model/worksheet/range-styles';
import type { Worksheet } from '../model/workbook/worksheet-document';
import { resolveWorksheetCellStyle } from '../model/workbook/worksheet-grid';

const NoCellStyle: CellStyle = {};

/**
 * Resolves cell styles for an export that walks rows from top to bottom.
 *
 * `resolveWorksheetCellStyle` tests every range patch for every cell, which an
 * imported workbook (thousands of patches) cannot afford over a whole sheet.
 * This hands it only the patches that reach the current row, in their stored
 * order, so precedence stays the model's.
 */
export class RowStyleResolver {
  private readonly byStart: Array<{ patch: RangeStylePatch; order: number }>;
  private next = 0;
  private active: Array<{ patch: RangeStylePatch; order: number }> = [];
  private patches: RangeStylePatch[] = [];

  constructor(private readonly ws: Worksheet) {
    this.byStart = (ws.rangeStyles ?? [])
      .map((patch, order) => ({ patch, order }))
      .sort((a, b) => a.patch.range[0].r - b.patch.range[0].r);
  }

  /** Move to `row`, which must not be above the previous one. */
  enter(row: number): RangeStylePatch[] {
    const kept = this.active.filter(({ patch }) => patch.range[1].r >= row);
    let changed = kept.length !== this.active.length;
    while (
      this.next < this.byStart.length &&
      this.byStart[this.next].patch.range[0].r <= row
    ) {
      const entry = this.byStart[this.next++];
      if (entry.patch.range[1].r < row) continue;
      kept.push(entry);
      changed = true;
    }
    if (changed) {
      kept.sort((a, b) => a.order - b.order);
      this.active = kept;
      this.patches = kept.map(({ patch }) => patch);
    }
    return this.patches;
  }

  /** The style the grid shows at `col` of the row entered last. */
  at(row: number, col: number, own?: CellStyle): CellStyle {
    return (
      resolveWorksheetCellStyle(
        { ...this.styleLayers, rangeStyles: this.patches },
        { r: row, c: col },
        own ?? NoCellStyle,
      ) ?? NoCellStyle
    );
  }

  private get styleLayers() {
    const { sheetStyle, colStyles, rowStyles } = this.ws;
    return { sheetStyle, colStyles, rowStyles };
  }
}
