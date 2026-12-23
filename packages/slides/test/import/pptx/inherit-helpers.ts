import type { Element as SlideElement } from '../../../src/model/element';
import type { Block } from '@wafflebase/docs';
import type { Inheritance } from '../../../src/import/pptx/inherit';
import { ImportReport } from '../../../src/import/pptx/report';
import { parseSpTree } from '../../../src/import/pptx/shape';
import { child, parseXml } from '../../../src/import/pptx/xml';

const NS =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';

/** A frameless `<p:sp>` placeholder with one paragraph per entry of `paragraphs`. */
export function slidePlaceholder(ph: string, paragraphs = '<a:p><a:r><a:t>x</a:t></a:r></a:p>'): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="ph"/><p:cNvSpPr/><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr>` +
    `<p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`
  );
}

/** Import slide `shapes` against what a layout or master makes them inherit. */
export function parseShapes(
  shapes: string,
  inherit: Inheritance,
  scale = { sx: 1, sy: 1 },
): Promise<SlideElement[]> {
  const root = parseXml(`<p:cSld ${NS}><p:spTree>${shapes}</p:spTree></p:cSld>`).documentElement;
  return parseSpTree(child(root, 'spTree')!, {
    archive: { readText: async () => undefined, readBytes: async () => undefined, list: () => [] },
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: new Map(),
    scale,
    report: new ImportReport(),
    idMap: new Map(),
    shapeKindByPptxId: new Map(),
    clrMap: new Map(),
    inherit,
  });
}

/** The text blocks of an element known to be a text box. */
export function blocksOf(el: SlideElement): Block[] {
  if (el.type !== 'text') throw new Error(`expected text, got ${el.type}`);
  return el.data.blocks;
}
