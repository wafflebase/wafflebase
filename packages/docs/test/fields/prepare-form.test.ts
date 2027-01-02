import { describe, expect, it } from 'vitest';
import type { Block, BlockStyle, Document, InlineStyle, TableCell } from '../../src/model/types.js';
import { getBlockText } from '../../src/model/types.js';
import { applyFillEdits } from '../../src/fields/fill-edits.js';
import { planFill } from '../../src/fields/plan-fill.js';
import { prepareForm } from '../../src/fields/prepare-form.js';
import { cell, counter, doc, find, gap, line, list, para, slot, table, textOf } from './_form.js';

const { measure } = counter();
const TIGHT: InlineStyle = { fontSize: 10, letterSpacing: -1, charScale: 0.9 };

const styled = (block: Block, style: Partial<BlockStyle>): Block => ({ ...block, style: { ...block.style, ...style } });
const right = (id: string, text: string): Block => styled(para(id, text), { alignment: 'right' });
/** A form of one row of the given height, in which `block` has the first cell. */
const row = (block: Block, { width = 0.5, height = 60, style = {} as TableCell['style'] } = {}): Document => {
  const form = doc(table('t', [[{ ...cell(block), style: { padding: 2, ...style } }, cell(para('other', ''))]], [width, 1 - width]));
  form.blocks[0].tableData!.rowHeights = [height];
  return form;
};

/** Left edge of each printed character of a paragraph, with the character. */
const ink = (form: Document, id: string): [string, number][] => {
  const text = textOf(form, id);
  const lines = measure(form, new Set([id])).lines.get(id)!;
  return lines.flatMap(({ start, edges }) => edges.slice(0, -1).map((x, i): [string, number] => [text[start + i], x]).filter(([char]) => char.trim() !== ''));
};
const words = (text: string): string => text.replace(/\s/g, '');

/** What holds for every form, changed or not. */
function prepared(form: Document, ...ids: string[]): Document {
  const copy = structuredClone(form);
  const { document } = prepareForm(form, measure);
  expect(form).toEqual(copy);
  expect(prepareForm(document, measure)).toEqual({ document, modifications: [] });
  const [before, after] = [measure(form), measure(document)];
  expect(after.pages).toBe(before.pages);
  after.rowHeights.forEach((height, i) => expect(height).toBeCloseTo(before.rowHeights[i], 1));
  for (const id of ids) {
    expect(words(textOf(document, id))).toBe(words(textOf(form, id)));
    const was = ink(form, id);
    ink(document, id).forEach(([char, x], i) => {
      expect(char).toBe(was[i][0]);
      expect(Math.abs(x - was[i][1])).toBeLessThan(1);
    });
  }
  return document;
}

describe('prepareForm: tab stops', () => {
  it.each([
    ['from the right', right('d', '       년            월            일'), '\t  년\t  월\t  일'],
    ['from the left', para('d', '접수          년            월            일'), '접수\t  년\t  월\t  일'],
  ])('keeps the words of a date %s in place when it is filled', (_name, block, text) => {
    const form = prepared(doc(block), 'd');
    expect(textOf(form, 'd')).toBe(text);
    // An answer written by hand, with the spaces left where they are.
    const at = [...text.matchAll(/ {2}(?=[년월일])/g)].map(({ index }) => index);
    const typed = applyFillEdits(form, [{
      block: 'd', expected: text, spans: at.map((start, i) => ({ start, end: start, text: ['2026', '12', '31'][i], fontSize: 10 })),
    }]);
    const before = new Map(ink(form, 'd'));
    for (const [char, x] of ink(typed, 'd')) if (before.has(char)) expect(x).toBeCloseTo(before.get(char)!, 0);
  });

  it.each([
    ['from the left', para('s', '신청인                                        (서명 또는 인)')],
    ['from the right', right('s', '신청인                                        (서명 또는 인)')],
  ])('keeps the seal in place behind a name, in a line %s', (_name, block) => {
    const form = prepared(doc(block), 's');
    expect(textOf(form, 's')).toMatch(/^(\s*)신청인 {1,2}\t\(서명 또는 인\)$/);
    const text = textOf(form, 's');
    const at = text.lastIndexOf('\t');
    const fields = list({ s: line('s', text.slice(0, at - 1), gap(' \t'), '(서명 또는 인)') }, [
      { id: 'name', label: '성명', type: 'text', slots: [slot('s')] },
    ]);
    const outcome = planFill(form, fields, { name: '홍길동' }, {}, measure);
    if (!outcome.ok) throw new Error(JSON.stringify(outcome.errors));
    const filled = applyFillEdits(form, outcome.plan.edits);
    expect(textOf(filled, 's')).toContain('홍길동');
    const seal = (d: Document): number => ink(d, 's').find(([char]) => char === '(')![1];
    expect(seal(filled)).toBeCloseTo(seal(form), 0);
  });

  it('puts one behind the blank of a bracket', () => {
    const form = prepared(doc(para('p', '주소                                                  (전화번호:                                   )')), 'p');
    expect(textOf(form, 'p')).toBe('주소  \t(전화번호: \t)');
    expect(find(form, 'p').style.tabStops).toHaveLength(2);
  });

  it.each([
    ['a label set wide', '성      명'],
    ['a label of two units', '일      시'],
    ['a line of plain words', '위와 같이    신청합니다'],
    ['a blank too small for its answer', '신청인 (전화번호:     )'],
    ['a label with an empty tick box', '동의 ☐'],
    ['a paragraph of two lines', `${'위와 같이 신청합니다 '.repeat(20)}       년      월      일`],
  ])('leaves %s alone', (_name, text) => {
    const form = doc(para('p', text));
    expect(prepareForm(form, measure)).toEqual({ document: form, modifications: [] });
  });

  it('leaves a label with an empty tick box alone in a high row', () => {
    const form = row(para('l', '동의 ☐'), { width: 0.1 });
    expect(textOf(prepareForm(form, measure).document, 'l')).toBe('동의 ☐');
    expect(prepareForm(form, measure).document.blocks[0].tableData!.rows[0].cells[0].blocks).toHaveLength(1);
  });

  it('leaves a line alone that is as high as the spaces at its end', () => {
    const form = doc(para('p', [
      { text: '신청일       년       월       일  ', style: { fontSize: 10 } },
      { text: '   ', style: { fontSize: 24 } },
    ]));
    expect(prepareForm(form, measure)).toEqual({ document: form, modifications: [] });
  });

  it('leaves an underlined blank alone', () => {
    const form = doc(para('p', [
      { text: '신청인', style: { fontSize: 10 } },
      { text: '                                        ', style: { fontSize: 10, underline: true } },
      { text: '(서명 또는 인)', style: { fontSize: 10 } },
    ]));
    expect(prepareForm(form, measure)).toEqual({ document: form, modifications: [] });
  });
});

describe('prepareForm: blanks', () => {
  it('gives an empty one ordinary letters, and lines that leave room for a second', () => {
    const blank = styled(para('b', [{ text: '', style: TIGHT }]), { lineHeight: 2.4 });
    const form = prepared(row(blank, { height: 45 }));
    expect(find(form, 'b').inlines[0].style).toEqual({ fontSize: 10 });
    expect(find(form, 'b').style.lineHeight).toBeLessThan(1.1);
  });

  it('leaves tight letters where a long name needs them', () => {
    const blank = para('b', [{ text: '', style: TIGHT }]);
    const form = row(blank, { width: 0.1, height: 18 });
    expect(prepareForm(form, measure).modifications).toEqual([]);
  });

  it('adds a line under a label that fills its cell, in the height the row has', () => {
    const label = styled(para('l', [{ text: '사업자등록번호(법인등록번호)', style: TIGHT }]), { lineHeight: 2.4 });
    const form = prepared(row(label, { width: 0.3, height: 45 }), 'l');
    const blocks = form.blocks[0].tableData!.rows[0].cells[0].blocks;
    expect(blocks.map(({ id }) => id)).toEqual(['l', 'la']);
    expect(getBlockText(blocks[1])).toBe('');
    expect(blocks[1].inlines[0].style).toEqual({ fontSize: 10 });
  });

  it('puts ordinary spaces behind a label with room beside it', () => {
    const form = prepared(row(para('l', [{ text: '성명', style: TIGHT }]), { height: 30 }), 'l');
    expect(textOf(form, 'l')).toBe('성명  ');
    expect(find(form, 'l').inlines.at(-1)!.style).toEqual({ fontSize: 10 });
    expect(find(form, 'l').inlines[0].style).toEqual(TIGHT);
  });

  it('leaves the cells of the office alone, and a row with no height to spare', () => {
    const label = para('l', '사업자등록번호(법인등록번호)');
    for (const form of [row(label, { width: 0.3, style: { backgroundColor: '#c0c0c0' } }), row(label, { width: 0.3, height: 18 })]) {
      const { document } = prepareForm(form, measure);
      expect(document.blocks[0].tableData!.rows[0].cells[0].blocks).toEqual([label]);
    }
  });

  it('says what it changed, with the blocks', () => {
    const form = doc(right('d', '       년      월      일'), ...row(para('b', [{ text: '', style: TIGHT }])).blocks);
    expect(prepareForm(form, measure).modifications).toEqual([
      expect.stringMatching(/^Put tab stops in place of the runs of spaces.*: d\.$/),
      expect.stringMatching(/^Gave these blanks ordinary letter spacing.*: b\.$/),
    ]);
  });
});

describe('prepareForm: what the measure does not bear out', () => {
  const DATE = '       년            월            일';
  const two = (): Document => doc(right('moves', DATE), right('stays', DATE));
  /** `measure`, with `off` applied to what it says of a form that was changed. */
  const spoiled = (form: Document, off: (is: ReturnType<typeof measure>, changed: Document) => ReturnType<typeof measure>): typeof measure => {
    const before = new Set(form.blocks.flatMap((block) => [block, ...(block.tableData?.rows.flatMap((r) => r.cells.flatMap((c) => c.blocks)) ?? [])]).map((block) => JSON.stringify(block)));
    return (changed, blocks) => {
      const is = measure(changed, blocks);
      const same = changed.blocks.every((block) => before.has(JSON.stringify(block)));
      // The form itself, and the one with a letter for each text, by which the widths are found.
      const probe = [...is.lines.values()].every((lines) => (lines[0]?.edges.length ?? 0) <= 2);
      return same || probe ? is : off(is, changed);
    };
  };

  it('takes back an edit that moves a printed word, and no other', () => {
    const form = two();
    const { document, modifications } = prepareForm(form, spoiled(form, (is, changed) => {
      if (!textOf(changed, 'moves').includes('\t')) return is;
      const lines = is.lines.get('moves')!.map((l) => ({ ...l, edges: l.edges.map((x) => x + 2) }));
      return { ...is, lines: new Map([...is.lines, ['moves', lines]]) };
    }));
    expect(textOf(document, 'moves')).toBe(DATE);
    expect(textOf(document, 'stays')).toContain('\t');
    expect(modifications).toEqual([expect.stringMatching(/: stays\.$/)]);
  });

  it('takes back what makes a row higher, the likeliest cause first', () => {
    const blank = styled(para('b', [{ text: '', style: TIGHT }]), { lineHeight: 2.4 });
    const form = row(blank, { height: 45 });
    form.blocks.unshift(right('d', DATE));
    const { document } = prepareForm(form, spoiled(form, (is, changed) => (
      find(changed, 'b').style.lineHeight === 2.4 ? is : { ...is, rowHeights: is.rowHeights.map((height) => height + 1) }
    )));
    expect(find(document, 'b')).toEqual(blank);
    expect(textOf(document, 'd')).toContain('\t');
  });

  it('changes nothing where the form would get another page', () => {
    const form = two();
    const more = spoiled(form, (is) => ({ ...is, pages: is.pages + 1 }));
    expect(prepareForm(form, more)).toEqual({ document: form, modifications: [] });
  });

  it('gives each added line an id of its own', () => {
    const label = (id: string): Block => styled(para(id, [{ text: '사업자등록번호(법인등록번호)', style: TIGHT }]), { lineHeight: 2.4 });
    const form = doc(table('t', [[cell(label('l')), cell(label('la')), cell(para('o', ''), para('laa', ''), para('laa', ''))]], [0.3, 0.3, 0.4]));
    form.blocks[0].tableData!.rowHeights = [45];
    const ids = prepareForm(form, measure).document.blocks[0].tableData!.rows[0].cells.flatMap((c) => c.blocks.map(({ id }) => id));
    expect(ids).toHaveLength(7);
    // `laa` is there twice already, and stays so.
    expect(new Set(ids).size).toBe(6);
    expect(ids.filter((id) => id === 'laa')).toHaveLength(2);
  });
});
