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
    expect(text((await one(`${ref('header1', 'first')}<w:titlePg/>`)).header)).toBe('one');
    expect((await one(ref('header1', 'even'))).header).toBeUndefined();
    expect(text((await one(ref('header1', 'even'), '<w:evenAndOddHeaders/>')).header)).toBe('one');
    expect(text((await one(`${ref('header1', 'first')}${ref('header2')}<w:titlePg/>`)).header)).toBe('two');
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

describe('DOCX export: headers and footers', () => {
  it('round-trips page numbers and distances', async () => {
    const source = await load(
      sect(`${ref('header1')}${ref('footer1')}<w:pgMar w:header="360" w:footer="300"/>`),
      { header1: p(t('h')), footer1: p(t('- ') + field('PAGE', t('1', '<w:b/>')) + t(' -')) },
    );
    const blob = await DocxExporter.export(source);
    // jsdom's Blob has no arrayBuffer().
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
    const again = await DocxImporter.import(bytes);
    expect([again.header!.marginFromEdge, again.footer!.marginFromEdge]).toEqual([24, 20]);
    expect(shown(inlines(again.footer))).toBe('- <#> -');
    expect(inlines(again.footer)[1].style.bold).toBe(true);
  });
});
