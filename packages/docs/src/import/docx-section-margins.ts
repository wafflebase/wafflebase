/** Word sections whose top or bottom page margin differs from the document's. */
import { getEffectiveDimensions, type Block, type PageSetup } from '../model/types.js';

const holds = (block: Block, wanted: Block): boolean =>
  block === wanted || !!block.tableData?.rows.some((row) => row.cells.some((cell) => cell.blocks.some((b) => holds(b, wanted))));

/**
 * The document has one page setup. A section with other margins above and
 * below marks its first block with them (`BlockStyle.pageTop`); one on a page
 * of another size keeps the document's.
 */
export class SectionMargins {
  private readonly marks: { block: Block; pageTop: number; pageBottom: number }[] = [];
  private current: { top: number; bottom: number } | undefined;

  constructor(private readonly setup: PageSetup | undefined, private readonly read: (sectPr: Element) => PageSetup) {
    this.current = setup?.margins;
  }

  /** The blocks of the next section, in order. */
  section(sectPr: Element, blocks: Block[]): void {
    const first = blocks.find((block) => block.type !== 'page-break');
    if (!this.setup || !this.current || !first) return;
    const own = this.read(sectPr);
    const [page, document] = [getEffectiveDimensions(own), getEffectiveDimensions(this.setup)];
    const { top, bottom } = page.width === document.width && page.height === document.height ? own.margins : this.setup.margins;
    if (Math.abs(top - this.current.top) < 0.5 && Math.abs(bottom - this.current.bottom) < 0.5) return;
    this.current = { top, bottom };
    this.marks.push({ block: first, pageTop: top, pageBottom: bottom });
  }

  /** Mark the finished blocks of the body; the first of a section may be in a table by now. */
  mark(blocks: Block[]): void {
    let at = 0;
    for (const { block, pageTop, pageBottom } of this.marks) {
      const found = blocks.findIndex((candidate, i) => i >= at && holds(candidate, block));
      if (found < 0) continue;
      at = found;
      Object.assign(blocks[found].style, { pageTop, pageBottom });
    }
  }
}
