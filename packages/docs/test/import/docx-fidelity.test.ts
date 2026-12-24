// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter, type DocxImportOptions } from '../../src/import/docx-importer.js';
import { computeListCounters } from '../../src/view/layout.js';
import type { Block } from '../../src/model/types.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
  + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
  + 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

interface Parts {
  styles?: string;
  numbering?: string;
  theme?: string;
  settings?: string;
  rels?: string;
  files?: Record<string, Uint8Array>;
}

async function load(
  body: string,
  parts: Parts = {},
  uploader?: Parameters<typeof DocxImporter.import>[1],
  options?: DocxImportOptions,
) {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`);
  zip.file('word/_rels/document.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${parts.rels ?? ''}</Relationships>`);
  if (parts.styles) zip.file('word/styles.xml', `<w:styles ${NS}>${parts.styles}</w:styles>`);
  if (parts.numbering) zip.file('word/numbering.xml', `<w:numbering ${NS}>${parts.numbering}</w:numbering>`);
  if (parts.settings) zip.file('word/settings.xml', `<w:settings ${NS}>${parts.settings}</w:settings>`);
  if (parts.theme) zip.file('word/theme/theme1.xml', `<a:theme ${NS}><a:themeElements><a:fontScheme name="x">${parts.theme}</a:fontScheme></a:themeElements></a:theme>`);
  for (const [path, bytes] of Object.entries(parts.files ?? {})) zip.file(path, bytes);
  return DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }), uploader, undefined, options);
}

const p = (text: string, pPr = '', rPr = '') =>
  `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const text = (b: Block) => b.inlines.map((i) => i.text).join('');

const DEFAULTS = '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Batang"/><w:sz w:val="24"/></w:rPr></w:rPrDefault>'
  + '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>';
const style = (id: string, name: string, inner: string, type = 'paragraph', extra = '') =>
  `<w:style w:type="${type}" w:styleId="${id}" ${extra}><w:name w:val="${name}"/>${inner}</w:style>`;

describe('DOCX import: styles.xml', () => {
  it('applies document defaults and the default paragraph style', async () => {
    const doc = await load(p('Hi'), {
      styles: DEFAULTS + style('a', 'Normal', '<w:pPr><w:jc w:val="both"/></w:pPr>', 'paragraph', 'w:default="1"'),
    });
    const [b] = doc.blocks;
    expect(b.inlines[0].style).toMatchObject({ fontFamily: 'Calibri', fontSize: 12 });
    expect(b.style.alignment).toBe('justify');
    expect(b.style.marginBottom).toBeCloseTo(160 / 15);
    expect(b.style.lineHeight).toBeCloseTo(259 / 240);
    expect(b.style.marginTop).toBe(0);
    expect(b.style.authoredMarginTop).toBe(true);
  });

  it("falls back to Word's own defaults: single spacing, 10 pt Times New Roman", async () => {
    const doc = await load(p('Hi'), { styles: '<w:docDefaults/>' });
    expect(doc.blocks[0].inlines[0].style).toMatchObject({ fontFamily: 'Times New Roman', fontSize: 10 });
    expect(doc.blocks[0].style).toMatchObject({ lineHeight: 1, marginBottom: 0, authoredLineHeight: true });
  });

  it('merges a basedOn chain, attribute by attribute, under direct formatting', async () => {
    const doc = await load(p('x', '<w:pStyle w:val="Child"/><w:spacing w:before="300"/>', '<w:i/>'), {
      styles: DEFAULTS
        + style('Base', 'Base', '<w:pPr><w:spacing w:before="150" w:after="30"/></w:pPr><w:rPr><w:b/><w:color w:val="112233"/></w:rPr>')
        + style('Child', 'Child', '<w:basedOn w:val="Base"/><w:rPr><w:sz w:val="40"/></w:rPr>'),
    });
    const [b] = doc.blocks;
    expect(b.inlines[0].style).toMatchObject({ bold: true, italic: true, fontSize: 20, color: '#112233' });
    expect(b.style.marginTop).toBeCloseTo(20);
    expect(b.style.marginBottom).toBeCloseTo(2);
  });

  it('survives a basedOn cycle', async () => {
    const doc = await load(p('x', '<w:pStyle w:val="A"/>'), {
      styles: style('A', 'A', '<w:basedOn w:val="B"/><w:rPr><w:b/></w:rPr>') + style('B', 'B', '<w:basedOn w:val="A"/>'),
    });
    expect(doc.blocks[0].inlines[0].style.bold).toBe(true);
  });

  it('applies character styles, toggling bold against a bold paragraph style', async () => {
    const doc = await load(
      p('a', '', '<w:rStyle w:val="Strong"/>') + p('b', '<w:pStyle w:val="H"/>', '<w:rStyle w:val="Strong"/>'),
      { styles: style('Strong', 'Strong', '<w:rPr><w:b/></w:rPr>', 'character') + style('H', 'H', '<w:rPr><w:b/></w:rPr>') },
    );
    expect(doc.blocks[0].inlines[0].style.bold).toBe(true);
    expect(doc.blocks[1].inlines[0].style.bold).toBeFalsy();
  });

  it('resolves theme fonts, and the East Asian slot for Korean text', async () => {
    const doc = await load(p('Latin') + p('한글 2024'), {
      styles: '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:eastAsiaTheme="minorEastAsia"/></w:rPr></w:rPrDefault></w:docDefaults>',
      theme: '<a:minorFont><a:latin typeface="Aptos"/><a:ea typeface=""/><a:font script="Hang" typeface="맑은 고딕"/></a:minorFont>',
      settings: '<w:themeFontLang w:val="en-US" w:eastAsia="ko-KR"/>',
    });
    expect(doc.blocks[0].inlines[0].style.fontFamily).toBe('Aptos');
    expect(doc.blocks[1].inlines[0].style.fontFamily).toBe('맑은 고딕');
  });

  it('reads headings and titles from the style name, not a numeric id', async () => {
    const doc = await load(
      p('t', '<w:pStyle w:val="9"/>') + p('h', '<w:pStyle w:val="2"/>') + p('n', '<w:pStyle w:val="3"/>')
        + p('c', '<w:pStyle w:val="Custom"/>') + p('u', '<w:pStyle w:val="Heading3"/>'),
      {
        styles: style('9', 'Title', '') + style('2', 'heading 1', '') + style('3', 'Body Text', '')
          + style('Custom', 'My Heading', '<w:basedOn w:val="2"/>'),
      },
    );
    expect(doc.blocks.map((b) => [b.type, b.headingLevel])).toEqual([
      ['title', undefined], ['heading', 1], ['paragraph', undefined], ['heading', 1], ['heading', 3],
    ]);
  });

  it("does not let a named style's own bold or italic leak onto a heading", async () => {
    const doc = await load(p('h', '<w:pStyle w:val="H2"/>'), { styles: style('H2', 'heading 2', '') });
    expect(doc.blocks[0].inlines[0].style).toMatchObject({ bold: false, italic: false });
  });

  it('imports hanging indents and exact line pitch', async () => {
    const doc = await load(p('x', '<w:ind w:left="600" w:hanging="300"/><w:spacing w:line="400" w:lineRule="exact"/>'), { styles: DEFAULTS });
    expect(doc.blocks[0].style).toMatchObject({ marginLeft: 40, textIndent: -20, lineHeightPt: 20 });
  });

  it('honours contextualSpacing between paragraphs of one style', async () => {
    const cs = '<w:pStyle w:val="L"/>';
    const doc = await load(p('a', cs) + p('b', cs) + p('c'), {
      styles: DEFAULTS + style('L', 'List Paragraph', '<w:pPr><w:contextualSpacing/></w:pPr>'),
    });
    expect(doc.blocks[0].style.marginBottom).toBe(0);
    expect(doc.blocks[1].style.marginBottom).toBeCloseTo(160 / 15);
  });

  it('takes borders and cell paragraph spacing from the table style', async () => {
    const doc = await load(
      `<w:tbl><w:tblPr><w:tblStyle w:val="G"/></w:tblPr><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr><w:tc>${p('c')}</w:tc></w:tr></w:tbl>`,
      {
        styles: DEFAULTS + style('B', 'Base Grid', '<w:tblPr><w:tblBorders><w:top w:val="single" w:sz="8" w:color="FF0000"/></w:tblBorders></w:tblPr>', 'table')
          + style('G', 'Table Grid', '<w:basedOn w:val="B"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>', 'table'),
      },
    );
    const cell = doc.blocks[0].tableData!.rows[0].cells[0];
    expect(cell.style.borderTop).toMatchObject({ color: '#FF0000', style: 'solid' });
    expect(cell.blocks[0].style).toMatchObject({ marginBottom: 0, lineHeight: 1 });
  });
});

const lvl = (i: number, fmt: string, txt: string, extra = '') =>
  `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/>${extra}<w:lvlText w:val="${txt}"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
const abs = (id: number, levels: string) => `<w:abstractNum w:abstractNumId="${id}">${levels}</w:abstractNum>`;
const num = (id: number, a: number, over = '') => `<w:num w:numId="${id}"><w:abstractNumId w:val="${a}"/>${over}</w:num>`;
const np = (id: number, i = 0) => `<w:numPr><w:ilvl w:val="${i}"/><w:numId w:val="${id}"/></w:numPr>`;

/** What a reader sees before each paragraph, native label or text. */
const labels = (blocks: Block[]) => {
  const counters = computeListCounters(blocks);
  return blocks.map((b) => (b.type === 'list-item' ? `${counters.get(b.id) ?? '*'}|` : '') + text(b));
};

describe('DOCX import: lists', () => {
  it('imports numbered and bulleted paragraphs as list items with their margins', async () => {
    const doc = await load(p('one', np(1)) + p('sub', np(1, 1)) + p('two', np(1)) + p('dot', np(2)), {
      numbering: abs(0, lvl(0, 'decimal', '%1)') + lvl(1, 'lowerLetter', '%2.'))
        + abs(1, lvl(0, 'bullet', '\uF0A7', '').replace('</w:lvl>', '<w:rPr><w:rFonts w:ascii="Wingdings"/></w:rPr></w:lvl>'))
        + num(1, 0) + num(2, 1),
    });
    expect(labels(doc.blocks)).toEqual(['1)|one', 'a.|sub', '2)|two', '*|dot']);
    expect(doc.blocks[1]).toMatchObject({
      type: 'list-item', listKind: 'ordered', listLevel: 1,
      style: { marginLeft: 96, textIndent: -24 },
      marker: { marginLevel: 1, numbering: 'alphaLcPeriod' },
    });
    expect(doc.blocks[3]).toMatchObject({ listKind: 'unordered', marker: { char: '\uF0A7', fontFamily: 'Wingdings' } });
  });

  it('continues numbering across a plain paragraph, as Word does', async () => {
    const doc = await load(p('a', np(1)) + p('break') + p('b', np(1)) + p('c', np(1)), {
      numbering: abs(0, lvl(0, 'decimal', '%1.')) + num(1, 0),
    });
    expect(labels(doc.blocks)).toEqual(['1.|a', 'break', '2.|b', '3.|c']);
  });

  it('restarts for a num with startOverride', async () => {
    const doc = await load(p('a', np(1)) + p('b', np(1)) + p('x') + p('c', np(2)), {
      numbering: abs(0, lvl(0, 'decimal', '%1.')) + num(1, 0)
        + num(2, 0, '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride>'),
    });
    expect(labels(doc.blocks)).toEqual(['1.|a', '2.|b', 'x', '5.|c']);
  });

  it('keeps labels the model cannot count as text', async () => {
    const doc = await load(p('총칙', np(1)) + p('목적', np(1, 1)) + p('정의', np(1, 1)) + p('가항', np(2)), {
      numbering: abs(0, lvl(0, 'decimal', '제%1조') + lvl(1, 'decimal', '%1.%2')) + abs(1, lvl(0, 'ganada', '%1.')) + num(1, 0) + num(2, 1),
    });
    expect(doc.blocks.map((b) => text(b).replace(/\s/, ' '))).toEqual(['제1조 총칙', '1.1 목적', '1.2 정의', '가. 가항']);
    expect(doc.blocks.every((b) => b.type === 'paragraph')).toBe(true);
  });

  it('keeps a numbered heading a heading, with its number as text', async () => {
    const doc = await load(p('Intro', '<w:pStyle w:val="H1"/>') + p('Next', '<w:pStyle w:val="H1"/>'), {
      styles: style('H1', 'heading 1', `<w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>`),
      numbering: abs(0, lvl(0, 'decimal', '%1.', '<w:pStyle w:val="H1"/>')) + num(1, 0),
    });
    expect(doc.blocks.map((b) => [b.type, text(b).replace(/\s/, ' ')])).toEqual([['heading', '1. Intro'], ['heading', '2. Next']]);
  });

  it('treats numId 0 and an undefined num as no list', async () => {
    const doc = await load(p('a', np(0)) + p('b', np(77)), { numbering: abs(0, lvl(0, 'decimal', '%1.')) + num(1, 0) });
    expect(doc.blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph']);
  });

  it('numbers table cells natively only when the cell painter would agree', async () => {
    const cell = (inner: string) => `<w:tc>${inner}</w:tc>`;
    const doc = await load(
      `<w:tbl><w:tblGrid><w:gridCol w:w="1"/><w:gridCol w:w="1"/></w:tblGrid><w:tr>${cell(p('a', np(1)) + p('b', np(1)))}${cell(p('c', np(1)))}</w:tr></w:tbl>`,
      { numbering: abs(0, lvl(0, 'decimal', '%1.')) + num(1, 0) },
    );
    const [first, second] = doc.blocks[0].tableData!.rows[0].cells;
    expect(first.blocks.map((b) => b.type)).toEqual(['list-item', 'list-item']);
    expect(second.blocks[0].type).toBe('paragraph');
    expect(text(second.blocks[0])).toMatch(/^3\.\sc$/);
  });
});

const link = (id: string, target: string) => `<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${target}" TargetMode="External"/>`;

describe('DOCX import: hyperlinks', () => {
  const h = (attrs: string, t: string) => `<w:p><w:hyperlink ${attrs}><w:r><w:t>${t}</w:t></w:r></w:hyperlink><w:r><w:t>after</w:t></w:r></w:p>`;

  it('keeps external targets, with their fragment', async () => {
    const doc = await load(h('r:id="r1"', 'go') + h('r:id="r1" w:anchor="top"', 'go'), { rels: link('r1', 'https://example.com/a?b=1&amp;c=2') });
    expect(doc.blocks[0].inlines.map((i) => [i.text, i.style.href])).toEqual([['go', 'https://example.com/a?b=1&c=2'], ['after', undefined]]);
    expect(doc.blocks[1].inlines[0].style.href).toBe('https://example.com/a?b=1&c=2#top');
  });

  it('drops unsafe and internal targets but keeps the text', async () => {
    const doc = await load(h('r:id="r1"', 'x') + h('w:anchor="bm"', 'y'), { rels: link('r1', 'javascript:alert(1)') });
    for (const b of doc.blocks) {
      expect(b.inlines.every((i) => i.style.href === undefined)).toBe(true);
      expect(text(b)).toMatch(/after$/);
    }
  });

  it('reads HYPERLINK fields, complex and simple', async () => {
    const f = (t: string) => `<w:r><w:fldChar w:fldCharType="${t}"/></w:r>`;
    const doc = await load(
      `<w:p>${f('begin')}<w:r><w:instrText> HYPERLINK "https://example.com/" </w:instrText></w:r>${f('separate')}<w:r><w:t>go</w:t></w:r>${f('end')}<w:r><w:t>after</w:t></w:r></w:p>`
      + '<w:p><w:fldSimple w:instr=" HYPERLINK &quot;https://example.org/&quot; "><w:r><w:t>s</w:t></w:r></w:fldSimple></w:p>',
    );
    expect(doc.blocks[0].inlines.map((i) => [i.text, i.style.href])).toEqual([['go', 'https://example.com/'], ['after', undefined]]);
    expect(doc.blocks[1].inlines[0].style.href).toBe('https://example.org/');
  });
});

describe('DOCX import: images the editor cannot show', () => {
  const WMF = new Uint8Array(32);
  WMF.set([0xd7, 0xcd, 0xc6, 0x9a]);
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  const img = (id: string) => `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/><a:blip r:embed="${id}"/></wp:inline></w:drawing></w:r></w:p>`;
  const rel = (id: string, f: string) => `<Relationship Id="${id}" Type="${REL}/image" Target="media/${f}"/>`;
  const parts: Parts = {
    rels: rel('r1', 'a.wmf') + rel('r2', 'b.png'),
    files: { 'word/media/a.wmf': WMF, 'word/media/b.png': PNG },
  };
  /** Refuses what the backend refuses. */
  const strict = async (blob: Blob, name: string) => {
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(blob.type)) throw new Error('400');
    return `u/${name}`;
  };
  const srcs = (blocks: Block[]) => blocks.flatMap((b) => b.inlines).flatMap((i) => i.style.image?.src ?? []);

  it('skips and counts them instead of failing the import', async () => {
    const onImageSkipped = vi.fn();
    const doc = await load(img('r1') + img('r2') + p('text'), parts, strict, { onImageSkipped });
    expect(srcs(doc.blocks)).toEqual(['u/r2.png']);
    expect(text(doc.blocks[2])).toBe('text');
    expect(onImageSkipped).toHaveBeenCalledTimes(1);
  });

  it('converts them when a converter is supplied', async () => {
    const convertImage = vi.fn(async () => ({ bytes: PNG, mime: 'image/png' }));
    const doc = await load(img('r1'), parts, strict, { convertImage });
    expect(convertImage).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/wmf');
    expect(srcs(doc.blocks)).toEqual(['u/r1.png']);
  });

  it('skips an image whose conversion throws', async () => {
    const doc = await load(img('r1') + p('t'), parts, strict, { convertImage: async () => { throw new Error('bad'); } });
    expect(srcs(doc.blocks)).toEqual([]);
  });

  it('still fails when a supported image cannot be uploaded', async () => {
    await expect(load(img('r2'), parts, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
  });
});
