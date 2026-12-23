// @vitest-environment jsdom
/**
 * XML dialect of Canva's PPTX export: booleans are spelled `true` / `false`
 * (both spellings are legal `xsd:boolean`), and lines are `<p:sp>` with
 * `prst="line"` rather than `<p:cxnSp>`.
 */
import { describe, expect, it } from 'vitest';
import { attrBool, parseXml } from '../../../src/import/pptx/xml';
import { emuScale, parseXfrm } from '../../../src/import/pptx/geometry';
import { ImportReport } from '../../../src/import/pptx/report';
import { parseSpTree } from '../../../src/import/pptx/shape';
import type { SlideParseContext } from '../../../src/import/pptx/shape';

const NS =
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';

const el = (xml: string) => parseXml(xml).documentElement;

function makeCtx(): SlideParseContext {
  return {
    archive: { readText: async () => undefined, readBytes: async () => undefined, list: () => [] },
    slidePartPath: 'ppt/slides/slide1.xml',
    rels: new Map(),
    scale: emuScale({ cx: 18_288_000, cy: 10_287_000 }),
    report: new ImportReport(),
    idMap: new Map(),
    shapeKindByPptxId: new Map(),
    placeholderSizes: new Map(),
    clrMap: new Map(),
  };
}

describe('attrBool', () => {
  it('reads both xsd:boolean spellings and leaves absent undefined', () => {
    const n = el('<x a="1" b="true" c="0" d="false" e="maybe"/>');
    expect(['a', 'b', 'c', 'd', 'e', 'f'].map((k) => attrBool(n, k))).toEqual([
      true, true, false, false, undefined, undefined,
    ]);
  });
});

describe('Canva dialect', () => {
  it('honours flipH="true" / flipV="true"', () => {
    const xfrm = el(
      `<a:xfrm ${NS} flipH="true" flipV="true"><a:off x="0" y="0"/><a:ext cx="100000" cy="100000"/></a:xfrm>`,
    );
    const frame = parseXfrm(xfrm, emuScale({ cx: 18_288_000, cy: 10_287_000 }));
    expect(frame.flipH).toBe(true);
    expect(frame.flipV).toBe(true);
  });

  it('honours txBox="true" and b="true"', async () => {
    const tree = el(`<p:spTree ${NS}><p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr txBox="true"/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100000" cy="100000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr>
      <p:txBody><a:bodyPr/><a:p><a:r><a:rPr b="true" i="false"/><a:t>Hi</a:t></a:r></a:p></p:txBody>
    </p:sp></p:spTree>`);
    const [text] = await parseSpTree(tree, makeCtx());
    expect(text.type).toBe('text');
    if (text.type !== 'text') return;
    const style = text.data.blocks[0].inlines[0].style;
    expect(style.bold).toBe(true);
    expect(style.italic).toBeUndefined();
  });

  it('imports a prst="line" <p:sp> as a connector', async () => {
    const tree = el(`<p:spTree ${NS}><p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="AutoShape 2"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="0" y="952500"/><a:ext cx="9144000" cy="0"/></a:xfrm>
        <a:prstGeom prst="line"><a:avLst/></a:prstGeom>
        <a:ln cap="flat" w="38100"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>
          <a:prstDash val="solid"/><a:headEnd type="none"/><a:tailEnd type="none"/></a:ln></p:spPr>
    </p:sp></p:spTree>`);
    const ctx = makeCtx();
    const [line] = await parseSpTree(tree, ctx);
    expect(line.type).toBe('connector');
    if (line.type !== 'connector') return;
    expect(line.routing).toBe('straight');
    expect(line.start).toEqual({ kind: 'free', x: 0, y: 100 });
    expect(line.end).toEqual({ kind: 'free', x: 960, y: 100 });
    expect(line.stroke?.color).toEqual({ kind: 'srgb', value: '#FF0000' });
    expect(ctx.report.unknownShapes).toBe(0);
  });
});
