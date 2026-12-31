/** Word and Hangul sections whose page is not quite the document's. */
import { getEffectiveDimensions, type Block, type BlockStyle, type PageSetup } from '../model/types.js';
import { sectionSetup } from '../view/section-setup.js';

const holds = (block: Block, wanted: Block): boolean =>
  block === wanted || !!block.tableData?.rows.some((row) => row.cells.some((cell) => cell.blocks.some((b) => holds(b, wanted))));

type Mark = Pick<BlockStyle, 'pageOrientation' | 'pageTop' | 'pageBottom' | 'pageLeft' | 'pageRight'>;

function markOf({ paperSize, orientation, margins }: PageSetup): Mark {
  const { width, height } = getEffectiveDimensions({ paperSize, orientation, margins });
  return {
    pageOrientation: width > height ? 'landscape' : 'portrait',
    pageTop: margins.top, pageBottom: margins.bottom, pageLeft: margins.left, pageRight: margins.right,
  };
}

/** Whether `own` is the document's paper the other way round, with room for text on it. */
export function isTurned(own: PageSetup, document: PageSetup | undefined): boolean {
  if (!document) return false;
  const [page, other] = [getEffectiveDimensions(own), getEffectiveDimensions(document)];
  return Math.abs(page.width - page.height) >= 1
    && Math.abs(page.width - other.height) < 1 && Math.abs(page.height - other.width) < 1
    && sectionSetup({ style: markOf(own) }, document) !== undefined;
}

/**
 * The document has one page setup. A section on the same paper turned round
 * marks its first block with that and its margins
 * (`BlockStyle.pageOrientation`), one with other margins above and below only
 * with those (`pageTop`); one on a page of another size keeps the document's.
 */
export class SectionMargins {
  private readonly marks: { block: Block; mark: Mark }[] = [];
  private current: PageSetup | undefined;

  constructor(private readonly setup: PageSetup | undefined) {
    this.current = setup;
  }

  /** The page setup and the blocks of the next section, in order. */
  section(own: PageSetup, blocks: Block[]): void {
    const first = blocks.find((block) => block.type !== 'page-break');
    if (!this.setup || !this.current || !first) return;
    const [page, document] = [getEffectiveDimensions(own), getEffectiveDimensions(this.setup)];
    const turned = isTurned(own, this.setup);
    const wasTurned = isTurned(this.current, this.setup);
    const same = page.width === document.width && page.height === document.height;
    // The text of sections on the document's page is set in from its side margins.
    const { left, right } = turned ? own.margins : this.setup.margins;
    const { top, bottom } = turned || same ? own.margins : this.setup.margins;
    const next: PageSetup = { ...(turned ? own : this.setup), margins: { top, bottom, left, right } };
    const before = this.current.margins;
    const differs = (sides: ('top' | 'bottom' | 'left' | 'right')[]) =>
      sides.some((side) => Math.abs(next.margins[side] - before[side]) >= 0.5);
    if (turned !== wasTurned || (turned && differs(['left', 'right']))) {
      this.marks.push({ block: first, mark: markOf(next) });
    } else if (differs(['top', 'bottom'])) {
      this.marks.push({ block: first, mark: { pageTop: top, pageBottom: bottom } });
    } else return;
    this.current = next;
  }

  /** Mark the finished blocks of the body; the first of a section may be in a table by now. */
  mark(blocks: Block[]): void {
    let at = 0;
    for (const { block, mark } of this.marks) {
      const found = blocks.findIndex((candidate, i) => i >= at && holds(candidate, block));
      if (found < 0) continue;
      at = found;
      Object.assign(blocks[found].style, mark);
    }
  }
}
