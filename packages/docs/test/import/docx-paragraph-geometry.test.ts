// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { lineSpans } from '../../src/import/docx-estimate.js';
import { DEFAULT_BLOCK_STYLE, type Block, type Document } from '../../src/model/types.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const DEFAULTS = '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>';
const NORMAL = '<w:style w:type="paragraph" w:styleId="a" w:default="1"><w:name w:val="Normal"/><w:rPr><w:sz w:val="20"/></w:rPr></w:style>';

interface Parts { styles?: string; settings?: string; sectPr?: string; numbering?: string }

async function load(body: string, { styles = '', settings = '', sectPr = '', numbering }: Parts = {}): Promise<Document> {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}<w:sectPr>${sectPr}</w:sectPr></w:body></w:document>`);
  zip.file('word/styles.xml', `<w:styles ${NS}>${DEFAULTS}${NORMAL}${styles}</w:styles>`);
  zip.file('word/settings.xml', `<w:settings ${NS}>${settings}</w:settings>`);
  if (numbering) zip.file('word/numbering.xml', `<w:numbering ${NS}>${numbering}</w:numbering>`);
  return DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
}
/** `doc` exported and imported again. jsdom's Blob has no `arrayBuffer`. */
async function again(doc: Document): Promise<Document> {
  const blob = await DocxExporter.export(doc);
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = reject;
    reader.readAsArrayBuffer(blob);
  });
  return DocxImporter.import(buffer);
}
const styleOf = async (body: string, parts?: Parts) => (await load(body, parts)).blocks[0].style;
const run = (inner: string, rPr = '') => `<w:r><w:rPr>${rPr}</w:rPr>${inner}</w:r>`;
const p = (pPr: string, inner = run('<w:t>a</w:t><w:tab/><w:t>b</w:t>')) => `<w:p><w:pPr>${pPr}</w:pPr>${inner}</w:p>`;
const tabs = (...stops: string[]) => `<w:tabs>${stops.map((s) => `<w:tab ${s}/>`).join('')}</w:tabs>`;

describe('DOCX import: tab stops', () => {
  it('reads positions, alignments and leaders', async () => {
    const style = await styleOf(p(tabs(
      'w:val="right" w:leader="dot" w:pos="9000"', 'w:val="center" w:pos="4500" w:leader="hyphen"',
      'w:val="num" w:pos="750"', 'w:val="decimal" w:pos="1500" w:leader="underscore"', 'w:val="bar" w:pos="3000"',
      'w:val="constructor" w:leader="constructor" w:pos="6000"',
    )));
    expect(style.wordTabs).toBe(true);
    expect(style.defaultTab).toBe(48);
    expect(style.tabStops).toEqual([
      { pos: 50, align: 'left' }, { pos: 100, align: 'decimal', leader: 'underscore' },
      { pos: 300, align: 'center', leader: 'hyphen' }, { pos: 400, align: 'left' },
      { pos: 600, align: 'right', leader: 'dot' },
    ]);
  });

  it('adds to the stops of the style, and clears them', async () => {
    const styles = `<w:style w:type="paragraph" w:styleId="s"><w:name w:val="s"/><w:pPr>${
      tabs('w:val="left" w:pos="1500"', 'w:val="left" w:pos="3000"')}</w:pPr></w:style>`;
    const own = tabs('w:val="clear" w:pos="1500"', 'w:val="right" w:pos="3000"', 'w:val="left" w:pos="4500"');
    expect((await styleOf(p(`<w:pStyle w:val="s"/>${own}`), { styles })).tabStops)
      .toEqual([{ pos: 200, align: 'right' }, { pos: 300, align: 'left' }]);
  });

  it('takes the default distance from the settings, within reason', async () => {
    const every = (val: string) => styleOf(p(''), { settings: `<w:defaultTabStop w:val="${val}"/>` }).then((s) => s.defaultTab);
    expect(await every('800')).toBeCloseTo(53.33);
    expect([await every('0'), await every('1'), await every('x'), await every('99999999')]).toEqual([48, 48, 48, 48]);
  });

  it('marks only paragraphs with a tab, a stop or a number', async () => {
    const style = await styleOf(p('', run('<w:t>a</w:t>')));
    for (const key of ['wordTabs', 'defaultTab', 'tabStops']) expect(style).not.toHaveProperty(key);
  });

  it('bounds how many stops it reads', async () => {
    const stop = (pos: number) => `<w:tab w:val="left" w:pos="${pos}"/>`;
    const many = Array.from({ length: 128 }, (_, i) => stop(150 + i * 15)).join('');
    const { blocks } = await load(`<w:p><w:pPr><w:tabs>${many}${stop(15)}</w:tabs></w:pPr><w:r><w:t>a</w:t></w:r></w:p>`);
    expect(blocks[0].style.tabStops).toHaveLength(32);
    // The nearest stop, but the 129th in the file.
    expect(blocks[0].style.tabStops![0].pos).toBe(10);
  });

  it('places w:ptab on the text column', async () => {
    const inner = run('<w:t>a</w:t><w:ptab w:relativeTo="margin" w:alignment="center" w:leader="none"/><w:t>b</w:t>'
      + '<w:ptab w:relativeTo="margin" w:alignment="right" w:leader="dot"/><w:t>c</w:t>');
    const { blocks } = await load(p('', inner), {
      sectPr: '<w:pgSz w:w="12000" w:h="15000"/><w:pgMar w:left="1500" w:right="1500" w:top="1500" w:bottom="1500"/>',
    });
    expect(blocks[0].inlines.map((i) => i.text).join('')).toBe('a\tb\tc');
    expect(blocks[0].style.tabStops).toEqual([{ pos: 300, align: 'center' }, { pos: 600, align: 'right', leader: 'dot' }]);
  });

  it('survives an export', async () => {
    const doc = await load(
      p(tabs('w:val="right" w:leader="dot" w:pos="9000"') + '<w:ind w:left="600" w:hanging="300"/>'),
      { settings: '<w:defaultTabStop w:val="900"/>' },
    );
    const back = await again(doc);
    const { tabStops, defaultTab, wordTabs, textIndent, marginLeft } = back.blocks[0].style;
    expect({ tabStops, defaultTab, wordTabs, textIndent, marginLeft }).toEqual({
      tabStops: [{ pos: 600, align: 'right', leader: 'dot' }], defaultTab: 60, wordTabs: true, textIndent: -20, marginLeft: 40,
    });
    expect(back.blocks[0].inlines.map((i) => i.text).join('')).toBe('a\tb');
  });
});

describe('DOCX import: indents in characters', () => {
  const text = (sz: string, extra = '') => run('<w:t>a</w:t>', `${sz && `<w:sz w:val="${sz}"/>`}${extra}`);
  const twips = (n: number) => (n * 96) / 1440;

  it('sizes the sides by the default style and the first line by its text', async () => {
    const style = await styleOf(p(
      '<w:ind w:leftChars="100" w:left="1" w:rightChars="50" w:right="1" w:firstLineChars="200" w:firstLine="1"/>', text('18'),
    ));
    expect(style.marginLeft).toBeCloseTo(twips(200));
    expect(style.marginRight).toBeCloseTo(twips(100));
    expect(style.textIndent).toBeCloseTo(twips(360));
  });

  it('counts the scale and spacing of the text', async () => {
    const style = await styleOf(p('<w:ind w:firstLineChars="100"/>', text('24', '<w:spacing w:val="-11"/><w:w w:val="50"/>')));
    expect(style.textIndent).toBeCloseTo(twips(98));
  });

  it('puts the left indent beside a hanging one', async () => {
    const style = await styleOf(p('<w:ind w:leftChars="71" w:left="1" w:hangingChars="71" w:hanging="1"/>', text('')));
    expect(style.marginLeft).toBeCloseTo(twips(284));
    expect(style.textIndent).toBeCloseTo(twips(-142));
  });

  it('lets characters of a style win over direct twips, and 0 turn them off', async () => {
    const styles = '<w:style w:type="paragraph" w:styleId="s"><w:name w:val="s"/><w:pPr><w:ind w:leftChars="400" w:left="800"/></w:pPr></w:style>';
    const left = async (ind: string) => (await styleOf(p(`<w:pStyle w:val="s"/><w:ind ${ind}/>`), { styles })).marginLeft;
    expect(await left('w:left="300"')).toBeCloseTo(twips(800));
    expect(await left('w:leftChars="0" w:left="300"')).toBeCloseTo(twips(300));
    expect(await left('w:startChars="100"')).toBeCloseTo(twips(200));
  });

  it('follows the character grid', async () => {
    const parts = { sectPr: '<w:docGrid w:type="linesAndChars" w:linePitch="360" w:charSpace="-4096"/>' };
    expect((await styleOf(p('<w:ind w:firstLineChars="100"/>', text('')), parts)).textIndent).toBeCloseTo(twips(180));
  });

  it('bounds what a file may ask for', async () => {
    for (const n of ['999999999', '1e999', 'NaN', '-999999999']) {
      const style = await styleOf(p(`<w:ind w:leftChars="${n}" w:firstLineChars="${n}" w:rightChars="${n}"/><w:spacing w:beforeLines="${n}"/>`));
      for (const v of [style.marginLeft, style.textIndent, style.marginRight ?? 0, style.marginTop]) {
        expect(Math.abs(v)).toBeLessThanOrEqual(twips(2 * 31680));
      }
    }
  });
});

describe('DOCX import: spacing in lines', () => {
  const twips = (n: number) => (n * 96) / 1440;
  const spacing = '<w:spacing w:beforeLines="50" w:before="1" w:afterLines="100" w:after="1"/>';

  it('counts lines of 12 pt, or of the document grid', async () => {
    const plain = await styleOf(p(spacing));
    expect([plain.marginTop, plain.marginBottom]).toEqual([twips(120), twips(240)]);
    const grid = await styleOf(p(spacing), { sectPr: '<w:docGrid w:type="lines" w:linePitch="360"/>' });
    expect([grid.marginTop, grid.marginBottom]).toEqual([twips(180), twips(360)]);
  });

  it('leaves the length where the lines are 0', async () => {
    expect((await styleOf(p('<w:spacing w:beforeLines="0" w:before="300"/>'))).marginTop).toBe(20);
  });
});

describe('DOCX import: the paragraph mark', () => {
  const mark = (sz: number) => `<w:rPr><w:sz w:val="${sz}"/></w:rPr>`;
  const size = async (pPr: string, inner: string) => (await styleOf(p(pPr, inner))).markFontSize;

  it('keeps the size of a mark that is alone on the last line', async () => {
    expect(await size(mark(10), run('<w:t>a</w:t><w:br/>'))).toBe(5);
    expect(await size(mark(40), run('<w:t>a</w:t>'))).toBeUndefined();
    expect(await size('', run('<w:t>a</w:t><w:br/>'))).toBeUndefined();
  });

  it('survives an export, in empty paragraphs too', async () => {
    const doc = await load(p(mark(40), run('<w:t>a</w:t><w:br/>')) + p(mark(40), ''));
    const [text, empty]: Block[] = (await again(doc)).blocks;
    expect(text.style.markFontSize).toBe(20);
    expect(empty.inlines[0].style.fontSize).toBe(20);
  });
});

describe('estimated line widths', () => {
  const block = (text: string, style: object): Block => ({
    id: 'b', type: 'paragraph', inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE, ...style },
  });
  it('follow the stops of the paragraph', () => {
    const [[start, end]] = lineSpans(block('\t', { wordTabs: true, tabStops: [{ pos: 200, align: 'left' }] }));
    expect([start, end]).toEqual([0, 200]);
  });
  it('end at a right stop', () => {
    const [[, end]] = lineSpans(block('\tabc', { wordTabs: true, tabStops: [{ pos: 200, align: 'right' }] }));
    expect(end).toBeCloseTo(200);
  });
  it('keep half-inch stops without any', () => {
    expect(lineSpans(block('\t', {}))[0][1]).toBe(48);
  });
});
