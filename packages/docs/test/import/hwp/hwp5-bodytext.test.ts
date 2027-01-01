import { describe, expect, it } from 'vitest';
import { parseSection } from '../../../src/import/hwp/hwp5/bodytext.js';
import { decodeParaText } from '../../../src/import/hwp/hwp5/para-text.js';
import { buildRecordTree, parseRecords } from '../../../src/import/hwp/hwp5/records.js';
import { hyperlinkHref } from '../../../src/import/hwp/hwp5/fields.js';
import type { HwpInline, HwpPicture, HwpShape, HwpTable } from '../../../src/import/hwp/ir.js';
import {
  TAG,
  W,
  commonAttr,
  encodeTree,
  ctrl,
  fieldCtrl,
  listHeader,
  makeCtx,
  para,
  paraTextData,
  pictureRecord,
  rec,
  shapeComponent,
  toTree,
  type RecSpec,
} from './helpers/hwp5-body-builder.js';

function decode(specs: RecSpec[], ctx = makeCtx()) {
  return { section: parseSection(toTree(specs, ctx), ctx), ctx };
}

function onlyControl(inlines: HwpInline[]) {
  const c = inlines.find((i) => i.kind === 'control');
  if (!c || c.kind !== 'control') throw new Error('no control');
  return c.control;
}

const EXT = (code: number, id: string) => ({ ctrl: code, id });

describe('decodeParaText', () => {
  it('maps char controls and keeps raw-unit positions', () => {
    const tokens = decodeParaText(
      paraTextData(['ab', { ctrl: 9 }, 'c', { ctrl: 10 }, 'd', { ctrl: 30 }, 'e', { ctrl: 31 }, { ctrl: 24 }]),
    );
    expect(tokens).toEqual([
      { kind: 'text', pos: 0, text: 'ab' },
      { kind: 'tab', pos: 2 },
      { kind: 'text', pos: 10, text: 'c' },
      { kind: 'lineBreak', pos: 11 },
      { kind: 'text', pos: 12, text: 'd\u00a0e\u2007-' },
    ]);
  });

  it('reports extended controls with their id and tolerates truncation', () => {
    const data = paraTextData(['x', EXT(11, 'tbl '), 'y']);
    expect(decodeParaText(data)).toEqual([
      { kind: 'text', pos: 0, text: 'x' },
      { kind: 'ext', pos: 1, code: 11, ctrlId: 'tbl ' },
      { kind: 'text', pos: 9, text: 'y' },
    ]);
    // Cut in the middle of the 8-unit control.
    expect(() => decodeParaText(data.subarray(0, 7))).not.toThrow();
    expect(decodeParaText(data.subarray(0, 3))).toEqual([{ kind: 'text', pos: 0, text: 'x' }]);
  });

  it('keeps surrogate pairs and replaces lone surrogates', () => {
    const w = new W().u16(0xd83d).u16(0xde00).u16(0xdc00).u16(0x41);
    expect(decodeParaText(w.done())).toEqual([{ kind: 'text', pos: 0, text: '\u{1F600}\ufffdA' }]);
  });
});

describe('parseSection paragraphs', () => {
  it('splits runs at char-shape positions counted in raw units incl. controls', () => {
    // "ab" [tab 8 units] "cd" → c at unit 10, d at 11.
    const { section } = decode([
      para(['ab', { ctrl: 9 }, 'cd'], { paraShapeId: 3, styleId: 2, charShapes: [[0, 5], [1, 6], [11, 7]] }),
    ]);
    const p = section.paragraphs[0];
    expect(p.paraShapeId).toBe(3);
    expect(p.styleId).toBe(2);
    expect(p.inlines).toEqual([
      { kind: 'text', charShapeId: 5, text: 'a' },
      { kind: 'text', charShapeId: 6, text: 'b' },
      { kind: 'tab' },
      { kind: 'text', charShapeId: 6, text: 'c' },
      { kind: 'text', charShapeId: 7, text: 'd' },
    ]);
  });

  it('keeps the char shape of the paragraph mark, which is the last one', () => {
    const { section } = decode([para(['ab'], { charShapes: [[0, 5], [2, 6]] })]);
    expect(section.paragraphs[0].markCharShapeId).toBe(6);
  });

  it('takes the shape of a tab before any text from its place', () => {
    const { section } = decode([para([{ ctrl: 9 }, 'ab'], { charShapes: [[0, 5], [8, 6]] }), para(['ab'], { charShapes: [[0, 5]] })]);
    expect(section.paragraphs.map((p) => p.charShapeId)).toEqual([5, undefined]);
  });

  it('takes it from there behind a control with another shape, too', () => {
    const table = ctrl('tbl ', commonAttr({ width: 2000, height: 1000 }).done(), [tableRecord(1, 1, 0), cellHeader({ col: 0, row: 0 }), para(['x'])]);
    const { section } = decode([para([EXT(11, 'tbl '), { ctrl: 9 }, 'ab'], { charShapes: [[0, 5], [8, 6], [16, 7]], controls: [table] })]);
    expect(section.paragraphs[0].charShapeId).toBe(6);
  });

  it('reads that a page does not start with empty lines', () => {
    const of = (flags: number) => decode([para([EXT(2, 'secd')], { controls: [ctrl('secd', new W().u32(flags).zeros(20).done())] })]).section;
    expect(of(1 << 19).hideEmptyAtPageTop).toBe(true);
    expect(of(0)).not.toHaveProperty('hideEmptyAtPageTop');
  });

  it('decodes line breaks, nbsp and empty paragraphs', () => {
    const { section } = decode([para(['a', { ctrl: 10 }, 'b', { ctrl: 30 }, 'c']), para([])]);
    expect(section.paragraphs[0].inlines).toEqual([
      { kind: 'text', charShapeId: 0, text: 'a' },
      { kind: 'lineBreak' },
      { kind: 'text', charShapeId: 0, text: 'b\u00a0c' },
    ]);
    expect(section.paragraphs[1].inlines).toEqual([]);
  });

  it("keeps an empty paragraph's char shape (spacer lines are sized by it)", () => {
    const { section } = decode([para([], { charShapes: [[0, 4]] }), para(['x'], { charShapes: [[0, 4]] })]);
    expect(section.paragraphs[0].charShapeId).toBe(4);
    // A paragraph with text carries its shape on the runs only.
    expect(section.paragraphs[1].charShapeId).toBeUndefined();
  });

  it('maps page and column break bits; section break is implied', () => {
    const { section } = decode([
      para(['a'], { breakType: 0x04 }),
      para(['b'], { breakType: 0x08 }),
      para(['c'], { breakType: 0x01 }),
    ]);
    expect(section.paragraphs.map((p) => p.breakBefore)).toEqual(['page', 'column', undefined]);
  });

  it('puts hyperlink hrefs on enclosed runs and drops other fields to text', () => {
    const ctx = makeCtx();
    const { section } = decode(
      [
        para(
          [
            'go ',
            EXT(3, '%hlk'),
            'here',
            { ctrl: 4, id: '%hlk' },
            ' and ',
            EXT(3, '%clk'),
            'fill',
            { ctrl: 4, id: '%clk' },
          ],
          { controls: [fieldCtrl('%hlk', 'https\\://example.com/a;1;0;0;'), fieldCtrl('%clk', 'Clickhere:set:0:')] },
        ),
      ],
      ctx,
    );
    expect(section.paragraphs[0].inlines).toEqual([
      { kind: 'text', charShapeId: 0, text: 'go ' },
      { kind: 'text', charShapeId: 0, text: 'here', href: 'https://example.com/a' },
      { kind: 'text', charShapeId: 0, text: ' and fill' },
    ]);
    expect(ctx.report.fieldsDropped).toBe(1);
  });

  it('leaves out the hint of a field nobody filled, which Hangul does not print', () => {
    const command = 'Clickhere:set:46:Direction:wstring:5:이름 적기 HelpState:wstring:0:  ';
    const read = (text: string, attributes: number) => {
      const { section } = decode([
        para(['성명: ', EXT(3, '%clk'), text, { ctrl: 4, id: '%clk' }, '.'], { controls: [fieldCtrl('%clk', command, attributes)] }),
      ]);
      return section.paragraphs[0].inlines.map((i) => (i.kind === 'text' ? i.text : i.kind)).join('');
    };
    expect(read('이름 적기', 1)).toBe('성명: .');
    // Bit 15: someone typed it, be it the same.
    expect(read('이름 적기', 0x8001)).toBe('성명: 이름 적기.');
    expect(read('홍길동', 1)).toBe('성명: 홍길동.');
  });

  it('carries a hyperlink across paragraphs of the same list', () => {
    const { section } = decode([
      para(['a', EXT(3, '%hlk'), 'b'], { controls: [fieldCtrl('%hlk', 'http://x.org;1;0;0;')] }),
      para(['c', { ctrl: 4, id: '%hlk' }, 'd']),
    ]);
    expect(section.paragraphs[1].inlines).toEqual([
      { kind: 'text', charShapeId: 0, text: 'c', href: 'http://x.org' },
      { kind: 'text', charShapeId: 0, text: 'd' },
    ]);
  });
});

describe('where Hangul laid a paragraph out', () => {
  const lined = (...lines: [number, number][]) => {
    const w = new W();
    for (const [top, height] of lines) w.u32(0).i32(top).i32(height).zeros(24);
    const p = para(['x']);
    p.children!.push(rec(TAG.PARA_LINE_SEG, w.done()));
    return decode([p]).section.paragraphs[0].laidOutBottom;
  };

  it('ends with the text of its last line', () => {
    expect(lined([100, 1000], [1700, 1200])).toBe(2900);
  });

  it('starts with its first line, and is as wide as the narrowest', () => {
    const w = new W();
    for (const [top, left, width] of [[100, 0, 48000], [1700, 300, 31000]]) {
      w.u32(0).i32(top).i32(1000).zeros(12).i32(left).i32(width).u32(0);
    }
    const p = para(['x']);
    p.children!.push(rec(TAG.PARA_LINE_SEG, w.done()));
    expect(decode([p]).section.paragraphs[0].laidOut).toEqual({ top: 100, count: 2, left: 300, width: 31000 });
  });

  it('has the height of each line and the gap below it next to a table only', () => {
    const w = new W();
    for (const [top, height, gap] of [[0, 5000, 600], [5600, 1000, -300]]) w.u32(0).i32(top).i32(height).zeros(8).i32(gap).i32(0).i32(48000).u32(0);
    const table = ctrl('tbl ', commonAttr({ width: 2000, height: 1000 }).done(), [tableRecord(1, 1, 0), cellHeader({ col: 0, row: 0 }), para(['x'])]);
    const [beside, alone] = [para([EXT(11, 'tbl ')], { controls: [table] }), para(['x'])].map((p) => {
      p.children!.push(rec(TAG.PARA_LINE_SEG, w.done()));
      return decode([p]).section.paragraphs[0].laidOut;
    });
    expect(beside!.sizes).toEqual([[0, 5000, 600], [5600, 1000, -300]]);
    expect(alone).not.toHaveProperty('sizes');
  });

  it('is not known without lines, or over a page end', () => {
    expect(lined()).toBeUndefined();
    expect(lined([90000, 1000], [0, 1000])).toBeUndefined();
    expect(lined([0, 0])).toBeUndefined();
  });

  it('is not known when the record is cut within a line', () => {
    const w = new W();
    for (const top of [0, 1000]) w.u32(0).i32(top).i32(600).zeros(24);
    const p = para(['x']);
    p.children!.push(rec(TAG.PARA_LINE_SEG, w.done().slice(0, 50)));
    expect(decode([p]).section.paragraphs[0].laidOutBottom).toBeUndefined();
  });
});

describe('hyperlinkHref', () => {
  it('parses URLs, bookmarks and rejects script targets', () => {
    expect(hyperlinkHref('http\\://a.b/c\\;d;1;0;0;')).toBe('http://a.b/c;d');
    expect(hyperlinkHref('?Intro;0;0;0;')).toBe('#Intro');
    expect(hyperlinkHref('javascript\\:alert(1);1;0;0;')).toBeUndefined();
    expect(hyperlinkHref('')).toBeUndefined();
  });
});

describe('parseSection section controls', () => {
  const pageDef = new W()
    .u32(59528)
    .u32(84188)
    .u32(8504)
    .u32(8505)
    .u32(5668)
    .u32(4252)
    .u32(4251)
    .u32(4250)
    .u32(10)
    .u32(1)
    .done();

  it('reads page def, columns, page number position, header and footer', () => {
    const header = ctrl('head', new W().u32(0).done(), [listHeader(1), para(['Head'])]);
    const footer = ctrl('foot', new W().u32(2).done(), [
      listHeader(1),
      para(['p', EXT(18, 'atno')], { charShapes: [[0, 4]], controls: [ctrl('atno', new W().u32(0).u16(1).done())] }),
    ]);
    const { section } = decode([
      para([EXT(2, 'secd'), EXT(2, 'cold'), EXT(21, 'pgnp'), EXT(16, 'head'), EXT(16, 'foot'), 'Body'], {
        controls: [
          ctrl('secd', new W().zeros(24).done(), [rec(TAG.PAGE_DEF, pageDef)]),
          ctrl('cold', new W().u16(2 << 2).done()),
          ctrl('pgnp', new W().u32(5 << 8).u16(0).u16(0).u16(0).u16(0x2d).done()),
          header,
          footer,
        ],
      }),
    ]);
    expect(section.pageDef).toEqual({
      width: 59528,
      height: 84188,
      landscape: true,
      marginLeft: 8504,
      marginRight: 8505,
      marginTop: 5668,
      marginBottom: 4252,
      marginHeader: 4251,
      marginFooter: 4250,
      marginGutter: 10,
    });
    expect(section.columnCount).toBe(2);
    expect(section.pageNumberPosition).toBe('bottom');
    expect(section.pageNumberAlign).toBe('center');
    expect(section.pageNumberDecoration).toEqual({ dash: '-' });
    expect(section.headers).toEqual([
      { kind: 'header', apply: 'both', paragraphs: [{ paraShapeId: 0, styleId: 0, markCharShapeId: 0, inlines: [{ kind: 'text', charShapeId: 0, text: 'Head' }] }] },
    ]);
    expect(section.footers[0].apply).toBe('odd');
    expect(section.footers[0].paragraphs[0].inlines).toEqual([
      { kind: 'text', charShapeId: 4, text: 'p' },
      { kind: 'pageNumber', charShapeId: 4 },
    ]);
    expect(section.paragraphs[0].inlines).toEqual([{ kind: 'text', charShapeId: 0, text: 'Body' }]);
  });

  describe('master pages', () => {
    /** 바탕쪽 LIST_HEADER: common prefix + text width/height, refs, ext flags (표 139). */
    const masterList = (width: number, height: number, ext = 0) =>
      listHeader(1, 0, new W().u32(width).u32(height).u8(0).u8(0).u16(ext).done());
    const secd = (flags: number, lists: RecSpec[]) =>
      para([EXT(2, 'secd'), 'Body'], {
        controls: [ctrl('secd', new W().u32(flags).zeros(20).done(), [rec(TAG.PAGE_DEF, pageDef), ...lists])],
      });
    const textOf = (inlines: HwpInline[]) => inlines.map((i) => (i.kind === 'text' ? i.text : '')).join('');

    it('reads master pages under secd, kinds from section-def bits 29–31', () => {
      const flags = ((1 << 29) | (1 << 31)) >>> 0; // both + odd
      const { section } = decode([
        secd(flags, [masterList(48190, 70018), para(['All pages']), masterList(48190, 70018), para(['Odd pages'])]),
      ]);
      expect(section.masterPages?.map((m) => [m.apply, textOf(m.paragraphs[0].inlines), m.pageSpecific])).toEqual([
        ['both', 'All pages', undefined],
        ['odd', 'Odd pages', undefined],
      ]);
      expect(section.paragraphs[0].inlines).toEqual([{ kind: 'text', charShapeId: 0, text: 'Body' }]);
    });

    it('labels an even+odd section in bit order: the even list is stored first', () => {
      // Hangul 12.30 saves even+odd as 0xc0000000 with the even list first
      // (rhwp `master_page_apply_to` tests); the fallback order differs.
      const flags = ((1 << 30) | (1 << 31)) >>> 0;
      const { section } = decode([
        secd(flags, [masterList(100, 100), para(['Even pages']), masterList(100, 100), para(['Odd pages'])]),
      ]);
      expect(section.masterPages?.map((m) => [m.apply, textOf(m.paragraphs[0].inlines)])).toEqual([
        ['even', 'Even pages'],
        ['odd', 'Odd pages'],
      ]);
    });

    it('keeps at most maxMasterPages lists and counts the rest as dropped', () => {
      const ctx = makeCtx();
      ctx.limits.maxMasterPages = 2;
      const lists = ['A', 'B', 'C', 'D'].flatMap((t) => [masterList(100, 100), para([t])]);
      const { section } = decode([secd(0, lists)], ctx);
      expect(section.masterPages?.map((m) => textOf(m.paragraphs[0].inlines))).toEqual(['A', 'B']);
      expect(ctx.report.masterPagesDropped).toBe(2);
    });

    it('skips 0×0 lists, falls back to stored order and marks page-bound ones', () => {
      const { section } = decode([
        secd(0, [
          masterList(0, 0),
          para(['not a master page']),
          masterList(100, 100),
          para(['Base']),
          masterList(100, 100, 3),
          para(['Last page']),
        ]),
      ]);
      expect(section.masterPages?.map((m) => [m.apply, textOf(m.paragraphs[0].inlines), m.pageSpecific])).toEqual([
        ['both', 'Base', undefined],
        ['odd', 'Last page', true],
      ]);
    });

    it('leaves masterPages unset when the section has none', () => {
      const { section } = decode([secd(0, [])]);
      expect(section.masterPages).toBeUndefined();
    });
  });

  it('decodes footnotes and equations', () => {
    const { section } = decode([
      para(['a', EXT(17, 'fn  '), EXT(11, 'eqed')], {
        controls: [
          ctrl('fn  ', new W().u32(1).done(), [listHeader(1), para(['note'])]),
          ctrl('eqed', commonAttr({ treatAsChar: true, width: 100, height: 50 }).done(), [
            rec(TAG.EQEDIT, new W().u32(0).str('{a} over {b}').u32(1000).done()),
          ]),
        ],
      }),
    ]);
    const [, fn, eq] = section.paragraphs[0].inlines;
    expect(fn).toEqual({
      kind: 'control',
      control: { kind: 'footnote', paragraphs: [{ paraShapeId: 0, styleId: 0, markCharShapeId: 0, inlines: [{ kind: 'text', charShapeId: 0, text: 'note' }] }] },
    });
    expect(eq).toEqual({
      kind: 'control',
      control: { kind: 'equation', script: '{a} over {b}', width: 100, height: 50, placement: 'inline' },
    });
  });

  it('silently skips bookmarks and reports unknown content controls', () => {
    const ctx = makeCtx();
    const { section } = decode(
      [
        para(['a', EXT(22, 'bokm'), EXT(11, 'zzzz')], {
          controls: [ctrl('bokm', new W().str('mark').done()), ctrl('zzzz', new Uint8Array(), [listHeader(1), para(['x'])])],
        }),
      ],
      ctx,
    );
    expect(section.paragraphs[0].inlines).toEqual([
      { kind: 'text', charShapeId: 0, text: 'a' },
      { kind: 'control', control: { kind: 'unsupported', name: 'zzzz' } },
    ]);
    expect(ctx.report.unknownControls).toBe(1);
  });
});

function cellHeader(o: {
  col: number;
  row: number;
  colSpan?: number;
  rowSpan?: number;
  borderFill?: number;
  vAlign?: number;
  /** "안 여백 지정": use the cell's own padding (default on). */
  ownMargin?: boolean;
  lineWrap?: number;
  height?: number;
}): RecSpec {
  const extra = new W()
    .u16(o.col)
    .u16(o.row)
    .u16(o.colSpan ?? 1)
    .u16(o.rowSpan ?? 1)
    .u32(1000)
    .u32((o.height ?? 500) >>> 0)
    .i16(1)
    .i16(2)
    .i16(3)
    .i16(4)
    .u16(o.borderFill ?? 0)
    .done();
  return listHeader(1, ((o.vAlign ?? 0) << 21) | ((o.lineWrap ?? 0) << 19), extra, o.ownMargin === false ? 0 : 1);
}

function tableRecord(rows: number, cols: number, borderFill: number, attr = 0, zones?: number[][]): RecSpec {
  const w = new W().u32(attr).u16(rows).u16(cols).i16(0).i16(10).i16(20).i16(30).i16(40);
  for (let i = 0; i < rows; i++) w.u16(cols);
  w.u16(borderFill);
  if (zones) {
    w.u16(zones.length);
    for (const zone of zones) for (const v of zone) w.u16(v);
  }
  return rec(TAG.TABLE, w.done());
}

describe('parseSection table grid bounds', () => {
  const tableOf = (rows: number, cols: number, cells: RecSpec[]) =>
    ctrl('tbl ', commonAttr({ width: 2000, height: 1000 }).done(), [tableRecord(rows, cols, 0), ...cells]);

  it('does not trust a declared size beyond the stored cells', () => {
    const tbl = tableOf(60000, 60000, [cellHeader({ col: 0, row: 0 }), para(['x'])]);
    const { section } = decode([para([EXT(11, 'tbl ')], { controls: [tbl] })]);
    const table = onlyControl(section.paragraphs[0].inlines) as HwpTable;
    expect([table.rowCount, table.colCount]).toEqual([1, 1]);
  });

  it('takes a height below 0 for none', () => {
    const tbl = tableOf(1, 1, [cellHeader({ col: 0, row: 0, height: -1359 }), para(['x'])]);
    const { section } = decode([para([EXT(11, 'tbl ')], { controls: [tbl] })]);
    expect((onlyControl(section.paragraphs[0].inlines) as HwpTable).cells[0].height).toBe(0);
  });

  it('reads which cells keep their text on one line', () => {
    const tbl = tableOf(1, 3, [0, 1, 2].flatMap((lineWrap) => [cellHeader({ col: lineWrap, row: 0, lineWrap, vAlign: 1 }), para(['x'])]));
    const { section } = decode([para([EXT(11, 'tbl ')], { controls: [tbl] })]);
    const table = onlyControl(section.paragraphs[0].inlines) as HwpTable;
    expect(table.cells.map((c) => [c.oneLine, c.verticalAlign])).toEqual([[undefined, 'middle'], [true, 'middle'], [undefined, 'middle']]);
  });

  it('rejects a grid that a far-away cell span would blow up', () => {
    const tbl = tableOf(1, 1, [cellHeader({ col: 3000, row: 3000 }), para(['x'])]);
    expect(() => decode([para([EXT(11, 'tbl ')], { controls: [tbl] })])).toThrow(
      expect.objectContaining({ code: 'limit' }),
    );
  });
});

describe('parseSection header rows', () => {
  it('repeats the title cells of a table that repeats them', () => {
    const repeats = (attr: number) => {
      const title = cellHeader({ col: 0, row: 0 });
      title.data[6] |= 4;
      const tbl = ctrl('tbl ', commonAttr({ width: 2000, height: 1000 }).done(), [
        tableRecord(2, 1, 0, attr), title, para(['head']), cellHeader({ col: 0, row: 1 }), para(['x']),
      ]);
      const { section } = decode([para([EXT(11, 'tbl ')], { controls: [tbl] })]);
      return (onlyControl(section.paragraphs[0].inlines) as HwpTable).cells.map((c) => c.repeats);
    };
    expect(repeats(4)).toEqual([true, undefined]);
    expect(repeats(0)).toEqual([undefined, undefined]);
  });
});

describe('parseSection hidden page parts', () => {
  it('gives them to the paragraph of the body, from a table too', () => {
    const hide = (bits: number) => ctrl('pghd', new W().u32(bits).done());
    const tbl = ctrl('tbl ', commonAttr({ width: 2000, height: 1000 }).done(), [
      tableRecord(1, 1, 0), cellHeader({ col: 0, row: 0 }), para([EXT(21, 'pghd')], { controls: [hide(0x22)] }),
    ]);
    const { section, ctx } = decode([
      para([EXT(21, 'pghd'), 'a'], { controls: [hide(0x01)] }), para(['b']), para([EXT(11, 'tbl ')], { controls: [tbl] }),
    ]);
    expect(section.paragraphs.map((p) => p.hides)).toEqual([{ header: true }, undefined, { footer: true, pageNumber: true }]);
    expect(ctx.report.hasNotices()).toBe(false);
  });

  it('reads those of the first page of a section', () => {
    const { section } = decode([para([EXT(2, 'secd')], { controls: [ctrl('secd', new W().u32(0x21).zeros(20).done())] })]);
    expect(section.hidesFirst).toEqual({ header: true, pageNumber: true });
  });
});

describe('parseSection cell zones', () => {
  const zonesOf = (zones?: number[][], record = (r: RecSpec) => r) => {
    const tbl = ctrl('tbl ', commonAttr({ width: 2000, height: 1000 }).done(), [
      record(tableRecord(1, 1, 0, 0, zones)), cellHeader({ col: 0, row: 0 }), para(['x']),
    ]);
    const { section } = decode([para([EXT(11, 'tbl ')], { controls: [tbl] })]);
    return (onlyControl(section.paragraphs[0].inlines) as HwpTable).zones;
  };

  it('reads the range and border fill of each', () => {
    expect(zonesOf([[1, 2, 3, 4, 5], [0, 0, 1, 1, 0]])).toEqual([
      { startRow: 1, startCol: 2, endRow: 3, endCol: 4, borderFillId: 4 },
    ]);
    expect(zonesOf()).toBeUndefined();
    expect(zonesOf([])).toBeUndefined();
  });

  it('stops where the record ends', () => {
    const cut = zonesOf([[1, 2, 3, 4, 5], [1, 2, 3, 4, 5]], (r) => ({ ...r, data: r.data.slice(0, -4) }));
    expect(cut).toHaveLength(1);
  });
});

describe('parseSection table page-break policy', () => {
  it('decodes attribute bits 0–1', () => {
    const policyOf = (attr: number) => {
      const tbl = ctrl('tbl ', commonAttr({ width: 2000, height: 1000 }).done(), [
        tableRecord(1, 1, 0, attr),
        cellHeader({ col: 0, row: 0 }),
        para(['x']),
      ]);
      const { section } = decode([para([EXT(11, 'tbl ')], { controls: [tbl] })]);
      return (onlyControl(section.paragraphs[0].inlines) as HwpTable).pageBreak;
    };
    expect(policyOf(0)).toBe('none');
    expect(policyOf(1)).toBe('cell');
    // The sample's 0x04000006: higher bits (repeat header, …) are ignored.
    expect(policyOf(0x04000006)).toBe('split');
  });
});

describe('parseSection table cell padding', () => {
  it('uses the table default padding unless the cell sets its own', () => {
    const tbl = ctrl('tbl ', commonAttr({ width: 2000, height: 1000 }).done(), [
      tableRecord(1, 2, 0),
      cellHeader({ col: 0, row: 0 }),
      para(['own']),
      cellHeader({ col: 1, row: 0, ownMargin: false }),
      para(['table']),
    ]);
    const { section } = decode([para([EXT(11, 'tbl ')], { controls: [tbl] })]);
    const table = onlyControl(section.paragraphs[0].inlines) as HwpTable;
    expect(table.cells[0].padding).toEqual([1, 2, 3, 4]);
    expect(table.cells[1].padding).toEqual([10, 20, 30, 40]);
  });
});

describe('parseSection tables', () => {
  it('notes hidden controls beside a table, but not the section and column definitions', () => {
    const tbl = () => ctrl('tbl ', commonAttr({ treatAsChar: true }).done(), [tableRecord(1, 1, 0), cellHeader({ col: 0, row: 0 }), para(['x'])]);
    const mark = () => ctrl('bokm', new W().done());
    const of = (texts: Parameters<typeof para>[0], controls: RecSpec[]) =>
      onlyControl(decode([para(texts, { controls })]).section.paragraphs[0].inlines) as HwpTable;
    const [T, B] = [EXT(11, 'tbl '), EXT(22, 'bokm')];
    expect(of([B, T], [mark(), tbl()]).hiddenBefore).toBe(true);
    expect(of([T, B], [tbl(), mark()])).toMatchObject({ hiddenAfter: true });
    const secd = of([EXT(2, 'secd'), T], [ctrl('secd', new W().zeros(24).done()), tbl()]);
    expect(secd).not.toHaveProperty('hiddenBefore');
  });

  it('decodes cells with spans, nested tables and a caption', () => {
    const inner = ctrl('tbl ', commonAttr({ treatAsChar: true }).done(), [
      tableRecord(1, 1, 0),
      cellHeader({ col: 0, row: 0 }),
      para(['inner']),
    ]);
    const outer = ctrl('tbl ', commonAttr({ width: 2000, height: 1000, attr: (2 << 3) | (2 << 8), horzOffset: 700, vertOffset: 300, outerMargin: [140, 283, 150, 300] }).done(), [
      listHeader(1, 0, new W().u32(2).u32(0).i16(850).u32(0).done()),
      para(['Caption']),
      tableRecord(2, 2, 3),
      cellHeader({ col: 0, row: 0, colSpan: 2, borderFill: 2, vAlign: 1 }),
      para(['A']),
      para(['A2']),
      cellHeader({ col: 0, row: 1, vAlign: 2 }),
      para(['B', EXT(11, 'tbl ')], { controls: [inner] }),
      cellHeader({ col: 1, row: 1 }),
      para(['C']),
    ]);
    const { section } = decode([para([EXT(11, 'tbl ')], { controls: [outer] })]);
    const table = onlyControl(section.paragraphs[0].inlines) as HwpTable;
    expect(table.kind).toBe('table');
    expect(table.rowCount).toBe(2);
    expect(table.colCount).toBe(2);
    expect(table.borderFillId).toBe(2);
    expect(table.placement).toBe('floating');
    expect(table.position).toMatchObject({ horzRelTo: 'column', horzAlign: 'left', horzOffset: 700, vertRelTo: 'para', vertOffset: 300 });
    expect(table.outerMargin).toEqual([140, 283, 150, 300]);
    expect(table.width).toBe(2000);
    expect(table.caption?.[0].inlines).toEqual([{ kind: 'text', charShapeId: 0, text: 'Caption' }]);
    expect(table).toMatchObject({ captionSide: 'top', captionGap: 850 });
    expect(table.cells).toHaveLength(3);
    expect(table.cells[0]).toMatchObject({
      row: 0,
      col: 0,
      colSpan: 2,
      rowSpan: 1,
      width: 1000,
      height: 500,
      borderFillId: 1,
      verticalAlign: 'middle',
      padding: [1, 2, 3, 4],
    });
    expect(table.cells[0].paragraphs).toHaveLength(2);
    expect(table.cells[1].verticalAlign).toBe('bottom');
    expect(table.cells[1].borderFillId).toBeUndefined();
    const nested = onlyControl(table.cells[1].paragraphs[0].inlines) as HwpTable;
    expect(nested.placement).toBe('inline');
    expect(nested.position).toBeUndefined();
    expect(nested.cells[0].paragraphs[0].inlines).toEqual([{ kind: 'text', charShapeId: 0, text: 'inner' }]);
  });

  it('enforces the cell cap and the nesting cap', () => {
    const ctx = makeCtx();
    ctx.limits.maxTableCells = 1;
    const t = ctrl('tbl ', commonAttr().done(), [
      tableRecord(1, 2, 0),
      cellHeader({ col: 0, row: 0 }),
      para(['a']),
      cellHeader({ col: 1, row: 0 }),
      para(['b']),
    ]);
    expect(() => decode([para([EXT(11, 'tbl ')], { controls: [t] })], ctx)).toThrow(/too many cells/);

    let nested: RecSpec = para(['deep']);
    for (let i = 0; i < 20; i++) {
      nested = para([EXT(11, 'tbl ')], {
        controls: [ctrl('tbl ', commonAttr().done(), [tableRecord(1, 1, 0), cellHeader({ col: 0, row: 0 }), nested])],
      });
    }
    expect(() => decode([nested])).toThrow(/Nesting too deep/);
  });
});

describe('parseSection drawing objects', () => {
  it('decodes a picture with crop, alt text and caption', () => {
    const gso = ctrl('gso ', commonAttr({ treatAsChar: true, width: 3000, height: 2000, description: 'logo\r\nsmall' }).done(), [
      listHeader(1, 0, new W().u32(3).u32(0).i16(0).u32(0).done()),
      para(['Figure']),
      rec(TAG.SHAPE_COMPONENT, shapeComponent('$pic', { ow: 1000, oh: 800 }), [
        rec(TAG.SHAPE_COMPONENT_PICTURE, pictureRecord(2, [100, 0, 1000, 600])),
      ]),
    ]);
    const { section } = decode([para([EXT(11, 'gso ')], { controls: [gso] })]);
    const pic = onlyControl(section.paragraphs[0].inlines) as HwpPicture;
    expect(pic).toMatchObject({ kind: 'picture', binDataId: '2', width: 3000, height: 2000, placement: 'inline', alt: 'logo\nsmall' });
    expect(pic.crop).toEqual({ left: 0.1, top: 0, right: 0, bottom: 0.25 });
    expect(pic.caption?.[0].inlines).toEqual([{ kind: 'text', charShapeId: 0, text: 'Figure' }]);
  });

  it('reads the angle of a turned picture', () => {
    const shape = new W().id('$pic').id('$pic').i32(0).i32(0).u16(0).u16(1).u32(1000).u32(800).u32(1000).u32(800).u32(0).i16(90).i32(0).i32(0).done();
    const gso = ctrl('gso ', commonAttr({ width: 800, height: 1000 }).done(), [
      rec(TAG.SHAPE_COMPONENT, shape, [rec(TAG.SHAPE_COMPONENT_PICTURE, pictureRecord(1))]),
    ]);
    const { section } = decode([para([EXT(11, 'gso ')], { controls: [gso] })]);
    expect(onlyControl(section.paragraphs[0].inlines)).toMatchObject({ width: 800, height: 1000, rotation: 90 });
  });

  it('keeps the raw crop rect when its space does not match the original size', () => {
    const gso = ctrl('gso ', commonAttr({ width: 10, height: 10 }).done(), [
      rec(TAG.SHAPE_COMPONENT, shapeComponent('$pic', { ow: 11400, oh: 7620 }), [
        rec(TAG.SHAPE_COMPONENT_PICTURE, pictureRecord(1, [0, 0, 8580, 5700])),
      ]),
    ]);
    const { section } = decode([para([EXT(11, 'gso ')], { controls: [gso] })]);
    const pic = onlyControl(section.paragraphs[0].inlines) as HwpPicture;
    expect(pic.crop).toBeUndefined();
    // Placed against the decoded image's pixels at import instead.
    expect(pic.cropRect).toEqual({ left: 0, top: 0, right: 8580, bottom: 5700 });
    expect(pic.placement).toBe('floating');
  });

  it('decodes shapes with text boxes and containers', () => {
    const rect = ctrl('gso ', commonAttr({ width: 500, height: 400 }).done(), [
      rec(TAG.SHAPE_COMPONENT, shapeComponent('$rec'), [
        listHeader(1),
        para(['boxed']),
        rec(TAG.SHAPE_COMPONENT_RECTANGLE, new W().u8(0).zeros(32).done()),
      ]),
    ]);
    const group = ctrl('gso ', commonAttr({ width: 900, height: 900 }).done(), [
      rec(TAG.SHAPE_COMPONENT, shapeComponent('$con'), [
        rec(TAG.SHAPE_COMPONENT_CONTAINER, new W().u16(2).done()),
        rec(TAG.SHAPE_COMPONENT, shapeComponent('$ell', { cw: 100, ch: 50 }, false), [
          rec(TAG.SHAPE_COMPONENT_ELLIPSE, new Uint8Array(20)),
        ]),
        rec(TAG.SHAPE_COMPONENT, shapeComponent('$pic', { cw: 70, ch: 60 }, false), [
          rec(TAG.SHAPE_COMPONENT_PICTURE, pictureRecord(5)),
        ]),
      ]),
    ]);
    const { section } = decode([para([EXT(11, 'gso '), EXT(11, 'gso ')], { controls: [rect, group] })]);
    const [a, b] = section.paragraphs[0].inlines.map((i) => (i.kind === 'control' ? i.control : null)) as HwpShape[];
    expect(a).toMatchObject({ kind: 'shape', shapeType: 'rect', width: 500, height: 400, placement: 'floating' });
    expect(a.textParagraphs?.[0].inlines).toEqual([{ kind: 'text', charShapeId: 0, text: 'boxed' }]);
    expect(b.shapeType).toBe('container');
    expect(b.children).toEqual([
      { kind: 'shape', shapeType: 'ellipse', width: 100, height: 50, placement: 'floating', offset: [0, 0] },
      { kind: 'picture', binDataId: '5', width: 70, height: 60, placement: 'floating', offset: [0, 0] },
    ]);
  });

  it('decodes a floating text box position and frame', () => {
    // vertRelTo paper (0), vertAlign top; horzRelTo page (1 << 8), horzAlign
    // right (2 << 10), kept on the page (1 << 13), text above and below
    // (1 << 21); offsets are signed.
    const attr = (1 << 8) | (2 << 10) | (1 << 13) | (1 << 21);
    const margins = new W().i16(141).i16(283).i16(510).i16(-1).done();
    const box = ctrl('gso ', commonAttr({ attr, width: 20160, height: 3166, vertOffset: 2477, horzOffset: -300 }).done(), [
      rec(TAG.SHAPE_COMPONENT, shapeComponent('$rec'), [
        // List attribute bit 21 here = bit 5 of the text box's u32: middle.
        listHeader(1, 1 << 21, margins),
        para(['notice']),
        rec(TAG.SHAPE_COMPONENT_RECTANGLE, new W().u8(0).zeros(32).done()),
      ]),
    ]);
    const inline = ctrl('gso ', commonAttr({ treatAsChar: true, attr, width: 10, height: 10 }).done(), [
      rec(TAG.SHAPE_COMPONENT, shapeComponent('$rec'), [rec(TAG.SHAPE_COMPONENT_RECTANGLE, new W().u8(0).zeros(32).done())]),
    ]);
    const { section } = decode([para([EXT(11, 'gso '), EXT(11, 'gso ')], { controls: [box, inline] })]);
    const [a, b] = section.paragraphs[0].inlines.map((i) => (i.kind === 'control' ? i.control : null)) as HwpShape[];
    expect(a.position).toEqual({
      horzRelTo: 'page',
      horzAlign: 'right',
      horzOffset: -300,
      vertRelTo: 'paper',
      vertAlign: 'top',
      vertOffset: 2477,
      wrap: 'topBottom',
      inPage: true,
      zOrder: 0,
    });
    expect(a.textBox).toEqual({ marginLeft: 141, marginRight: 283, marginTop: 510, marginBottom: -1, verticalAlign: 'middle' });
    // An inline object has no position.
    expect(b.position).toBeUndefined();
  });

  it('maps OLE and chart objects to unsupported with report counts', () => {
    const ctx = makeCtx();
    const ole = ctrl('gso ', commonAttr().done(), [
      rec(TAG.SHAPE_COMPONENT, shapeComponent('$ole'), [rec(TAG.SHAPE_COMPONENT_OLE, new Uint8Array(26))]),
    ]);
    const chart = ctrl('gso ', commonAttr().done(), [
      rec(TAG.SHAPE_COMPONENT, shapeComponent('$ole'), [
        rec(TAG.SHAPE_COMPONENT_OLE, new Uint8Array(26)),
        rec(TAG.CHART_DATA, new Uint8Array(4)),
      ]),
    ]);
    const { section } = decode([para([EXT(11, 'gso '), EXT(11, 'gso ')], { controls: [ole, chart] })], ctx);
    expect(section.paragraphs[0].inlines).toEqual([
      { kind: 'control', control: { kind: 'unsupported', name: 'ole' } },
      { kind: 'control', control: { kind: 'unsupported', name: 'chart' } },
    ]);
    expect(ctx.report.oleObjects).toBe(1);
    expect(ctx.report.charts).toBe(1);
  });
});

describe('parseSection robustness', () => {
  it('never throws on short or truncated records', () => {
    const specs: RecSpec[] = [
      rec(TAG.PARA_HEADER, new Uint8Array(3), [
        rec(TAG.PARA_TEXT, new Uint8Array([0x41, 0x00, 0x0b])),
        rec(TAG.PARA_CHAR_SHAPE, new Uint8Array(5)),
        rec(TAG.CTRL_HEADER, new Uint8Array(2)),
        ctrl('tbl ', new Uint8Array(3), [rec(TAG.TABLE, new Uint8Array(1)), rec(TAG.LIST_HEADER, new Uint8Array(1))]),
        ctrl('gso ', new Uint8Array(0), [rec(TAG.SHAPE_COMPONENT, new Uint8Array(2), [rec(TAG.SHAPE_COMPONENT_PICTURE, new Uint8Array(3))])]),
        ctrl('eqed', new Uint8Array(0), [rec(TAG.EQEDIT, new Uint8Array(3))]),
        ctrl('secd', new Uint8Array(0), [rec(TAG.PAGE_DEF, new Uint8Array(5))]),
      ]),
      rec(TAG.LIST_HEADER, new Uint8Array(2)),
    ];
    const ctx = makeCtx();
    const { section } = decode(specs, ctx);
    expect(section.paragraphs).toHaveLength(1);
    expect(section.paragraphs[0].inlines[0]).toEqual({ kind: 'text', charShapeId: 0, text: 'A' });
    // A stream cut mid-record still decodes what is there.
    const full = encodeTree([para(['hello'], { charShapes: [[0, 0], [3, 1]] })]);
    const cut = full.subarray(0, full.byteLength - 6);
    const c2 = makeCtx();
    const cutSection = parseSection(buildRecordTree(parseRecords(cut, c2)), c2);
    expect(cutSection.paragraphs[0].inlines).toEqual([{ kind: 'text', charShapeId: 0, text: 'hello' }]);
  });

  it('keeps controls whose control char is missing from PARA_TEXT', () => {
    const { section } = decode([
      para(['x'], { controls: [ctrl('eqed', commonAttr().done(), [rec(TAG.EQEDIT, new W().u32(0).str('a').done())])] }),
    ]);
    expect(section.paragraphs[0].inlines[1]).toMatchObject({ kind: 'control', control: { kind: 'equation', script: 'a' } });
  });
});

describe('parseSection columns in a list', () => {
  const columnsOf = (def: W) => {
    const header = ctrl('head', new W().u32(0).u32(0).done(), [
      rec(TAG.LIST_HEADER, new W().u16(1).u32(0).u16(0).done()),
      para([EXT(2, 'cold'), 'one'], { controls: [ctrl('cold', def.done())] }),
      para(['two']),
    ]);
    const { section } = decode([para([EXT(2, 'secd'), EXT(2, 'cold'), EXT(16, 'head'), 'Body'], {
      controls: [ctrl('secd', new W().zeros(24).done()), ctrl('cold', new W().u16(1 << 2).done()), header],
    })]);
    expect(section.columnCount).toBe(1);
    expect(section.paragraphs[0].columns).toBeUndefined();
    return section.headers[0].paragraphs.map((p) => p.columns);
  };

  it('reads columns of one width with the gap between them', () => {
    expect(columnsOf(new W().u16((2 << 2) | (1 << 12)).u16(2268).zeros(8))).toEqual([{ count: 2, gap: 2268 }, undefined]);
  });

  it('reads a width and a gap for each where they differ', () => {
    expect(columnsOf(new W().u16(2 << 2).u16(0).u16(10000).u16(768).u16(22000).u16(0).zeros(8))[0]).toEqual({ count: 2, gap: 0, sizes: [[10000, 768], [22000, 0]] });
  });
});
