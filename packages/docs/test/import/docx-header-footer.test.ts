// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { getEffectiveDimensions, type HeaderFooter, type Inline, type PageSetup } from '../../src/model/types.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** `parts` maps a part name such as `header1` to the XML inside its root. */
async function load(body: string, parts: Record<string, string> = {}, opts: { settings?: string; targetPrefix?: string; numbering?: string } = {}) {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`);
  const rels = Object.keys(parts).map((name) =>
    `<Relationship Id="${name}" Type="${REL}/${name.replace(/\d+$/, '')}" Target="${opts.targetPrefix ?? ''}${name}.xml"/>`);
  zip.file('word/_rels/document.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
  for (const [name, xml] of Object.entries(parts)) {
    const root = name.startsWith('header') ? 'hdr' : 'ftr';
    zip.file(`word/${name}.xml`, `<w:${root} ${NS}>${xml}</w:${root}>`);
  }
  if (opts.settings) zip.file('word/settings.xml', `<w:settings ${NS}>${opts.settings}</w:settings>`);
  if (opts.numbering) zip.file('word/numbering.xml', `<w:numbering ${NS}>${opts.numbering}</w:numbering>`);
  return DocxImporter.import(await zip.generateAsync({ type: 'arraybuffer' }));
}

const run = (inner: string, rPr = '') => `<w:r><w:rPr>${rPr}</w:rPr>${inner}</w:r>`;
const t = (text: string, rPr = '') => run(`<w:t xml:space="preserve">${text}</w:t>`, rPr);
const p = (inner: string, pPr = '') => `<w:p><w:pPr>${pPr}</w:pPr>${inner}</w:p>`;
const mark = (type: string) => run(`<w:fldChar w:fldCharType="${type}"/>`);
const instr = (text: string) => run(`<w:instrText xml:space="preserve">${text}</w:instrText>`);
const field = (code: string, result: string) => mark('begin') + instr(code) + mark('separate') + result + mark('end');
const ref = (name: string, type = 'default') => `<w:${name.replace(/\d+$/, '')}Reference w:type="${type}" r:id="${name}"/>`;
const sect = (inner: string) => `<w:sectPr>${inner}</w:sectPr>`;

const inlines = (hf: HeaderFooter | undefined): Inline[] => hf?.blocks.flatMap((b) => b.inlines) ?? [];
/** Text with each live page number shown as `<#>`. */
const shown = (list: Inline[]) => list.map((i) => (i.style.pageNumber ? `<${i.text}>` : i.text)).join('');
const footer = async (inner: string) => inlines((await load(p(t('body')) + sect(ref('footer1')), { footer1: p(inner) })).footer);

describe('DOCX page orientation', () => {
  const size = (doc: { pageSetup?: PageSetup }) => getEffectiveDimensions(doc.pageSetup!);
  const paper = (attrs: string) => load(p(t('a')) + sect(`<w:pgSz ${attrs}/>`));

  it('keeps a page the way it is turned, there and back', async () => {
    // Word stores the width and height of the page as turned.
    const doc = await paper('w:w="15840" w:h="12240" w:orient="landscape"');
    expect(size(doc)).toEqual({ width: 1056, height: 816 });
    expect(doc.pageSetup!.orientation).toBe('landscape');
    const zip = await JSZip.loadAsync(await DocxExporter.export(doc));
    expect(await zip.file('word/document.xml')!.async('string')).toContain('<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>');
  });

  it('goes by the size when the orientation is missing', async () => {
    expect(size(await paper('w:w="15840" w:h="12240"'))).toEqual({ width: 1056, height: 816 });
  });
});

describe('DOCX import: page number fields', () => {
  it('turns a PAGE field into one page number with the style of its result', async () => {
    const list = await footer(t('Page ') + field(' PAGE   \\* MERGEFORMAT ', t('1', '<w:b/>') + t('2')) + t(' end'));
    expect(shown(list)).toBe('Page <#> end');
    expect(list.find((i) => i.style.pageNumber)!.style.bold).toBe(true);
  });

  it('reads an instruction split over runs, and a field inside one run', async () => {
    expect(shown(await footer(mark('begin') + instr('PA') + instr('GE') + mark('separate') + t('3') + mark('end')))).toBe('<#>');
    expect(shown(await footer(run('<w:t>a</w:t><w:fldChar w:fldCharType="begin"/><w:instrText>page</w:instrText>'
      + '<w:fldChar w:fldCharType="separate"/><w:t>1</w:t><w:fldChar w:fldCharType="end"/><w:t>b</w:t>')))).toBe('a<#>b');
  });

  it('shows a number for a field without a cached result', async () => {
    expect(shown(await footer(t('a') + mark('begin') + instr('PAGE') + mark('end') + t('b')))).toBe('a<#>b');
    expect(shown(await footer(t('a') + field('PAGE', '') + t('b')))).toBe('a<#>b');
  });

  it('reads simple fields', async () => {
    const list = await footer(`<w:fldSimple w:instr=" PAGE ">${t('1', '<w:i/>')}${t('0')}</w:fldSimple>${t('/')}`
      + `<w:fldSimple w:instr=" NUMPAGES ">${t('12')}</w:fldSimple>`);
    expect(shown(list)).toBe('<#>/12');
    expect(list[0].style.italic).toBe(true);
  });

  it('reads a simple field without a cached result', async () => {
    for (const inner of ['', '<w:r/>', '<w:r/><w:r/>']) {
      expect(shown(await footer(`${t('a')}<w:fldSimple w:instr="PAGE">${inner}</w:fldSimple>${t('b')}`))).toBe('a<#>b');
    }
  });

  it('keeps the cached text of other fields', async () => {
    expect(shown(await footer(field('PAGEREF _Toc1', t('7')) + field('NUMPAGES', t('9')) + field('SECTIONPAGES', t('4'))))).toBe('794');
  });

  it('drops every kind of character in the cached result', async () => {
    expect(shown(await footer(field('PAGE', run('<w:noBreakHyphen/><w:t>1</w:t><w:noBreakHyphen/><w:cr/>'))))).toBe('<#>');
  });

  it('leaves out a PAGE field that only feeds another field', async () => {
    const outer = mark('begin') + instr('IF ') + field('PAGE', t('3')) + instr(' = 1 "a" "b"') + mark('separate') + t('b') + mark('end');
    expect(shown(await footer(outer))).toBe('b');
  });

  it('ignores a deleted field', async () => {
    expect(shown(await footer(`<w:moveFrom>${field('PAGE', t('1'))}</w:moveFrom>${t('x')}`))).toBe('x');
  });

  it('works in a header table and keeps a list label plain text', async () => {
    const table = `<w:tbl><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr><w:tc>${p(field('PAGE', t('1')))}</w:tc></w:tr></w:tbl>`;
    const label = p(field('PAGE', t('1')), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>');
    const doc = await load(sect(ref('header1')), { header1: table + label }, {
      numbering: '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="No %1"/></w:lvl></w:abstractNum>'
        + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>',
    });
    const [tbl, para] = doc.header!.blocks;
    expect(shown(tbl.tableData!.rows[0].cells[0].blocks[0].inlines)).toBe('<#>');
    expect(shown(para.inlines)).toMatch(/^No 1\s<#>$/);
  });

  it('keeps the cached number in the body, where the editor cannot count', async () => {
    const doc = await load(p(field('PAGE', t('5'))));
    expect(shown(doc.blocks[0].inlines)).toBe('5');
  });
});

describe('DOCX import: which header and footer', () => {
  const parts = { header1: p(t('one')), header2: p(t('two')), footer1: p(t('foot')) };
  const text = (hf: HeaderFooter | undefined) => shown(inlines(hf));

  it('inherits a reference the last section leaves out', async () => {
    const doc = await load(p(t('a'), sect(ref('header1') + ref('footer1'))) + p(t('b')) + sect(''), parts);
    expect([text(doc.header), text(doc.footer)]).toEqual(['one', 'foot']);
  });

  it('takes the part most of the text has, the later one on a tie', async () => {
    const two = (a: string, b: string) => load(p(t(a), sect(ref('header1'))) + p(t(b)) + sect(ref('header2')), parts);
    expect(text((await two('long long text', 'b')).header)).toBe('one');
    expect(text((await two('a', 'long long text')).header)).toBe('two');
    expect(text((await two('a', 'b')).header)).toBe('two');
  });

  it('uses first-page and even-page parts only where Word shows them', async () => {
    const one = (inner: string, settings?: string) => load(p(t('a')) + sect(inner), parts, { settings });
    expect((await one(ref('header1', 'first'))).header).toBeUndefined();
    expect((await one(ref('header1', 'first'))).firstHeader).toBeUndefined();
    const first = await one(`${ref('header1', 'first')}<w:titlePg/>`);
    expect([first.header, text(first.firstHeader)]).toEqual([undefined, 'one']);
    expect((await one(ref('header1', 'even'))).evenHeader).toBeUndefined();
    const even = await one(ref('header1', 'even'), '<w:evenAndOddHeaders/>');
    expect([even.header, text(even.evenHeader)]).toEqual([undefined, 'one']);
    const both = await one(`${ref('header1', 'first')}${ref('header2')}<w:titlePg/>`);
    expect([text(both.header), text(both.firstHeader)]).toEqual(['two', 'one']);
  });

  it('leaves a first or even page without a part of its own empty', async () => {
    const doc = await load(p(t('a')) + sect(`${ref('header1')}${ref('footer1')}<w:titlePg/><w:pgMar w:header="360"/>`), parts,
      { settings: '<w:evenAndOddHeaders/>' });
    expect([text(doc.header), text(doc.footer)]).toEqual(['one', 'foot']);
    expect(doc.firstHeader).toEqual({ blocks: [], marginFromEdge: 24 });
    expect([doc.firstFooter, doc.evenHeader, doc.evenFooter].map((region) => region?.blocks)).toEqual([[], [], []]);
  });

  it('adds nothing to a document that shows the same on every page', async () => {
    const keys = async (inner: string, settings?: string) =>
      Object.keys(await load(p(t('a')) + sect(inner), parts, { settings })).filter((key) => /header|footer/i.test(key));
    expect(await keys(ref('header1'))).toEqual(['header']);
    expect(await keys('<w:titlePg/>', '<w:evenAndOddHeaders/>')).toEqual([]);
    expect(await keys(ref('header1') + ref('header1', 'first') + ref('header1', 'even') + '<w:titlePg/>', '<w:evenAndOddHeaders/>')).toEqual(['header']);
    expect(await keys(`${ref('header1')}${ref('header2', 'first')}<w:titlePg w:val="0"/>`)).toEqual(['header']);
  });

  it('shows on page one what the first section does', async () => {
    const two = (first: string, last: string) => load(p(t('a'), sect(first)) + p(t('long long text')) + sect(last), parts);
    const cover = await two('', ref('header1'));
    expect([text(cover.header), cover.firstHeader?.blocks]).toEqual(['one', []]);
    const other = await two(ref('header2'), ref('header1'));
    expect([text(other.header), text(other.firstHeader)]).toEqual(['one', 'two']);
    // A later section's own first page is not page one.
    const later = await two(ref('header1'), `${ref('header2', 'first')}<w:titlePg/>`);
    expect([text(later.header), later.firstHeader]).toEqual(['one', undefined]);
  });

  it('ignores references of a tracked section change', async () => {
    const doc = await load(p(t('a')) + sect(`${ref('header1')}<w:sectPrChange>${sect(ref('header2'))}</w:sectPrChange>`), parts);
    expect(text(doc.header)).toBe('one');
  });

  it('resolves absolute targets', async () => {
    const doc = await load(sect(ref('header1')), parts, { targetPrefix: '/word/' });
    expect(text(doc.header)).toBe('one');
  });
});

describe('DOCX import: frames in headers and footers', () => {
  const frame = (attrs: string) => `<w:framePr w:wrap="around" w:vAnchor="text" w:hAnchor="margin" ${attrs} w:y="1"/>`;
  const number = (attrs: string, pPr = '') => p(field('PAGE', t('1')), frame(attrs) + pPr);
  const lines = async (inner: string, type = 'default') => {
    const doc = await load(p(t('a')) + sect(ref('footer1', type)), { footer1: inner }, { settings: '<w:evenAndOddHeaders/>' });
    return (type === 'even' ? doc.evenFooter : doc.footer)!.blocks.map((b) => [shown(b.inlines), b.style.alignment]);
  };

  it('puts a framed page number where it stands, on the line of the empty paragraph after it', async () => {
    expect(await lines(number('w:xAlign="right"') + p(''))).toEqual([['<#>', 'right']]);
    expect(await lines(number('w:xAlign="center"') + p(''))).toEqual([['<#>', 'center']]);
  });

  it('mirrors inside and outside on even pages', async () => {
    expect(await lines(number('w:xAlign="outside"') + p(''))).toEqual([['<#>', 'right']]);
    expect(await lines(number('w:xAlign="outside"') + p(''), 'even')).toEqual([['<#>', 'left']]);
    expect(await lines(number('w:xAlign="inside"') + p(''), 'even')).toEqual([['<#>', 'right']]);
  });

  it('drops no paragraph with something in it, and none after a frame placed by distance', async () => {
    expect(await lines(number('w:xAlign="right"') + p(t('text')) + p(''))).toEqual([['<#>', 'right'], ['text', 'left'], ['', 'left']]);
    expect(await lines(number('w:x="900"') + p(''))).toHaveLength(2);
    expect(await lines(p(t('x')) + p(''))).toHaveLength(2);
  });
});

describe('DOCX import: header and footer distance', () => {
  const distances = async (attrs: string) => {
    const doc = await load(sect(`${ref('header1')}${ref('footer1')}<w:pgMar w:top="1440" w:bottom="1440" w:left="1440" w:right="1440" ${attrs}/>`),
      { header1: p(t('h')), footer1: p(t('f')) });
    return [doc.header!.marginFromEdge, doc.footer!.marginFromEdge];
  };

  it('reads w:header and w:footer', async () => {
    expect(await distances('w:header="360" w:footer="0"')).toEqual([24, 0]);
  });

  it('falls back to the default for missing or unusable values', async () => {
    expect(await distances('')).toEqual([48, 48]);
    expect(await distances('w:header="-500" w:footer="x"')).toEqual([48, 48]);
    // Off the page.
    expect(await distances('w:header="99999999" w:footer="15840"')).toEqual([48, 48]);
  });
});

/** jsdom's Blob has no arrayBuffer(). */
const bytesOf = (blob: Blob) => new Promise<ArrayBuffer>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as ArrayBuffer);
  reader.onerror = () => reject(reader.error);
  reader.readAsArrayBuffer(blob);
});

describe('DOCX export: headers and footers', () => {
  it('round-trips first-page and even-page parts, empty ones included', async () => {
    const source = await load(
      p(t('a')) + sect(`${ref('header1')}${ref('footer1')}${ref('header2', 'first')}${ref('footer2', 'even')}${ref('header1', 'even')}<w:titlePg/>`),
      { header1: p(t('h')), header2: p(t('cover')), footer1: p(t('f')), footer2: p(t('even') + '<w:r><w:tab/></w:r>') },
      { settings: '<w:defaultTabStop w:val="900"/><w:evenAndOddHeaders/>' },
    );
    expect(Object.keys(source).filter((key) => /header|footer/i.test(key)).sort())
      .toEqual(['evenFooter', 'firstFooter', 'firstHeader', 'footer', 'header']);
    const bytes = await bytesOf(await DocxExporter.export(source));
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml.match(/<w:(?:header|footer)Reference w:type="\w+"/g)).toEqual([
      '<w:headerReference w:type="default"', '<w:footerReference w:type="default"', '<w:headerReference w:type="first"',
      '<w:headerReference w:type="even"', '<w:footerReference w:type="even"',
    ]);
    const types = await zip.file('[Content_Types].xml')!.async('string');
    for (const part of ['header1', 'header2', 'footer1', 'footer2', 'settings']) {
      expect(zip.file(`word/${part}.xml`)).not.toBeNull();
      expect(types).toContain(`/word/${part}.xml`);
    }
    // One settings part says both, though the tab is only in the even footer.
    expect(types.match(/settings\.xml/g)).toHaveLength(1);
    expect(await zip.file('word/settings.xml')!.async('string')).toContain('<w:defaultTabStop w:val="900"/><w:evenAndOddHeaders/>');
    const again = await DocxImporter.import(bytes);
    const texts = (doc: typeof source) => (['header', 'footer', 'firstHeader', 'firstFooter', 'evenHeader', 'evenFooter'] as const)
      .map((key) => doc[key] && shown(inlines(doc[key])));
    expect(texts(again)).toEqual(['h', 'f', 'cover', '', undefined, 'even\t']);
    expect(texts(again)).toEqual(texts(source));
  });

  it('writes neither settings nor a title page for a document without them', async () => {
    const zip = await JSZip.loadAsync(await bytesOf(await DocxExporter.export(await load(p(t('a')) + sect(ref('header1')), { header1: p(t('h')) }))));
    expect(zip.file('word/settings.xml')).toBeNull();
    expect(await zip.file('word/document.xml')!.async('string')).not.toContain('titlePg');
  });

  it('round-trips page numbers and distances', async () => {
    const source = await load(
      sect(`${ref('header1')}${ref('footer1')}<w:pgMar w:header="360" w:footer="300"/>`),
      { header1: p(t('h')), footer1: p(t('- ') + field('PAGE', t('1', '<w:b/>')) + t(' -')) },
    );
    const bytes = await bytesOf(await DocxExporter.export(source));
    const again = await DocxImporter.import(bytes);
    expect([again.header!.marginFromEdge, again.footer!.marginFromEdge]).toEqual([24, 20]);
    expect(shown(inlines(again.footer))).toBe('- <#> -');
    expect(inlines(again.footer)[1].style.bold).toBe(true);
  });
});
