// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { readHwpx } from '../../../src/import/hwp/hwpx/index.js';
import { createHwpReadContext } from '../../../src/import/hwp/index.js';
import type {
  HwpControl,
  HwpInline,
  HwpParagraph,
  HwpPicture,
  HwpShape,
  HwpTable,
} from '../../../src/import/hwp/ir.js';
import { createHwpx, DEFAULT_CHAR_PR, para } from './helpers/hwpx-builder.js';

async function readSections(sections: string[], opts: Parameters<typeof createHwpx>[0] = {}) {
  const ctx = createHwpReadContext();
  const doc = await readHwpx(await createHwpx({ ...opts, sections }), ctx);
  return { doc, report: ctx.report };
}

function controls(p: HwpParagraph): HwpControl[] {
  return p.inlines.flatMap((i) => (i.kind === 'control' ? [i.control] : []));
}

function text(ps: HwpParagraph[]): string {
  return ps.map((p) => p.inlines.map((i) => (i.kind === 'text' ? i.text : '')).join('')).join('\n');
}

const POS_INLINE = '<hp:pos treatAsChar="1" vertRelTo="PARA" horzRelTo="PARA"/>';
const POS_FLOAT = '<hp:pos treatAsChar="0" vertRelTo="PARA" horzRelTo="PARA"/>';

function run(inner: string, charPr = 0): string {
  return `<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="${charPr}">${inner}</hp:run></hp:p>`;
}

function subList(...paras: string[]): string {
  return `<hp:subList vertAlign="TOP">${paras.join('')}</hp:subList>`;
}

describe('readHwpx section: paragraphs and text', () => {
  it('reads runs, char shapes, breaks and merges adjacent text', async () => {
    const charPrs = `${DEFAULT_CHAR_PR}<hh:charPr id="1" height="1200"><hh:bold/></hh:charPr>`;
    const { doc } = await readSections(
      [
        `<hp:p paraPrIDRef="0" styleIDRef="0" pageBreak="1"><hp:run charPrIDRef="0"><hp:t>Hello </hp:t><hp:t>there</hp:t></hp:run><hp:run charPrIDRef="1"><hp:t>Bold</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0"/></hp:linesegarray></hp:p>` +
          `<hp:p paraPrIDRef="0" styleIDRef="0" columnBreak="1"><hp:run charPrIDRef="99"><hp:t>missing ref</hp:t></hp:run></hp:p>`,
      ],
      { header: { charPrs } },
    );
    const [p1, p2] = doc.sections[0].paragraphs;
    expect(p1.breakBefore).toBe('page');
    expect(p1.inlines).toEqual([
      { kind: 'text', charShapeId: 0, text: 'Hello there' },
      { kind: 'text', charShapeId: 1, text: 'Bold' },
    ]);
    expect(p2.breakBefore).toBe('column');
    expect(p2.inlines[0]).toMatchObject({ charShapeId: 0, text: 'missing ref' });
  });

  it('expands inline tab / line break / special spaces and skips markers', async () => {
    const { doc } = await readSections([
      run(
        '<hp:t>a<hp:tab width="100" leader="0" type="1"/>b<hp:lineBreak/>c<hp:nbSpace/>d<hp:fwSpace/>e<hp:hyphen/>f<hp:markpenBegin color="#FFFF00"/>g<hp:markpenEnd/><hp:titleMark ignore="1"/></hp:t>' +
          '<hp:t>x\ty</hp:t><hp:lineBreak/>',
      ),
    ]);
    const kinds = doc.sections[0].paragraphs[0].inlines.map((i: HwpInline) => (i.kind === 'text' ? i.text : i.kind));
    expect(kinds).toEqual(['a', 'tab', 'b', 'lineBreak', 'c\u00a0d\u2007e-fgx', 'tab', 'y', 'lineBreak']);
  });

  it('reads where the lines of a paragraph were', async () => {
    const lined = (lines: string) =>
      `<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>x</hp:t></hp:run><hp:linesegarray>${lines}</hp:linesegarray></hp:p>`;
    const { doc } = await readSections([
      lined('<hp:lineseg vertpos="100" vertsize="1000" horzpos="0" horzsize="48000"/><hp:lineseg vertpos="1700" vertsize="1200" horzpos="300" horzsize="31000"/>')
      + lined('<hp:lineseg vertpos="90000" vertsize="1000"/><hp:lineseg vertpos="0" vertsize="1000"/>'),
    ]);
    const [whole, cut] = doc.sections[0].paragraphs;
    expect(whole.laidOutBottom).toBe(2900);
    expect(whole.laidOut).toEqual({ top: 100, count: 2, left: 300, width: 31000 });
    expect(cut).not.toHaveProperty('laidOutBottom');
  });

  it('matches elements by local name regardless of prefix', async () => {
    const { doc } = await readSections([
      `<ns1:p xmlns:ns1="http://www.hancom.co.kr/hwpml/2011/paragraph" paraPrIDRef="0" styleIDRef="0"><ns1:run charPrIDRef="0"><ns1:t>prefixed</ns1:t></ns1:run></ns1:p>`,
    ]);
    expect(text(doc.sections[0].paragraphs)).toBe('prefixed');
  });

  it('takes the shape of a tab before any text from its own run', async () => {
    const charPrs = `${DEFAULT_CHAR_PR}<hh:charPr id="1" height="2400"/>`;
    const { doc } = await readSections(
      ['<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"/><hp:run charPrIDRef="1"><hp:t><hp:tab width="4000"/>x</hp:t></hp:run></hp:p>'],
      { header: { charPrs } },
    );
    expect(doc.sections[0].paragraphs[0].charShapeId).toBe(1);
  });

  it("keeps an empty paragraph's char shape (spacer lines are sized by it)", async () => {
    const charPrs = `${DEFAULT_CHAR_PR}<hh:charPr id="1" height="100"/>`;
    const { doc } = await readSections(
      [`<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="1"/></hp:p>` + run('<hp:t>x</hp:t>', 1)],
      { header: { charPrs } },
    );
    const [empty, full] = doc.sections[0].paragraphs;
    expect(empty.inlines).toEqual([]);
    expect(empty.charShapeId).toBe(1);
    // A paragraph with text carries its shape on the runs only.
    expect(full.charShapeId).toBeUndefined();
  });

  it('reads compose and dutmal text', async () => {
    const { doc } = await readSections([
      run('<hp:compose composeText="㉠"/><hp:dutmal posType="TOP"><hp:mainText>漢字</hp:mainText><hp:subText>한자</hp:subText></hp:dutmal>'),
    ]);
    expect(text(doc.sections[0].paragraphs)).toBe('㉠漢字');
  });
});

describe('readHwpx section: page setup, headers, footers, page numbers', () => {
  const secPr = `<hp:secPr outlineShapeIDRef="1"><hp:pagePr landscape="NARROWLY" width="59528" height="84188" gutterType="LEFT_ONLY"><hp:margin header="4252" footer="4253" gutter="10" left="8504" right="8505" top="5668" bottom="4251"/></hp:pagePr></hp:secPr><hp:ctrl><hp:colPr type="NEWSPAPER" colCount="2"/></hp:ctrl>`;

  it('reads secPr page definition and column count', async () => {
    const { doc } = await readSections([run(secPr + '<hp:t>body</hp:t>')]);
    const s = doc.sections[0];
    expect(s.pageDef).toEqual({
      width: 59528,
      height: 84188,
      landscape: true,
      marginLeft: 8504,
      marginRight: 8505,
      marginTop: 5668,
      marginBottom: 4251,
      marginHeader: 4252,
      marginFooter: 4253,
      marginGutter: 10,
    });
    expect(s.columnCount).toBe(2);
    expect(text(s.paragraphs)).toBe('body');
  });

  it('collects headers/footers (even when nested in a table) with apply type', async () => {
    const header = `<hp:ctrl><hp:header id="1" applyPageType="BOTH">${subList(para('Head'))}</hp:header></hp:ctrl>`;
    const footerOdd = `<hp:ctrl><hp:footer id="2" applyPageType="ODD">${subList(
      run('<hp:t>Page </hp:t><hp:ctrl><hp:autoNum num="1" numType="PAGE"><hp:autoNumFormat type="DIGIT"/></hp:autoNum></hp:ctrl>', 0),
    )}</hp:footer></hp:ctrl>`;
    const footerEven = `<hp:ctrl><hp:footer id="3" applyPageType="EVEN">${subList(para('Even'))}</hp:footer></hp:ctrl>`;
    const table = `<hp:tbl rowCnt="1" colCnt="1"><hp:sz width="1000" height="1000"/>${POS_INLINE}<hp:tr><hp:tc>${subList(
      run(footerEven + '<hp:t>cell</hp:t>'),
    )}<hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="1000" height="1000"/></hp:tc></hp:tr></hp:tbl>`;
    const { doc } = await readSections([run(header + footerOdd + '<hp:t>body</hp:t>' + table)]);
    const s = doc.sections[0];
    expect(s.headers).toHaveLength(1);
    expect(s.headers[0]).toMatchObject({ kind: 'header', apply: 'both' });
    expect(text(s.headers[0].paragraphs)).toBe('Head');
    expect(s.footers.map((f) => f.apply)).toEqual(['odd', 'even']);
    expect(s.footers[0].paragraphs[0].inlines).toEqual([
      { kind: 'text', charShapeId: 0, text: 'Page ' },
      { kind: 'pageNumber', charShapeId: 0 },
    ]);
    // Header text does not leak into the body.
    expect(text(s.paragraphs)).toBe('body');
  });

  it('maps hp:pageNum position to section page-number placement', async () => {
    const pageNum = (pos: string) => run(`<hp:ctrl><hp:pageNum pos="${pos}" formatType="DIGIT" sideChar="-"/></hp:ctrl>`);
    const cases: Array<[string, string | undefined, string | undefined]> = [
      ['BOTTOM_CENTER', 'bottom', 'center'],
      ['TOP_RIGHT', 'top', 'right'],
      ['BOTTOM_LEFT', 'bottom', 'left'],
      ['OUTSIDE_TOP', 'top', 'right'],
      ['NONE', undefined, undefined],
    ];
    for (const [pos, where, align] of cases) {
      const { doc } = await readSections([pageNum(pos)]);
      expect(doc.sections[0].pageNumberPosition).toBe(where);
      expect(doc.sections[0].pageNumberAlign).toBe(align);
    }
  });

  it('reads hp:pageNum sideChar as the page-number dash', async () => {
    const pageNum = (side: string) => run(`<hp:ctrl><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar="${side}"/></hp:ctrl>`);
    expect((await readSections([pageNum('-')])).doc.sections[0].pageNumberDecoration).toEqual({ dash: '-' });
    expect((await readSections([pageNum('')])).doc.sections[0].pageNumberDecoration).toBeUndefined();
    expect((await readSections([pageNum(' ')])).doc.sections[0].pageNumberDecoration).toBeUndefined();
  });

  it('reads multiple sections in spine order', async () => {
    const { doc } = await readSections([para('first'), para('second')], { spine: ['section1', 'section0'] });
    expect(doc.sections.map((s) => text(s.paragraphs))).toEqual(['second', 'first']);
  });
});

describe('readHwpx section: fields', () => {
  const hyperlink = (id: string, command: string, path?: string) =>
    `<hp:ctrl><hp:fieldBegin id="${id}" type="HYPERLINK" name=""><hp:parameters cnt="3" name=""><hp:integerParam name="Prop">0</hp:integerParam><hp:stringParam name="Command">${command}</hp:stringParam>${
      path !== undefined ? `<hp:stringParam name="Path">${path}</hp:stringParam>` : ''
    }</hp:parameters></hp:fieldBegin></hp:ctrl>`;
  const end = (id: string) => `<hp:ctrl><hp:fieldEnd beginIDRef="${id}"/></hp:ctrl>`;

  it('leaves out the hint of a field nobody filled', async () => {
    const field = (dirty: string) =>
      `<hp:ctrl><hp:fieldBegin id="5" type="CLICK_HERE" name="" editable="1" dirty="${dirty}"><hp:parameters cnt="1" name=""><hp:stringParam name="Direction">이름 적기</hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl>`;
    const { doc } = await readSections([
      run(`<hp:t>성명: </hp:t>${field('0')}<hp:t>이름 적기</hp:t>${end('5')}<hp:t>.</hp:t>`),
      run(`<hp:t>성명: </hp:t>${field('1')}<hp:t>이름 적기</hp:t>${end('5')}<hp:t>.</hp:t>`),
    ]);
    const text = (i: number) => doc.sections[i].paragraphs[0].inlines.map((x) => ('text' in x ? x.text : '')).join('');
    expect([text(0), text(1)]).toEqual(['성명: .', '성명: 이름 적기.']);
  });

  it('puts href on text inside a hyperlink field', async () => {
    const { doc, report } = await readSections([
      run(`<hp:t>see </hp:t>${hyperlink('7', 'https\\://example.com/a;1;0;0;', 'https://example.com/a')}<hp:t>link</hp:t>${end('7')}<hp:t> after</hp:t>`),
      run(`${hyperlink('8', 'http\\://x.org/?q=1;1;0;0;')}<hp:t>cmd only</hp:t>${end('8')}`),
    ]);
    expect(doc.sections[0].paragraphs[0].inlines).toEqual([
      { kind: 'text', charShapeId: 0, text: 'see ' },
      { kind: 'text', charShapeId: 0, text: 'link', href: 'https://example.com/a' },
      { kind: 'text', charShapeId: 0, text: ' after' },
    ]);
    expect(doc.sections[1].paragraphs[0].inlines[0]).toMatchObject({ text: 'cmd only', href: 'http://x.org/?q=1' });
    expect(report.fieldsDropped).toBe(0);
  });

  it('keeps the text of other fields and counts them', async () => {
    const { doc, report } = await readSections([
      run(
        `<hp:ctrl><hp:fieldBegin id="1" type="CLICK_HERE"><hp:parameters cnt="1"><hp:stringParam name="Command">guide</hp:stringParam></hp:parameters></hp:fieldBegin></hp:ctrl><hp:t>typed</hp:t><hp:ctrl><hp:fieldEnd beginIDRef="1"/></hp:ctrl>`,
      ),
    ]);
    expect(doc.sections[0].paragraphs[0].inlines).toEqual([{ kind: 'text', charShapeId: 0, text: 'typed' }]);
    expect(report.fieldsDropped).toBe(1);
  });
});

describe('readHwpx section: tables', () => {
  const cell = (row: number, col: number, body: string, extra = '', span = [1, 1]) =>
    `<hp:tc borderFillIDRef="1"${extra}><hp:subList vertAlign="CENTER">${body}</hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="${span[0]}" rowSpan="${span[1]}"/><hp:cellSz width="${1000 * span[0]}" height="500"/><hp:cellMargin left="10" right="20" top="30" bottom="40"/></hp:tc>`;

  it('reads the lines next to a table with the gap below each', async () => {
    const tbl = `<hp:tbl rowCnt="1" colCnt="1">${POS_INLINE}<hp:tr>${cell(0, 0, para('A'))}</hp:tr></hp:tbl>`;
    const lines = '<hp:linesegarray><hp:lineseg vertpos="0" vertsize="5000" spacing="600"/><hp:lineseg vertpos="5600" vertsize="1000" spacing="-300"/></hp:linesegarray>';
    const { doc } = await readSections([run(tbl).replace(/<\/hp:p>$/, `${lines}</hp:p>`)]);
    expect(doc.sections[0].paragraphs[0].laidOut!.sizes).toEqual([[0, 5000, 600], [5600, 1000, -300]]);
  });

  it('takes a height below 0 for none', async () => {
    for (const height of ['-1359', '4294965937']) {
      const tbl = `<hp:tbl rowCnt="1" colCnt="1">${POS_INLINE}<hp:tr>${cell(0, 0, para('A')).replace('height="500"', `height="${height}"`)}</hp:tr></hp:tbl>`;
      const { doc } = await readSections([run(tbl)]);
      expect((controls(doc.sections[0].paragraphs[0])[0] as HwpTable).cells[0].height).toBe(0);
    }
  });

  it('reads the pageBreak policy (TABLE = between rows, CELL = mid-row)', async () => {
    const policyOf = async (value?: string) => {
      const attr = value ? ` pageBreak="${value}"` : '';
      const tbl = `<hp:tbl rowCnt="1" colCnt="1"${attr}>${POS_INLINE}<hp:tr>${cell(0, 0, para('A'))}</hp:tr></hp:tbl>`;
      const { doc } = await readSections([run(tbl)]);
      return (controls(doc.sections[0].paragraphs[0])[0] as HwpTable).pageBreak;
    };
    expect(await policyOf('NONE')).toBe('none');
    expect(await policyOf('TABLE')).toBe('cell');
    expect(await policyOf('CELL')).toBe('split');
    // `ROW` is the alias some writers emit for the same mid-row split.
    expect(await policyOf('ROW')).toBe('split');
    expect(await policyOf('row')).toBe('split');
    expect(await policyOf('BOGUS')).toBeUndefined();
    expect(await policyOf()).toBeUndefined();
  });

  it('reads which cells keep their text on one line', async () => {
    const squeezed = cell(0, 1, para('B')).replace('<hp:subList ', '<hp:subList lineWrap="SQUEEZE" ');
    const kept = cell(0, 0, para('A')).replace('<hp:subList ', '<hp:subList lineWrap="BREAK" ');
    const { doc } = await readSections([run(`<hp:tbl rowCnt="1" colCnt="2">${POS_INLINE}<hp:tr>${kept}${squeezed}</hp:tr></hp:tbl>`)]);
    const table = controls(doc.sections[0].paragraphs[0])[0] as HwpTable;
    expect(table.cells.map((c) => c.oneLine)).toEqual([undefined, true]);
  });

  it('takes a cell margin below nothing, written unsigned, for none', async () => {
    const tbl = `<hp:tbl rowCnt="1" colCnt="1" borderFillIDRef="1"><hp:sz width="2000" height="1000"/><hp:inMargin left="141" right="141" top="4294967295" bottom="4294967295"/>
      <hp:tr>${cell(0, 0, para('A'))}</hp:tr></hp:tbl>`;
    const { doc } = await readSections([run(tbl)]);
    expect((controls(doc.sections[0].paragraphs[0])[0] as HwpTable).cells[0].padding).toEqual([141, 141, 0, 0]);
  });

  it('reads cells with address, span, size, margins, and placement', async () => {
    const tbl = `<hp:tbl rowCnt="2" colCnt="2" borderFillIDRef="1"><hp:sz width="2000" height="1000"/>${POS_FLOAT.replace('/>', ' horzOffset="700"/>')}<hp:outMargin left="140" right="283" top="150" bottom="300"/><hp:inMargin left="141" right="141" top="141" bottom="141"/>
      <hp:tr>${cell(0, 0, para('A'), '', [2, 1])}</hp:tr>
      <hp:tr>${cell(1, 0, para('B'), ' hasMargin="1"')}${cell(1, 1, para('C'))}</hp:tr>
      </hp:tbl>`;
    const { doc } = await readSections([run(tbl)]);
    const table = controls(doc.sections[0].paragraphs[0])[0] as HwpTable;
    expect(table).toMatchObject({ kind: 'table', rowCount: 2, colCount: 2, width: 2000, height: 1000, placement: 'floating', borderFillId: 0 });
    expect(table.position).toMatchObject({ horzRelTo: 'para', horzAlign: 'left', horzOffset: 700 });
    expect(table.outerMargin).toEqual([140, 283, 150, 300]);
    expect(table.cells).toHaveLength(3);
    expect(table.cells[0]).toMatchObject({ row: 0, col: 0, colSpan: 2, rowSpan: 1, width: 2000, height: 500, verticalAlign: 'middle', borderFillId: 0 });
    expect(table.cells[0].padding).toEqual([141, 141, 141, 141]);
    expect(table.cells[1].padding).toEqual([10, 20, 30, 40]);
    expect(table.cells.map((c) => text(c.paragraphs))).toEqual(['A', 'B', 'C']);
  });

  it('reads cell zones', async () => {
    const zone = (attrs: string) => `<hp:cellzone startRowAddr="0" startColAddr="1" endRowAddr="2" endColAddr="3" ${attrs}/>`;
    const tbl = `<hp:tbl rowCnt="1" colCnt="1">${POS_INLINE}<hp:cellzoneList>${zone('borderFillIDRef="1"')}${zone('')}</hp:cellzoneList><hp:tr>${cell(0, 0, para('A'))}</hp:tr></hp:tbl>`;
    const { doc } = await readSections([run(tbl)]);
    expect((controls(doc.sections[0].paragraphs[0])[0] as HwpTable).zones).toEqual([
      { startRow: 0, startCol: 1, endRow: 2, endCol: 3, borderFillId: 0 },
    ]);
  });

  it('notes hidden controls beside a table, the paragraph mark, and hidden empty lines', async () => {
    const tbl = `<hp:tbl rowCnt="1" colCnt="1"><hp:sz width="500" height="500"/>${POS_INLINE}<hp:tr>${cell(0, 0, para('x'))}</hp:tr></hp:tbl>`;
    const mark = '<hp:ctrl><hp:bookmark name="b"/></hp:ctrl>';
    const secPr = '<hp:secPr><hp:visibility hideFirstEmptyLine="1"/></hp:secPr>';
    const { doc } = await readSections([`<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0">${secPr + mark + tbl}</hp:run><hp:run charPrIDRef="1">${tbl + mark}</hp:run></hp:p>`], { header: { charPrs: `${DEFAULT_CHAR_PR}<hh:charPr id="1" height="1200"/>` } });
    const [first, second] = controls(doc.sections[0].paragraphs[0]) as HwpTable[];
    expect([first.hiddenBefore, first.hiddenAfter]).toEqual([true, undefined]);
    expect([second.hiddenBefore, second.hiddenAfter]).toEqual([undefined, true]);
    expect(doc.sections[0].hideEmptyAtPageTop).toBe(true);
    expect(doc.sections[0].paragraphs[0].markCharShapeId).toBe(1);
  });

  it('reads what a page and the first page of a section hide', async () => {
    const secPr = '<hp:secPr><hp:visibility hideFirstHeader="1" hideFirstFooter="0" hideFirstPageNum="1"/></hp:secPr>';
    const hide = '<hp:ctrl><hp:pageHiding hideHeader="0" hideFooter="1" hideMasterPage="1" hidePageNum="0"/></hp:ctrl>';
    const { doc } = await readSections([run(secPr) + run(hide)]);
    const [section] = doc.sections;
    expect(section.hidesFirst).toEqual({ header: true, pageNumber: true });
    expect(section.paragraphs.map((p) => p.hides)).toEqual([undefined, { footer: true }]);
  });

  it('reads nested tables and captions', async () => {
    const inner = `<hp:tbl rowCnt="1" colCnt="1"><hp:sz width="500" height="500"/>${POS_INLINE}<hp:tr>${cell(0, 0, para('inner'))}</hp:tr></hp:tbl>`;
    const outer = `<hp:tbl rowCnt="1" colCnt="1"><hp:sz width="1000" height="1000"/>${POS_INLINE}<hp:caption side="BOTTOM">${subList(para('표 1'))}</hp:caption><hp:tr>${cell(0, 0, run(inner))}</hp:tr></hp:tbl>`;
    const { doc } = await readSections([run(outer)]);
    const table = controls(doc.sections[0].paragraphs[0])[0] as HwpTable;
    expect(table.placement).toBe('inline');
    expect(text(table.caption!)).toBe('표 1');
    expect(table).toMatchObject({ captionSide: 'bottom', captionGap: 0 });
    const nested = controls(table.cells[0].paragraphs[0])[0] as HwpTable;
    expect(nested.kind).toBe('table');
    expect(text(nested.cells[0].paragraphs)).toBe('inner');
  });

  it('enforces the nesting depth and table cell limits', async () => {
    let body = para('deep');
    for (let i = 0; i < 6; i++) {
      body = run(`<hp:tbl rowCnt="1" colCnt="1">${POS_INLINE}<hp:tr>${cell(0, 0, body)}</hp:tr></hp:tbl>`);
    }
    const buf = await createHwpx({ sections: [body] });
    await expect(readHwpx(buf, createHwpReadContext({ maxNestingDepth: 4 }))).rejects.toMatchObject({ code: 'limit' });
    await expect(readHwpx(buf, createHwpReadContext())).resolves.toBeTruthy();

    const big = await createHwpx({ sections: [run(`<hp:tbl rowCnt="1000" colCnt="1000">${POS_INLINE}</hp:tbl>`)] });
    await expect(readHwpx(big, createHwpReadContext({ maxTableCells: 1000 }))).rejects.toMatchObject({ code: 'limit' });
  });
});

describe('readHwpx section: pictures, equations, notes, shapes', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  it('reads pictures with crop, size, placement and lazily loads bin data', async () => {
    const pic = `<hp:pic id="1" reverse="0"><hp:offset x="0" y="0"/><hp:orgSz width="4000" height="2000"/><hp:curSz width="0" height="0"/>
      <hc:img binaryItemIDRef="image1" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>
      <hp:rotationInfo angle="90" centerX="1500" centerY="750" rotateimage="1"/>
      <hp:imgRect><hc:pt0 x="0" y="0"/></hp:imgRect>
      <hp:imgClip left="1000" right="9000" top="0" bottom="4000"/>
      <hp:imgDim dimwidth="10000" dimheight="5000"/>
      <hp:sz width="3000" height="1500"/>${POS_INLINE}
      <hp:caption side="BOTTOM">${subList(para('그림 1'))}</hp:caption></hp:pic>`;
    const ctx = createHwpReadContext();
    const doc = await readHwpx(
      await createHwpx({
        sections: [run(pic)],
        binData: {
          image1: { path: 'BinData/image1.png', bytes: PNG },
          link1: { path: 'C:\\pics\\x.gif', mediaType: 'image/gif', embedded: false },
        },
        extraFiles: { 'BinData/orphan2.JPG': new Uint8Array([0xff, 0xd8]) },
      }),
      ctx,
    );
    const p = controls(doc.sections[0].paragraphs[0])[0] as HwpPicture;
    expect(p).toMatchObject({ kind: 'picture', binDataId: 'image1', width: 3000, height: 1500, rotation: 90, placement: 'inline' });
    expect(p.crop).toEqual({ left: 0.1, top: 0, right: 0.1, bottom: 0.2 });
    expect(text(p.caption!)).toBe('그림 1');

    const bin = doc.binData.get('image1')!;
    expect(bin).toMatchObject({ ext: 'png', kind: 'embedding' });
    const before = ctx.totalBytes;
    expect(Array.from(await bin.load())).toEqual(Array.from(PNG));
    expect(ctx.totalBytes - before).toBe(PNG.byteLength);

    const link = doc.binData.get('link1')!;
    expect(link).toMatchObject({ ext: 'gif', kind: 'link' });
    await expect(link.load()).rejects.toBeTruthy();
    expect(doc.binData.get('orphan2')).toMatchObject({ ext: 'jpg', kind: 'embedding' });
  });

  it('omits crop when the clip covers the whole image and falls back to orgSz', async () => {
    const pic = `<hp:pic><hp:orgSz width="4000" height="2000"/><hp:curSz width="0" height="0"/><hc:img binaryItemIDRef="image1"/><hp:imgClip left="0" right="4000" top="0" bottom="2000"/></hp:pic>`;
    const { doc } = await readSections([run(pic)]);
    const p = controls(doc.sections[0].paragraphs[0])[0] as HwpPicture;
    expect(p.crop).toBeUndefined();
    expect(p).toMatchObject({ width: 4000, height: 2000, placement: 'floating' });
  });

  it('reads equations', async () => {
    const eq = `<hp:equation version="Equation Version 60" baseLine="72"><hp:sz width="4492" height="2550"/>${POS_INLINE}<hp:script>{a} over {b}</hp:script></hp:equation>`;
    const { doc } = await readSections([run(eq)]);
    expect(controls(doc.sections[0].paragraphs[0])[0]).toEqual({
      kind: 'equation',
      script: '{a} over {b}',
      width: 4492,
      height: 2550,
      placement: 'inline',
    });
  });

  it('reads footnotes and endnotes without their auto number', async () => {
    const note = (tag: string, body: string) =>
      `<hp:ctrl><hp:${tag} number="1">${subList(
        run(`<hp:ctrl><hp:autoNum num="1" numType="${tag === 'footNote' ? 'FOOTNOTE' : 'ENDNOTE'}"/></hp:ctrl><hp:t>${body}</hp:t>`),
      )}</hp:${tag}></hp:ctrl>`;
    const { doc } = await readSections([run(`<hp:t>text</hp:t>${note('footNote', ' foot')}${note('endNote', ' end')}`)]);
    const [fn, en] = controls(doc.sections[0].paragraphs[0]);
    expect(fn).toMatchObject({ kind: 'footnote' });
    expect(en).toMatchObject({ kind: 'endnote' });
    expect(text((fn as { paragraphs: HwpParagraph[] }).paragraphs)).toBe(' foot');
    expect(text((en as { paragraphs: HwpParagraph[] }).paragraphs)).toBe(' end');
  });

  it('reads a floating text box position, margins and outline', async () => {
    const rect = `<hp:rect id="1" textWrap="BEHIND_TEXT" zOrder="7"><hp:sz width="20160" height="3166"/>
      <hp:pos treatAsChar="0" flowWithText="1" vertRelTo="PAPER" horzRelTo="PAPER" vertAlign="TOP" horzAlign="CENTER" vertOffset="2477" horzOffset="4294967196"/>
      <hp:lineShape color="#FF0000" width="33" style="SOLID"/>
      <hc:fillBrush><hc:winBrush faceColor="#FFFF00"/></hc:fillBrush>
      <hp:drawText lastWidth="20160"><hp:subList vertAlign="BOTTOM">${para('notice')}</hp:subList>
      <hp:textMargin left="283" right="283" top="141" bottom="141"/></hp:drawText></hp:rect>`;
    const art = `<hp:textart text="Word Art"><hp:sz width="3600" height="2400"/>${POS_INLINE}</hp:textart>`;
    const { doc } = await readSections([run(rect + art)]);
    const [r, a] = controls(doc.sections[0].paragraphs[0]) as HwpShape[];
    expect(r.position).toEqual({
      horzRelTo: 'paper',
      horzAlign: 'center',
      horzOffset: -100,
      vertRelTo: 'paper',
      vertAlign: 'top',
      vertOffset: 2477,
      wrap: 'behind',
      inPage: true,
      zOrder: 7,
    });
    expect(r.textBox).toMatchObject({ marginLeft: 283, marginRight: 283, marginTop: 141, marginBottom: 141, verticalAlign: 'bottom' });
    expect(r.textBox!.stroke).toMatchObject({ color: '#ff0000', width: 33 });
    expect(r.textBox!.fill).toMatch(/^#ffff00$/i);
    expect(a.position).toBeUndefined();
  });

  it('reads drawing objects, text boxes, containers and text art', async () => {
    const rect = `<hp:rect id="1"><hp:orgSz width="1000" height="500"/><hp:curSz width="2000" height="800"/>
      <hp:drawText lastWidth="2000">${subList(para('in box'))}</hp:drawText>
      <hp:sz width="2100" height="900"/>${POS_FLOAT}</hp:rect>`;
    const container = `<hp:container><hp:sz width="5000" height="5000"/>${POS_INLINE}
      <hp:ellipse><hp:orgSz width="100" height="100"/></hp:ellipse>
      <hp:pic><hp:orgSz width="300" height="200"/><hc:img binaryItemIDRef="image9"/></hp:pic>
      <hp:container><hp:orgSz width="50" height="50"/><hp:line><hp:orgSz width="10" height="1"/></hp:line></hp:container>
    </hp:container>`;
    const art = `<hp:textart text="Word Art"><hp:sz width="3600" height="2400"/>${POS_FLOAT}</hp:textart>`;
    const { doc } = await readSections([run(rect + container + art)]);
    const [r, c, a] = controls(doc.sections[0].paragraphs[0]) as HwpShape[];
    expect(r).toMatchObject({ kind: 'shape', shapeType: 'rect', width: 2100, height: 900, placement: 'floating' });
    expect(text(r.textParagraphs!)).toBe('in box');
    expect(c).toMatchObject({ shapeType: 'container', placement: 'inline', width: 5000 });
    expect(c.children!.map((k) => (k.kind === 'shape' ? k.shapeType : k.kind))).toEqual(['ellipse', 'picture', 'container']);
    expect(c.children![0]).toMatchObject({ width: 100, height: 100 });
    expect((c.children![2] as HwpShape).children![0]).toMatchObject({ shapeType: 'line' });
    expect(a).toMatchObject({ shapeType: 'textart' });
    expect(text(a.textParagraphs!)).toBe('Word Art');
  });

  it('takes the box of a group member from its rendering matrix, not from the size it was drawn at', async () => {
    const pic = `<hp:pic><hp:orgSz width="300" height="200"/><hp:curSz width="300" height="200"/>
      <hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="150" e4="0" e5="1" e6="75"/>
        <hc:scaMatrix e1="2" e2="0" e3="0" e4="0" e5="3" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>
      <hc:img binaryItemIDRef="image9"/></hp:pic>`;
    const { doc } = await readSections([run(`<hp:container><hp:sz width="5000" height="5000"/>${POS_INLINE}${pic}</hp:container>`)]);
    const [c] = controls(doc.sections[0].paragraphs[0]) as HwpShape[];
    expect(c.children![0]).toMatchObject({ width: 600, height: 600, offset: [150, 75] });
  });

  it('turns OLE, charts, forms and memos into unsupported controls with report counts', async () => {
    const chartSwitch = `<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/ooxmlchart"><hp:chart chartIDRef="Chart/chart1.xml"><hp:sz width="1" height="1"/></hp:chart></hp:case><hp:default><hp:ole binaryItemIDRef="ole1"/></hp:default></hp:switch>`;
    const { doc, report } = await readSections([
      run(
        `<hp:ole binaryItemIDRef="ole1"/>${chartSwitch}<hp:checkBtn caption="x"/><hp:ctrl><hp:hiddenComment>${subList(para('memo'))}</hp:hiddenComment></hp:ctrl><hp:ctrl><hp:bookmark name="b"/></hp:ctrl><hp:unknownThing/>`,
      ),
    ]);
    expect(controls(doc.sections[0].paragraphs[0])).toEqual([
      { kind: 'unsupported', name: 'ole' },
      { kind: 'unsupported', name: 'chart' },
      { kind: 'unsupported', name: 'form' },
      { kind: 'unsupported', name: 'memo' },
    ]);
    expect(report.oleObjects).toBe(1);
    expect(report.charts).toBe(1);
    expect(report.unknownControls).toBe(2);
  });
});

describe('readHwpx section: columns in a list', () => {
  const columnsOf = async (colPr: string) => {
    const { doc } = await readSections([run(`<hp:ctrl><hp:header id="1" applyPageType="BOTH">${subList(run(`<hp:ctrl>${colPr}</hp:ctrl><hp:t>one</hp:t>`))}</hp:header></hp:ctrl>`)]);
    return doc.sections[0].headers[0].paragraphs[0].columns;
  };

  it('reads the gap of columns of one width, or the size of each', async () => {
    expect(await columnsOf('<hp:colPr type="NEWSPAPER" layout="LEFT" colCount="2" sameSz="1" sameGap="2268"/>')).toEqual({ count: 2, gap: 2268 });
    expect(await columnsOf('<hp:colPr colCount="2" sameSz="0" sameGap="0"><hp:colSz width="10000" gap="768"/><hp:colSz width="22000" gap="0"/></hp:colPr>'))
      .toEqual({ count: 2, gap: 0, sizes: [[10000, 768], [22000, 0]] });
  });

  it('takes no more columns than Hangul has, and no gap below nothing', async () => {
    expect(await columnsOf('<hp:colPr colCount="5000000000" sameSz="1" sameGap="-5"/>')).toEqual({ count: 255, gap: 0 });
  });
});
