// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { ImageElement, ShapeElement } from '../../src/model/element';
import type { SlidesDocument } from '../../src/model/presentation';
import { slideStaticElements } from '../../src/model/presentation';
import { importPptx } from '../../src/import/pptx/index';
import { exportPptx } from '../../src/export/pptx/index';
import { collectFontFamilies } from '../../src/model/font-usage';
import {
  imageSrcsToPreload,
  prepareExportLayouts,
  resolveDeckImages,
} from '../../src/export/pdf';
import { lintSlides } from '../../src/lint/index';
import { MemSlidesStore } from '../../src/store/memory';
import { asCtx, createCtxSpy } from '../../src/view/canvas/ctx-spy';
import '../../src/view/canvas/test-canvas-env';
import { drawSlide } from '../../src/view/canvas/slide-renderer';
import { fromDataUrl } from '../export/pptx/normalize';
import {
  buildOfficePptx,
  DEFAULT_SLIDE,
  para,
  picture,
  rect,
  sp,
  tx,
  xfrm,
} from '../import/pptx/__fixtures__/build-office-pptx';

const LOGO = 'data:image/png;base64,iVBORw0KGgo=';

/** Two slides under a master bar + logo and a layout bar; slide 2 hides them. */
async function deck(): Promise<SlidesDocument> {
  const bytes = await buildOfficePptx({
    masterShapes: rect(0, 0, 12192000, 635000, 'FF0000') + picture('rImg', 0, 0, 635000, 635000),
    layoutShapes: rect(0, 6223000, 12192000, 635000, '00FF00'),
    slides: [{ shapes: DEFAULT_SLIDE }, { shapes: DEFAULT_SLIDE, attrs: 'showMasterSp="0"' }],
  });
  return (await importPptx(bytes, { uploadImage: async () => LOGO })).document;
}

function painted(doc: SlidesDocument, slide: number, viewport?: { x: number; y: number; scale: number }): string[] {
  const ctx = createCtxSpy();
  const fills: string[] = [];
  let style = '';
  Object.defineProperty(ctx, 'fillStyle', {
    get: () => style,
    set: (v: string) => {
      style = v;
      fills.push(String(v).toLowerCase());
    },
  });
  drawSlide(asCtx(ctx), doc.slides[slide], doc, {
    hostWidth: 1920,
    hostHeight: 1080,
    dpr: 1,
    ...(viewport ? { viewport } : {}),
  } as Parameters<typeof drawSlide>[3]);
  return fills;
}

describe('layout static elements', () => {
  it('paint behind the slide content, and only on slides of that layout', async () => {
    const doc = await deck();
    const fills = painted(doc, 0);
    const bar = fills.indexOf('#ff0000');
    expect(bar).toBeGreaterThan(-1);
    expect(fills.indexOf('#00ff00')).toBeGreaterThan(bar);
    // The title's accent1 comes after both.
    expect(fills.indexOf('#4472c4')).toBeGreaterThan(fills.indexOf('#00ff00'));
    expect(painted(doc, 1)).not.toContain('#ff0000');
  });

  it('do not paint on a board', async () => {
    expect(painted(await deck(), 0, { x: 0, y: 0, scale: 1 })).not.toContain('#ff0000');
  });

  it('survive PPTX export and re-import without duplication', async () => {
    const a = await deck();
    const bytes = await exportPptx(a, { fetchImage: fromDataUrl });
    const back = (
      await importPptx(bytes.slice().buffer as ArrayBuffer, { uploadImage: async () => LOGO })
    ).document;
    const shapes = (d: SlidesDocument, i: number) =>
      slideStaticElements(d.slides[i], d).map((e) => [e.type, Math.round(e.frame.y)]);
    expect(shapes(back, 0)).toEqual([
      ['shape', 0],
      ['image', 0],
      ['shape', 980],
    ]);
    expect(shapes(back, 1)).toEqual([]);
    expect(back.slides.map((s) => s.elements.length)).toEqual([2, 2]);
    expect(back.layouts.find((l) => l.staticElements.length)?.name).toBe('Title and Content');
  });

  it('reach the PDF export: fonts, fetched images and preloads', async () => {
    const doc = await deck();
    const layout = doc.layouts.find((l) => l.staticElements.length > 0)!;
    const logo = layout.staticElements.find((e): e is ImageElement => e.type === 'image')!;
    logo.data.src = 'https://cdn.test/logo.png';
    const { map } = await resolveDeckImages(doc, async () => {
      throw new Error('forbidden');
    });
    const rewritten = map.get('https://cdn.test/logo.png');
    expect(rewritten).toMatch(/^data:/);
    const exportDoc = prepareExportLayouts(doc, map);
    expect(imageSrcsToPreload(exportDoc.slides[0], exportDoc)).toEqual([rewritten]);
    expect(logo.data.src).toBe('https://cdn.test/logo.png');

    (layout.staticElements[0] as ShapeElement).data.text = {
      blocks: [
        {
          ...doc.slides[0].elements.flatMap((e) => (e.type === 'text' ? e.data.blocks : []))[0],
          inlines: [{ text: 'ACME', style: { fontFamily: 'Pacifico' } }],
        },
      ],
    };
    expect(collectFontFamilies(doc)).toContain('Pacifico');
  });

  it('scale with the deck height', async () => {
    const store = new MemSlidesStore(await deck());
    store.batch(() => store.setSlideHeight(1440));
    const doc = store.read();
    const ys = slideStaticElements(doc.slides[0], doc).map((e) => Math.round(e.frame.y));
    expect(ys).toEqual([0, 0, 1307]);
  });

  it('carry over to a new slide on the same layout', async () => {
    const store = new MemSlidesStore(await deck());
    const layoutId = store.read().slides[0].layoutId;
    let id = '';
    store.batch(() => {
      id = store.addSlide(layoutId);
    });
    const doc = store.read();
    const added = doc.slides.find((s) => s.id === id)!;
    expect(slideStaticElements(added, doc)).toHaveLength(3);
  });

  it('count as the backdrop of the text over them when linting contrast', async () => {
    const white = '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>';
    const box = sp('', xfrm(0, 0, 6096000, 1270000), tx(para('White on a dark panel', '', white)));
    const load = async (panel: string) =>
      (
        await importPptx(
          await buildOfficePptx({
            layoutShapes: panel,
            slides: [{ shapes: box }],
          }),
        )
      ).document;
    const contrast = (d: SlidesDocument) =>
      lintSlides(d).filter((f) => f.rule === 'contrast').length;
    expect(contrast(await load(''))).toBe(1);
    expect(contrast(await load(rect(0, 0, 12192000, 6858000, '000000')))).toBe(0);
  });
});
