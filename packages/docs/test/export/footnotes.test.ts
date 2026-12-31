// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { DocxExporter } from '../../src/export/docx-exporter.js';
import { HwpxExporter } from '../../src/export/hwpx/index.js';
import { DocxImporter } from '../../src/import/docx-importer.js';
import { HwpImporter } from '../../src/import/hwp/index.js';
import { footnoteReference } from '../../src/model/footnotes.js';
import { createTableBlock, DEFAULT_BLOCK_STYLE, type Block, type Document, type Inline } from '../../src/model/types.js';
import { serializeMarkdown } from '../../src/serialize/markdown.js';
import { serializeText } from '../../src/serialize/text.js';

// jsdom's Blob shim lacks arrayBuffer(); polyfill via FileReader.
if (typeof Blob.prototype.arrayBuffer !== 'function') {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Blob.prototype as any).arrayBuffer = function arrayBuffer(this: Blob): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

let ids = 0;
const para = (...inlines: (string | Inline)[]): Block => ({
  id: `b${ids++}`, type: 'paragraph', style: { ...DEFAULT_BLOCK_STYLE },
  inlines: inlines.map((inline) => (typeof inline === 'string' ? { text: inline, style: {} } : inline)),
});
const picture: Inline = { text: '\ufffc', style: { image: { src: 'a.png', width: 20, height: 10 } } };
const fetchPng = async () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])]);

/** Two notes, the second referred to from a table, and stored the other way round. */
function noted(): Document {
  const table = createTableBlock(1, 1);
  table.tableData!.rows[0].cells[0].blocks = [para('cell', footnoteReference('two'))];
  return {
    blocks: [para('one', footnoteReference('one'), ' goes on'), table, para('end')],
    footnotes: {
      suffix: ')', spaceAbove: 20, spaceBelow: 8, spaceBetween: 2,
      notes: [
        { id: 'two', blocks: [para('Second')] },
        { id: 'one', blocks: [para('First'), para('and more')] },
      ],
    },
  };
}

const textOf = (blocks: Block[]) => blocks.map(({ inlines }) => inlines.map(({ text }) => text).join(''));
const cellBlocks = (doc: Document) => doc.blocks.find(({ type }) => type === 'table')!.tableData!.rows[0].cells[0].blocks;
/** The texts of the notes, in the order the body refers to them. */
function cited(doc: Document): string[][] {
  const refs = [...doc.blocks, ...cellBlocks(doc)].flatMap(({ inlines }) => inlines).flatMap(({ style }) => style.footnote ?? []);
  return refs.map((id) => textOf(doc.footnotes!.notes.find((note) => note.id === id)!.blocks));
}

async function docx(doc: Document) {
  const bytes = await (await DocxExporter.export(doc, fetchPng)).arrayBuffer();
  return { zip: await JSZip.loadAsync(bytes), again: await DocxImporter.import(bytes, async () => 'a.png') };
}

async function hwpx(doc: Document) {
  const bytes = await (await HwpxExporter.export(doc, fetchPng)).blob.arrayBuffer();
  const zip = await JSZip.loadAsync(bytes);
  return { xml: await zip.file('Contents/section0.xml')!.async('string'), again: (await HwpImporter.import(bytes)).document };
}

describe('footnotes in a DOCX file', () => {
  it('come back at the same places', async () => {
    const { zip, again } = await docx(noted());
    expect(cited(again)).toEqual([['First', 'and more'], ['Second']]);
    expect(textOf(again.blocks)[0]).toBe('one* goes on');
    expect(await zip.file('[Content_Types].xml')!.async('string')).toContain('/word/footnotes.xml');
    expect(await zip.file('word/_rels/document.xml.rels')!.async('string')).toContain('Target="footnotes.xml"');
    const xml = await zip.file('word/footnotes.xml')!.async('string');
    expect(xml.match(/<w:footnoteRef\/>/g)).toHaveLength(2);
    expect(xml).toContain('w:type="continuationSeparator"');
  });

  it('are no part of a file without any', async () => {
    const { zip } = await docx({ blocks: [para('text')], footnotes: { notes: [{ id: 'lost', blocks: [para('x')] }] } });
    expect(zip.file('word/footnotes.xml')).toBeNull();
  });

  it('keep a picture, and a table that starts one', async () => {
    const doc = noted();
    doc.footnotes!.notes[1].blocks = [createTableBlock(1, 1), para(picture)];
    const { zip, again } = await docx(doc);
    expect(await zip.file('word/_rels/footnotes.xml.rels')!.async('string')).toContain('/image"');
    const [first] = again.footnotes!.notes;
    expect(first.blocks.map(({ type }) => type)).toContain('table');
    expect(first.blocks.some(({ inlines }) => inlines.some(({ style }) => style.image))).toBe(true);
  });

  it('are referred to once each, and never from a header', async () => {
    const doc = noted();
    doc.blocks.push(para('again', footnoteReference('one')));
    doc.header = { blocks: [para('head', footnoteReference('one'))], marginFromEdge: 48 };
    const { zip } = await docx(doc);
    expect((await zip.file('word/document.xml')!.async('string')).match(/<w:footnoteReference /g)).toHaveLength(2);
    expect(await zip.file('word/header1.xml')!.async('string')).not.toContain('footnoteReference');
  });
});

describe('footnotes in a HWPX file', () => {
  it('come back at the same places, with their format', async () => {
    const { xml, again } = await hwpx(noted());
    expect(cited(again)).toEqual([['First', 'and more'], ['Second']]);
    expect(textOf(again.blocks)[0]).toBe('one* goes on');
    expect(xml.match(/<hp:footNote number="\d" suffixChar="41"/g)).toEqual(['<hp:footNote number="1" suffixChar="41"', '<hp:footNote number="2" suffixChar="41"']);
    expect(again.footnotes).toMatchObject({ suffix: ')', spaceAbove: 20, spaceBelow: 8, spaceBetween: 2 });
  });

  it('have a number without anything behind it where the document does', async () => {
    const doc = noted();
    delete doc.footnotes!.suffix;
    const { xml, again } = await hwpx(doc);
    expect(xml).not.toContain('<hp:footNote number="1" suffixChar');
    expect(again.footnotes!.suffix).toBeUndefined();
  });

  it('are written once each, and never in a header', async () => {
    const doc = noted();
    doc.blocks.push(para('again', footnoteReference('one')));
    doc.header = { blocks: [para('head', footnoteReference('one'))], marginFromEdge: 48 };
    const { xml, again } = await hwpx(doc);
    expect(xml.match(/<hp:footNote /g)).toHaveLength(2);
    expect(cited(again)).toEqual([['First', 'and more'], ['Second']]);
  });
});

describe('footnotes in text', () => {
  it('follow the body in Markdown', () => {
    expect(serializeMarkdown(noted())).toBe(
      'one[^1] goes on\n\n| cell[^2] |\n| --- |\n\nend\n\n[^1]: First\n\n    and more\n\n[^2]: Second',
    );
  });

  it('follow the body in plain text', () => {
    expect(serializeText(noted())).toBe('one1) goes on\ncell2)\nend\n1) First\nand more\n2) Second');
  });
});
