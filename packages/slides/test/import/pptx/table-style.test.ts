// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseTable } from '../../../src/import/pptx/table';
import { parseTableStyleList } from '../../../src/import/pptx/table-style';
import { parseColorElement } from '../../../src/import/pptx/color';
import { ImportReport } from '../../../src/import/pptx/report';
import { DEFAULT_WIDESCREEN_EMU, emuScale } from '../../../src/import/pptx/geometry';
import { parseXml } from '../../../src/import/pptx/xml';
import type { SlideParseContext } from '../../../src/import/pptx/shape';
import type { TableCell, TableElement } from '../../../src/model/element';

const NS = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const SCALE = emuScale(DEFAULT_WIDESCREEN_EMU);
const MEDIUM_2_ACCENT_1 = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';
const CUSTOM = '{11111111-2222-3333-4444-555555555555}';

/** The model colour `color.ts` gives for a scheme colour with modifiers. */
function scheme(val: string, mods = '') {
  return parseColorElement(
    parseXml(`<a:schemeClr ${NS} val="${val}">${mods}</a:schemeClr>`).documentElement,
  )!;
}

const tc = (text = 'x', tcPr = '<a:tcPr/>', rPr = '', attrs = '') =>
  `<a:tc ${attrs}><a:txBody><a:bodyPr/><a:p><a:r>${rPr}<a:t>${text}</a:t></a:r></a:p></a:txBody>${tcPr}</a:tc>`;

async function table(tblPr: string, rows: string[][], styles?: string, extra?: Partial<SlideParseContext>): Promise<TableCell[][]> {
  const xml = `<p:graphicFrame ${NS}>
    <p:xfrm><a:off x="0" y="0"/><a:ext cx="1" cy="1"/></p:xfrm>
    <a:graphic><a:graphicData><a:tbl>${tblPr}
      <a:tblGrid>${rows[0].map(() => '<a:gridCol w="1000000"/>').join('')}</a:tblGrid>
      ${rows.map((r) => `<a:tr h="400000">${r.join('')}</a:tr>`).join('')}
    </a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  const ctx: SlideParseContext = {
    archive: { readText: async () => undefined, readBytes: async () => undefined, list: () => [] },
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: new Map(),
    scale: SCALE,
    report: new ImportReport(),
    clrMap: new Map(),
    ...(styles ? { tableStyles: parseTableStyleList(`<a:tblStyleLst ${NS}>${styles}</a:tblStyleLst>`) } : {}),
    ...extra,
  };
  const [el] = (await parseTable(parseXml(xml).documentElement, ctx)) as TableElement[];
  return el.data.rows.map((r) => r.cells);
}

const grid = (rows: number, cols: number) =>
  Array.from({ length: rows }, () => Array.from({ length: cols }, () => tc()));
const tblPr = (id: string, flags = '') =>
  `<a:tblPr ${flags}><a:tableStyleId>${id}</a:tableStyleId></a:tblPr>`;
const run = (cell: TableCell) => cell.body.blocks[0].inlines[0].style;
const solid = (hex: string) => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
const srgb = (hex: string) => ({ kind: 'srgb', value: `#${hex}` });
const ln = (side: string, hex: string, w = 12700) =>
  `<a:${side}><a:ln w="${w}">${solid(hex)}</a:ln></a:${side}>`;

describe('built-in table styles', () => {
  it('bakes Medium Style 2 header, bands and grid without a definition in the file', async () => {
    const cells = await table(tblPr(MEDIUM_2_ACCENT_1, 'firstRow="1" bandRow="true"'), grid(4, 2));
    expect(cells[0][0].style.fill).toEqual(scheme('accent1'));
    expect(run(cells[0][0])).toMatchObject({ bold: true, color: scheme('lt1') });
    expect(cells[1][0].style.fill).toEqual(scheme('accent1', '<a:tint val="40000"/>'));
    expect(cells[2][0].style.fill).toEqual(scheme('accent1', '<a:tint val="20000"/>'));
    expect(cells[3][0].style.fill).toEqual(cells[1][0].style.fill);
    expect(run(cells[1][0]).bold).toBeUndefined();
    // The heavy header rule wins the edge on both sides of it.
    const header = { color: scheme('lt1'), width: 38100 * SCALE.sx };
    expect(cells[0][0].style.border?.bottom).toEqual(header);
    expect(cells[1][0].style.border?.top).toEqual(header);
    expect(cells[1][0].style.border?.right).toEqual({ color: scheme('lt1'), width: 12700 * SCALE.sx });
  });

  it('leaves the flagged parts out when their flag is off', async () => {
    const cells = await table(tblPr(MEDIUM_2_ACCENT_1), grid(2, 1));
    expect(cells[0][0].style.fill).toEqual(scheme('accent1', '<a:tint val="20000"/>'));
    expect(run(cells[0][0]).bold).toBeUndefined();
  });

  it('does not store a colour for text in the theme text colour', async () => {
    const cells = await table(tblPr(MEDIUM_2_ACCENT_1), grid(1, 1));
    expect(run(cells[0][0]).color).toBeUndefined();
  });

  it('uses the dark theme colour for the neutral Medium Style 2', async () => {
    const cells = await table(tblPr('{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}', 'firstRow="1"'), grid(2, 1));
    expect(cells[0][0].style.fill).toEqual(scheme('dk1'));
  });

  it('draws only a grid for No Style, Table Grid and nothing for No Style, No Grid', async () => {
    const [[g]] = await table(tblPr('{5940675A-B579-460E-94D1-54222C63F5DA}'), grid(1, 1));
    expect(g.style.fill).toBeUndefined();
    expect(Object.keys(g.style.border ?? {}).sort()).toEqual(['bottom', 'left', 'right', 'top']);
    const [[n]] = await table(tblPr('{2D5ABB26-0587-4C30-8999-92F81FD0307C}'), grid(1, 1));
    expect(Object.keys(n.style)).toEqual(['padding']);
  });

  it.each([
    ['names no style', '<a:tblPr firstRow="1" bandRow="1"><a:noFill/></a:tblPr>'],
    ['has no properties', ''],
  ])('draws the Table Grid style on a table that %s', async (_, pr) => {
    const cells = await table(pr, [
      [tc('a', `<a:tcPr>${solid('FF0000')}</a:tcPr>`), tc('b', '<a:tcPr><a:lnR><a:noFill/></a:lnR></a:tcPr>')],
    ]);
    const line = { color: scheme('tx1'), width: 12700 * SCALE.sx };
    expect(cells[0][0].style.border).toEqual({ left: line, right: line, top: line, bottom: line });
    expect(cells[0][0].style.fill).toEqual(srgb('FF0000'));
    expect(cells[0][1].style.border).toEqual({ left: line, top: line, bottom: line });
    expect(run(cells[0][0]).bold).toBeUndefined();
  });

  it('leaves the tables of our older exports, which name no style, without a grid', async () => {
    const [[cell]] = await table('<a:tblPr></a:tblPr>', grid(1, 1), undefined, { ownExport: true });
    expect(cell.style.border).toBeUndefined();
  });

  it('knows the newer built-in families too', async () => {
    const style = async (id: string) => table(tblPr(id, 'firstRow="1" bandRow="1"'), grid(3, 1));
    const light3 = await style('{BC89EF96-8CEA-46FF-86C4-4CE0E7609802}');
    expect(light3[0][0].style.border?.bottom).toEqual({ color: scheme('accent1'), width: 25400 * SCALE.sx });
    expect(light3[1][0].style.fill).toEqual(scheme('accent1', '<a:alpha val="20000"/>'));
    const medium3 = await style('{EB344D84-9AFB-497E-A393-DC336BA19D2E}');
    expect(medium3[0][0].style.fill).toEqual(scheme('accent3'));
    expect(medium3[1][0].style.border?.left).toBeUndefined();
    const medium4 = await style('{D7AC3CCA-C797-4891-BE02-D94E43425B78}');
    expect(medium4[0][0].style.border?.left).toEqual({ color: scheme('dk1'), width: 12700 * SCALE.sx });
    const dark2 = await style('{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}');
    expect(dark2[0][0].style.fill).toEqual(scheme('accent2'));
    expect(dark2[2][0].style.fill).toEqual(scheme('accent1', '<a:tint val="20000"/>'));
    const themed1 = await style('{08FB837D-C827-4EFA-A057-4D05807E0F7C}');
    expect(themed1[0][0].style.fill).toEqual(scheme('accent6'));
    const themed2 = await style('{D113A9D2-9D6B-4929-AA2D-F23B5EE8CBE7}');
    expect(run(themed2[2][0]).color).toEqual(scheme('lt1'));
    expect(themed2[2][0].style.fill).toEqual(scheme('accent1'));
  });

  it('rules off a medium total row with a double line', async () => {
    const cells = await table(tblPr('{793D81CF-94F2-401A-BA57-92F5A7B2D0C5}', 'lastRow="1"'), grid(2, 1));
    expect(cells[1][0].style.border?.top).toMatchObject({ width: 50800 * SCALE.sx, compound: 'double' });
  });

  it('ignores an unknown style id', async () => {
    const [[c]] = await table(tblPr(CUSTOM, 'firstRow="1"'), grid(1, 1));
    expect(Object.keys(c.style)).toEqual(['padding']);
  });
});

describe('explicit formatting over the table style', () => {
  it('keeps an explicit fill, noFill and run properties', async () => {
    const cells = await table(tblPr(MEDIUM_2_ACCENT_1, 'firstRow="1"'), [
      [
        tc('a', `<a:tcPr>${solid('FF0000')}</a:tcPr>`),
        tc('b', '<a:tcPr><a:noFill/></a:tcPr>'),
        tc('c', '<a:tcPr/>', `<a:rPr b="0">${solid('00FF00')}</a:rPr>`),
      ],
    ]);
    expect(cells[0][0].style.fill).toEqual(srgb('FF0000'));
    expect(cells[0][1].style.fill).toBeUndefined();
    expect(run(cells[0][2]).bold).toBeUndefined();
    expect(run(cells[0][2]).color).toEqual(srgb('00FF00'));
  });

  it('lets one explicit side decide the whole shared edge', async () => {
    const cells = await table(tblPr(MEDIUM_2_ACCENT_1), [
      [tc('a', '<a:tcPr><a:lnR><a:noFill/></a:lnR></a:tcPr>'), tc('b')],
    ]);
    expect(cells[0][0].style.border?.right).toBeUndefined();
    expect(cells[0][1].style.border?.left).toBeUndefined();
    expect(cells[0][1].style.border?.right).toBeDefined();
  });
});

describe('table styles defined in ppt/tableStyles.xml', () => {
  const part = (name: string, tcStyle: string, tx = '') =>
    `<a:${name}>${tx}<a:tcStyle>${tcStyle}</a:tcStyle></a:${name}>`;
  const fill = (hex: string) => `<a:fill>${solid(hex)}</a:fill>`;
  const style = (parts: string) => `<a:tblStyle styleId="${CUSTOM.toLowerCase()}" styleName="T">${parts}</a:tblStyle>`;
  const fills = (cells: TableCell[][]) =>
    cells.map((r) => r.map((c) => (c.style.fill as { value: string } | undefined)?.value.slice(1, 3)));

  it('layers whole table, bands, columns, rows and corners', async () => {
    const cells = await table(
      tblPr(CUSTOM, 'firstRow="1" lastRow="1" firstCol="1" lastCol="1" bandRow="1"'),
      grid(5, 3),
      style(
        part('wholeTbl', fill('000000')) + part('band1H', fill('110000')) + part('band2H', fill('220000')) +
        part('firstCol', fill('330000')) + part('lastCol', fill('440000')) +
        part('firstRow', fill('550000')) + part('lastRow', fill('660000')) +
        part('nwCell', fill('770000')) + part('seCell', fill('880000')),
      ),
    );
    expect(fills(cells)).toEqual([
      ['77', '55', '55'],
      ['33', '11', '44'],
      ['33', '22', '44'],
      ['33', '11', '44'],
      ['66', '66', '88'],
    ]);
  });

  it('bands columns after the first column', async () => {
    const cells = await table(
      tblPr(CUSTOM, 'firstCol="1" bandCol="1"'),
      grid(1, 4),
      style(part('band1V', fill('110000')) + part('band2V', fill('220000')) + part('firstCol', fill('330000'))),
    );
    expect(fills(cells)).toEqual([['33', '11', '22', '11']]);
  });

  it('tells outer borders from inside ones, across a merge', async () => {
    const cells = await table(
      tblPr(CUSTOM),
      [
        [tc('a', '<a:tcPr/>', '', 'gridSpan="2"'), tc('', '<a:tcPr/>', '', 'hMerge="1"')],
        [tc(), tc()],
      ],
      style(part('wholeTbl', `<a:tcBdr>${ln('left', '000001')}${ln('right', '000002')}${ln('top', '000003')}${ln('bottom', '000004')}${ln('insideH', '000005')}${ln('insideV', '000006')}</a:tcBdr>`)),
    );
    const side = (c: TableCell, s: 'left' | 'right' | 'top' | 'bottom') =>
      (c.style.border?.[s]?.color as { value: string }).value.slice(-1);
    expect((['left', 'right', 'top', 'bottom'] as const).map((s) => side(cells[0][0], s))).toEqual(['1', '2', '3', '5']);
    expect((['left', 'right', 'top', 'bottom'] as const).map((s) => side(cells[1][0], s))).toEqual(['1', '6', '5', '4']);
  });

  it('reads fillRef, lnRef and italic, and a part turning a border off', async () => {
    const cells = await table(
      tblPr(CUSTOM, 'firstRow="1"'),
      grid(2, 1),
      style(
        part(
          'wholeTbl',
          '<a:tcBdr><a:insideH><a:lnRef idx="1"><a:schemeClr val="accent2"/></a:lnRef></a:insideH><a:top><a:lnRef idx="1"><a:schemeClr val="accent2"/></a:lnRef></a:top></a:tcBdr><a:fillRef idx="1"><a:schemeClr val="accent3"/></a:fillRef>',
          '<a:tcTxStyle i="on"><a:fontRef idx="minor"><a:srgbClr val="AAAAAA"/></a:fontRef><a:srgbClr val="BBBBBB"/></a:tcTxStyle>',
        ) + part('firstRow', '<a:tcBdr><a:bottom><a:ln><a:noFill/></a:ln></a:bottom></a:tcBdr>', '<a:tcTxStyle i="off"/>'),
      ),
    );
    expect(cells[1][0].style.fill).toEqual(scheme('accent3'));
    expect(run(cells[1][0])).toMatchObject({ italic: true, color: srgb('BBBBBB') });
    expect(run(cells[0][0]).italic).toBeUndefined();
    expect(cells[0][0].style.border?.top?.color).toEqual(scheme('accent2'));
    expect(cells[0][0].style.border?.bottom).toBeUndefined();
    expect(cells[1][0].style.border?.top).toBeUndefined();
  });
});

describe('inner edges', () => {
  it('gives both cells the border of the stronger part', async () => {
    // The first-column cell has as many parts as its neighbour has, so a
    // per-cell position could not tell the two apart.
    const styles = `<a:tblStyle styleId="${CUSTOM}" styleName="c">
      <a:wholeTbl><a:tcStyle><a:tcBdr/></a:tcStyle></a:wholeTbl>
      <a:band1H><a:tcStyle><a:tcBdr>${ln('left', '00FF00')}${ln('insideV', '00FF00')}</a:tcBdr></a:tcStyle></a:band1H>
      <a:band1V><a:tcStyle><a:tcBdr/></a:tcStyle></a:band1V>
      <a:firstCol><a:tcStyle><a:tcBdr>${ln('right', 'FF0000')}</a:tcBdr></a:tcStyle></a:firstCol>
    </a:tblStyle>`;
    const cells = await table(tblPr(CUSTOM, 'firstCol="1" bandRow="1" bandCol="1"'), grid(2, 3), styles);
    expect(cells[0][0].style.border?.right?.color).toEqual(srgb('FF0000'));
    expect(cells[0][1].style.border?.left).toEqual(cells[0][0].style.border?.right);
  });
});
