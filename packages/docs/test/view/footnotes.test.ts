import { describe, expect, it } from 'vitest';
import { emptyFootnote, footnoteReference } from '../../src/model/footnotes.js';
import { createBlock, createTableBlock, DEFAULT_PAGE_SETUP, type Block, type Document, type Footnote } from '../../src/model/types.js';
import { serializeMarkdown } from '../../src/serialize/markdown.js';
import { serializeText } from '../../src/serialize/text.js';
import { docsLayoutOptions, rowNotes } from '../../src/view/footnote-area.js';
import { bodyPageSetup } from '../../src/view/header-footer-layout.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { paginateLayout } from '../../src/view/pagination.js';
import { contentWidths } from '../../src/view/section-setup.js';
import { stubMeasurer } from './_stub-measurer.js';

const measurer = stubMeasurer(10);
const LINE = 20;
/** Lines of 20 px a page of 864 px holds. */
const FULL = 43;

/** A paragraph of `count` lines, with a reference at the end of the text of each note in `notes`. */
const para = (text: string, notes: string[] = [], style: Partial<Block['style']> = {}): Block => ({
  ...createBlock('paragraph'),
  inlines: [{ text, style: {} }, ...notes.map(footnoteReference)],
  style: { ...createBlock('paragraph').style, lineHeightPt: 15, marginTop: 0, marginBottom: 0, authoredMarginTop: true, authoredMarginBottom: true, ...style },
});
const lines = (count: number) => Array.from({ length: count }, () => para('a'));
const note = (id: string, count: number): Footnote => ({ id, blocks: lines(count) });
const table = (rows: Block[][]): Block => {
  const block = createTableBlock(rows.length, 1);
  rows.forEach((blocks, r) => { block.tableData!.rows[r].cells[0].blocks = blocks; });
  return block;
};

function lay(doc: Document, options?: Parameters<typeof paginateLayout>[2]) {
  const { layout } = computeLayout(
    doc.blocks, measurer, contentWidths(doc.blocks, DEFAULT_PAGE_SETUP), undefined, undefined, undefined, undefined, docsLayoutOptions(doc));
  return { layout, paginated: paginateLayout(layout, bodyPageSetup(doc, DEFAULT_PAGE_SETUP, measurer, DOCS_LAYOUT_OPTIONS), options) };
}
/** Per page: how many lines, and `id:lines` of each of its notes. */
const shape = (doc: Document) => lay(doc).paginated.pages.map(({ lines: own, notes }) => [
  own.length, ...(notes?.notes ?? []).map(({ id, from, to }) => `${id}:${(to - from) / LINE}`)]);

describe('the number of a footnote', () => {
  const label = (doc: Document) => lay(doc).layout.blocks.flatMap((lb) =>
    (lb.layoutTable ? lb.layoutTable.cells.flat().flatMap((cell) => cell.lines) : lb.lines)
      .flatMap(({ runs }) => runs.flatMap((run) => (run.inline.style.footnote ? [run.label] : []))));

  it('goes by the order in the text, tables included', () => {
    const doc = { blocks: [para('a', ['x', 'y']), table([[para('b', ['z'])]]), para('c', ['x', 'w'])], footnotes: { notes: [], suffix: ')' as const } };
    expect(label(doc)).toEqual(['1)', '2)', '3)', '1)', '4)']);
  });

  it('is as wide as it is drawn, and one place for the caret', () => {
    const doc = { blocks: [...Array.from({ length: 9 }, (_, i) => para('a', [`n${i}`])), para('a', ['last'])] };
    const [, run] = lay(doc).layout.blocks[9].lines[0].runs;
    expect(run).toMatchObject({ text: '*', label: '10', width: 20, charOffsets: [20] });
  });

  it('stays with the word before it', () => {
    // 62 places on a line of 624 px: the word is 61, so the number no longer fits.
    const word = 'b'.repeat(30);
    const doc = { blocks: [para(`${'a'.repeat(31)} ${word}`, ['x'])], footnotes: { notes: [], suffix: ')' as const } };
    const [first, second] = lay(doc).layout.blocks[0].lines;
    expect(first.runs.map((r) => r.text).join('').trim()).toBe('a'.repeat(31));
    expect(second.runs.map((r) => r.label ?? r.text)).toEqual([word, '1)']);
  });

  it('keeps its width behind a word longer than its line, also in text too long for one line', () => {
    const last = (style: Partial<Block['style']>) => {
      const doc = { blocks: [para('b'.repeat(130), ['x'], style)], footnotes: { notes: [], suffix: ')' as const } };
      return lay(doc).layout.blocks[0].lines.at(-1)!.runs.at(-1);
    };
    expect(last({ hangulWidths: true })).toMatchObject({ label: '1)', width: 20, charOffsets: [20] });
    expect(last({ hangulWidths: true, oneLine: true })).toMatchObject({ label: '1)', width: 20 });
    expect(last({ oneLine: true })).toMatchObject({ label: '1)', width: 20 });
  });

  it('leaves what an older client typed into the run of a reference', () => {
    const typed = (text: string): Document => ({ blocks: [{ ...para(''), inlines: [{ text, style: { superscript: true, footnote: 'x' } }] }], footnotes: { notes: [note('x', 1)] } });
    const drawn = (doc: Document) => lay(doc).layout.blocks[0].lines.flatMap(({ runs }) => runs.map((run) => [run.label ?? run.text, run.charStart, run.charEnd, !!run.inline.style.superscript]));
    expect(drawn(typed('on * and'))).toEqual([['on ', 0, 3, false], ['1', 3, 4, true], [' ', 4, 5, false], ['and', 5, 8, false]]);
    expect(serializeText(typed('on * and'))).toBe('on 1 and\n1 a');
    expect(serializeMarkdown(typed('on * and'))).toContain('on [^1] and');
    // The rest of a run that was parted, without its reference.
    expect(serializeText(typed('and'))).toBe('and');
  });

  it('is counted again in a block that did not change itself', () => {
    const second = para('b', ['y']);
    const run = (blocks: Block[], cache?: ReturnType<typeof computeLayout>['cache']) =>
      computeLayout(blocks, measurer, 624, new Set(), cache, undefined, undefined, docsLayoutOptions({ blocks }));
    const { cache } = run([para('a'), second]);
    const { layout } = run([para('a', ['x']), second], cache);
    expect(layout.blocks[1].lines[0].runs[1].label).toBe('2');
  });
});

describe('footnotes on their page', () => {
  it('take their room from the text, at the bottom of the page', () => {
    const doc: Document = { blocks: [para('a', ['x']), ...lines(60)], footnotes: { notes: [note('x', 3)], spaceAbove: 10, spaceBelow: 10 } };
    // 864 - 80 = 784 px, 39 lines.
    expect(shape(doc)).toEqual([[39, 'x:3'], [22]]);
    const { notes } = lay(doc).paginated.pages[0];
    expect(notes!.lineY).toBe(96 + 784 + 10);
    expect(notes!.notes[0].y).toBe(96 + 804);
  });

  it('moves a line to the next page along with its note', () => {
    const doc: Document = { blocks: [...lines(FULL - 1), para('a', ['x']), para('a')], footnotes: { notes: [note('x', 2)] } };
    expect(shape(doc)).toEqual([[FULL - 1], [2, 'x:2']]);
  });

  it('goes on to the next page when no page has room for it, and past the end of the text', () => {
    const doc: Document = { blocks: [...lines(10), para('a', ['x'])], footnotes: { notes: [note('x', 100)], spaceAbove: 0, spaceBelow: 4 } };
    // At most three quarters of a page: 648 px, 32 lines.
    expect(shape(doc)).toEqual([[11, 'x:32'], [0, 'x:32'], [0, 'x:32'], [0, 'x:4']]);
  });

  it('leaves a page to the notes when a line has no room beside them', () => {
    const tall: Block = { ...para('a'), style: { ...para('a').style, lineHeightPt: 450 } };
    const doc: Document = { blocks: [...lines(30), para('a', ['x']), tall], footnotes: { notes: [note('x', 50)], spaceAbove: 0, spaceBelow: 0 } };
    const { pages } = lay(doc).paginated;
    expect(pages.map((page) => page.lines.length)).toEqual([31, 0, 1]);
  });

  it('puts the note of a table row on the page of that part of the row', () => {
    const cell = [...lines(39), para('a', ['x']), ...lines(20), para('a', ['y'])];
    const doc: Document = { blocks: [table([cell])], footnotes: { notes: [note('x', 4), note('y', 1)] } };
    const { layout, paginated } = lay(doc);
    const { layoutTable, block } = layout.blocks[0];
    const at = (id: string) => paginated.pages.findIndex(({ notes }) => notes?.notes.some((n) => n.id === id));
    const part = (id: string) => paginated.pages.findIndex(({ lines: [pl] }) => rowNotes(
      layoutTable!, block.tableData, 0, pl.rowSplitOffset, (pl.rowSplitOffset ?? 0) + (pl.rowSplitHeight ?? 1e6)).includes(id));
    expect([at('x'), at('y')]).toEqual([part('x'), part('y')]);
    expect(at('x')).toBe(1);
  });

  it('keeps a heading with the line after it and the note of that line', () => {
    const doc: Document = { blocks: [...lines(FULL - 3), para('h', [], { keepNext: true }), para('a', ['x'])], footnotes: { notes: [note('x', 3)] } };
    expect(shape(doc)).toEqual([[FULL - 3], [2, 'x:3']]);
  });

  it('shows a reference to a note that is not there as an empty one, and no note without a reference', () => {
    const doc: Document = { blocks: [para('a', ['x'])], footnotes: { notes: [note('y', 1)] } };
    expect(lay(doc).paginated.pages[0].notes!.notes.map(({ id, layout }) => [id, layout.blocks[0].block.id])).toEqual([['x', emptyFootnote('x').blocks[0].id]]);
  });

  it('come after the text of a view without pages', () => {
    const doc: Document = { blocks: [para('a', ['x']), ...lines(80)], footnotes: { notes: [note('x', 2)], spaceAbove: 0, spaceBelow: 0 } };
    const { pages: [page] } = lay(doc, { continuous: true }).paginated;
    expect(page.notes!.notes[0].y).toBe(96 + 81 * LINE);
    expect(page.height).toBe(96 * 2 + 83 * LINE);
  });

  it('shows all of a note that goes on in a section with the paper turned', () => {
    const words = Array.from({ length: 900 }, (_, i) => `w${String(i).padStart(4, '0')}`);
    for (const [first, then] of [['portrait', 'landscape'], ['landscape', 'portrait']] as const) {
      const doc: Document = {
        blocks: [para('a', ['x'], { pageOrientation: first }), para('b', [], { pageOrientation: then })],
        footnotes: { notes: [{ id: 'x', blocks: [para(words.join(' '))] }] },
      };
      const parts = lay(doc).paginated.pages.flatMap(({ notes }) => notes?.notes ?? []).map(({ layout, from, to }) => layout.blocks[0].lines
        .filter((line) => line.y >= from - 0.1 && line.y + line.height <= to + 0.1).flatMap((line) => line.runs.map((run) => run.text)).join('').trim().split(' '));
      expect(parts.length).toBeGreaterThan(1);
      expect([...new Set(parts.flat())]).toEqual(words);
      // Of the line the page before ended in, some may come again.
      expect(parts.flat().length - words.length).toBeLessThan(25);
    }
  });

  it('keeps the note of a merged cell when lines after its table go to the next page', () => {
    for (const between of [16, 17, 18]) {
      const block = createTableBlock(2, 2);
      const { rows } = block.tableData!;
      Object.assign(rows[0].cells[0], { rowSpan: 2, blocks: [...lines(59), para('m', ['x'])] });
      Object.assign(rows[1].cells[0], { colSpan: 0 });
      rows[0].cells[1].blocks = lines(50);
      rows[1].cells[1].blocks = lines(10);
      const kept = { ...para('b '.repeat(31 * 3)), style: { ...para('').style, widowControl: true } };
      kept.inlines.push(footnoteReference('y'), { text: ' b'.repeat(45), style: {} });
      const doc: Document = { blocks: [block, ...lines(between), kept], footnotes: { notes: [note('x', 1), note('y', 1)] } };
      expect(shape(doc).flatMap((page) => page.slice(1)), `${between}`).toEqual(['x:1', 'y:1']);
    }
  });

  it('shows a note once when a later reference to it goes to the next page', () => {
    for (let between = 36; between < 42; between++) {
      const again: Block = { ...para('b '.repeat(31 * 3)), style: { ...para('').style, widowControl: true } };
      again.inlines.push(footnoteReference('x'), { text: ' b'.repeat(45), style: {} });
      const doc: Document = { blocks: [para('a', ['x']), ...lines(FULL - 3 + between), again], footnotes: { notes: [note('x', 1)] } };
      expect(shape(doc).flatMap((page) => page.slice(1)), `${between}`).toEqual(['x:1']);
    }
  });

  it('parts a table in a note between its rows, and a row no page can hold', () => {
    const inNote = (rows: Block[][]): Document => ({ blocks: [para('a', ['x'])], footnotes: { notes: [{ id: 'x', blocks: [para('n'), table(rows)] }] } });
    for (const doc of [inNote(Array.from({ length: 60 }, () => [para('c')])), inNote([lines(100)])]) {
      const { pages } = lay(doc).paginated;
      let shown = 0;
      for (const page of pages) {
        for (const { y, from, to } of page.notes?.notes ?? []) {
          expect(from).toBeCloseTo(shown);
          expect(y + from).toBeGreaterThanOrEqual(96);
          expect(y + to).toBeLessThanOrEqual(page.height - 96 + 0.1);
          shown = to;
        }
      }
      const { layout } = pages.flatMap(({ notes }) => notes?.notes ?? [])[0];
      expect(shown).toBeCloseTo(layout.blocks[1].y + layout.blocks[1].layoutTable!.totalHeight);
    }
  });

  it('do not part a table or a row that stays in one piece', () => {
    const together = table(Array.from({ length: 24 }, (_, i) => [para('c', i === 0 ? ['x'] : [])]));
    together.tableData!.keepTogether = true;
    expect(shape({ blocks: [...lines(5), together], footnotes: { notes: [note('x', 14)] } })[0][0]).toBe(5 + 24);

    const whole = table([[...lines(41), para('z', ['x'])]]);
    whole.tableData!.rows[0].cantSplit = true;
    const { pages } = lay({ blocks: [whole], footnotes: { notes: [note('x', 1)] } }).paginated;
    expect(pages.flatMap((page) => page.lines.map((line) => line.rowSplitHeight))).toEqual([undefined]);
    expect(pages.flatMap(({ notes }) => notes?.notes.map(({ id }) => id) ?? [])).toEqual(['x']);
  });

  it('count a note two references of a line share once', () => {
    const at = (notes: string[]) => shape({ blocks: [...lines(30), para('a', notes), ...lines(3)], footnotes: { notes: [note('x', 8)] } });
    expect(at(['x', 'x'])).toEqual(at(['x']));
  });

  it('never overlap the text, lose a line, or come before their reference', () => {
    let seed = 7;
    const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    for (let round = 0; round < 150; round++) {
      const notes: Footnote[] = [];
      const some = (): string[] => {
        if (random(6) > 0) return [];
        notes.push(note(`n${notes.length}`, 1 + (random(8) === 0 ? random(90) : random(6))));
        return [notes[notes.length - 1].id];
      };
      const text = () => para('a '.repeat(1 + random(200)), some(), {
        keepNext: random(5) === 0, widowControl: random(2) === 0, keepLines: random(8) === 0,
        ...(random(30) === 0 && { pageOrientation: random(2) ? 'landscape' : 'portrait' }),
      });
      const blocks = Array.from({ length: 5 + random(50) }, () => {
        if (random(25) === 0) return createBlock('page-break');
        if (random(6) > 0) return text();
        const block = table(Array.from({ length: 1 + random(5) }, () => Array.from({ length: 1 + random(6) }, text)));
        block.tableData!.cellLayout = ([undefined, 'hwp', 'word'] as const)[random(3)];
        if (random(4) === 0) block.tableData!.keepTogether = true;
        return block;
      });
      const doc: Document = { blocks, footnotes: { notes } };
      const { layout, paginated: { pages } } = lay(doc);
      const shown = new Map<string, number>();
      const cited = new Map<string, number>();
      const placed = new Set<string>();
      for (const page of pages) {
        const { margins } = page;
        const bottom = page.notes?.lineY ?? page.height - (margins ?? DEFAULT_PAGE_SETUP.margins).bottom;
        for (const pl of page.lines) {
          const { block, layoutTable } = layout.blocks[pl.blockIndex];
          placed.add(`${pl.blockIndex},${pl.lineIndex}`);
          const ids = layoutTable
            ? rowNotes(layoutTable, block.tableData, pl.lineIndex, pl.rowSplitOffset, (pl.rowSplitOffset ?? 0) + (pl.rowSplitHeight ?? Infinity))
            : pl.line.runs.flatMap(({ inline }) => inline.style.footnote ?? []);
          for (const id of ids) cited.set(id, page.pageIndex);
          // The marker of a page break takes no room.
          if (page.notes && block.type !== 'page-break') expect(pl.y + (pl.rowSplitHeight ?? pl.line.height), `round ${round}`).toBeLessThanOrEqual(bottom + 0.1);
        }
        for (const { id, from, to, y, layout: own } of page.notes?.notes ?? []) {
          expect(from).toBeCloseTo(shown.get(id) ?? 0);
          expect(cited.get(id), `round ${round} ${id}`).toBeLessThanOrEqual(page.pageIndex);
          expect(y + to).toBeLessThanOrEqual(page.height - (margins ?? DEFAULT_PAGE_SETUP.margins).bottom + 0.1);
          shown.set(id, to);
          expect(to).toBeLessThanOrEqual(own.totalHeight + 0.1);
        }
      }
      expect(placed.size).toBe(layout.blocks.reduce((sum, lb) => sum + (lb.layoutTable?.rowHeights.length ?? lb.lines.length), 0));
      expect([...shown].sort()).toEqual(notes.map(({ id, blocks: own }) => [id, own.length * LINE]).sort());
    }
    // 150 documents: 2 s here, 10 s on a CI runner that measures coverage.
  }, 30_000);
});
