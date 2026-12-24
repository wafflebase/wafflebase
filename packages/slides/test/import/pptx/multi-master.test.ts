// @vitest-environment jsdom
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { importPptx } from '../../../src/import/pptx/index';
import { exportPptx } from '../../../src/export/pptx/index';
import type { ShapeElement, TextElement } from '../../../src/model/element';
import { migrateDocument } from '../../../src/model/migrate';
import {
  resolveBackgroundFill,
  slideMaster,
  slideStaticElements,
  slideTheme,
  type SlidesDocument,
} from '../../../src/model/presentation';
import { resolveColor, type ThemeColor } from '../../../src/model/theme';
import { MemSlidesStore } from '../../../src/store/memory';
import { asCtx, createCtxSpy } from '../../../src/view/canvas/ctx-spy';
import '../../../src/view/canvas/test-canvas-env';
import { drawSlide } from '../../../src/view/canvas/slide-renderer';
import { fromDataUrl } from '../../export/pptx/normalize';
import {
  buildOfficePptx,
  DEFAULT_SLIDE,
  rect,
  sp,
  xfrm,
  type OfficeParts,
} from './__fixtures__/build-office-pptx';

const LOGO = 'data:image/png;base64,iVBORw0KGgo=';
const load = async (parts: OfficeParts): Promise<SlidesDocument> =>
  (await importPptx(await buildOfficePptx(parts), { uploadImage: async () => LOGO })).document;
const reload = async (doc: SlidesDocument): Promise<SlidesDocument> => {
  const bytes = await exportPptx(doc, { fetchImage: fromDataUrl });
  return (await importPptx(bytes.slice().buffer as ArrayBuffer, { uploadImage: async () => LOGO }))
    .document;
};

const BOX = `${xfrm(0, 0, 3000000, 1000000)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
const ACCENT_BOX = sp('', `${BOX}<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>`);
const TWO: OfficeParts = {
  masterShapes: rect(0, 0, 12192000, 635000, 'FF0000'),
  second: { masterShapes: rect(0, 6223000, 12192000, 635000, '0000FF') },
  slides: [{ shapes: DEFAULT_SLIDE + ACCENT_BOX }, { shapes: DEFAULT_SLIDE + ACCENT_BOX, master: 2 }],
};

/** The hex slide `i` shows for the color of its accent box. */
function boxColor(doc: SlidesDocument, i: number): string {
  const box = doc.slides[i].elements.find((e): e is ShapeElement => e.type === 'shape')!;
  return resolveColor(box.data.fill as ThemeColor, slideTheme(doc.slides[i], doc)!);
}
const background = (doc: SlidesDocument, i: number): string =>
  resolveColor(resolveBackgroundFill(doc.slides[i], doc) as ThemeColor, slideTheme(doc.slides[i], doc)!);
const staticYs = (doc: SlidesDocument, i: number): number[] =>
  slideStaticElements(doc.slides[i], doc).map((e) => Math.round(e.frame.y));
const titleFont = (doc: SlidesDocument, i: number): string | undefined =>
  (doc.slides[i].elements[0] as TextElement).data.blocks[0].inlines[0].style.fontFamily;

function expectTwoLooks(doc: SlidesDocument): void {
  expect([boxColor(doc, 0), boxColor(doc, 1)]).toEqual(['#4472C4', '#00AA55']);
  expect([background(doc, 0), background(doc, 1)]).toEqual(['#FFFFFF', '#118844']);
  expect([titleFont(doc, 0), titleFont(doc, 1)]).toEqual(['Calibri Light', 'Georgia']);
  expect([staticYs(doc, 0), staticYs(doc, 1)]).toEqual([[0], [980]]);
}

describe('a deck with two slide masters', () => {
  it('gives each slide the theme, background and decoration of its own master', async () => {
    const doc = await load(TWO);
    expectTwoLooks(doc);
    // Colors stay bound to theme roles on both.
    for (const s of doc.slides) {
      const box = s.elements.find((e): e is ShapeElement => e.type === 'shape')!;
      expect(box.data.fill).toEqual({ kind: 'role', role: 'accent1' });
    }
    expect(doc.slides[0].masterId).toBeUndefined();
    expect(doc.slides[1].masterId).toBe(doc.masters[1].id);
  });

  it('paints with that theme', async () => {
    const doc = await load(TWO);
    const fills = (i: number): string[] => {
      const ctx = createCtxSpy();
      const seen: string[] = [];
      Object.defineProperty(ctx, 'fillStyle', { get: () => '', set: (v) => seen.push(String(v)) });
      drawSlide(asCtx(ctx), doc.slides[i], doc, { hostWidth: 1920, hostHeight: 1080, dpr: 1 });
      return seen;
    };
    expect(fills(0)).toContain('#4472C4');
    expect(fills(1)).toContain('#00AA55');
    expect(fills(1)).not.toContain('#4472C4');
  });

  it('stores no master or theme that no slide uses', async () => {
    const doc = await load({ ...TWO, slides: [{ shapes: DEFAULT_SLIDE }] });
    expect(doc.masters).toHaveLength(1);
    expect(doc.themes.filter((t) => t.id.startsWith('imported-'))).toHaveLength(1);
  });

  it('survives export and re-import, and writes one theme part per master', async () => {
    const a = await load(TWO);
    expectTwoLooks(await reload(a));
    const zip = await JSZip.loadAsync(await exportPptx(a, { fetchImage: fromDataUrl }));
    const names = Object.keys(zip.files);
    expect(names.filter((n) => /slideMasters\/slideMaster\d+\.xml$/.test(n))).toHaveLength(2);
    expect(names.filter((n) => /theme\/theme\d+\.xml$/.test(n))).toHaveLength(2);
    const xml = await Promise.all(
      names
        .filter((n) => /slideMasters\/slideMaster\d+\.xml$|presentation\.xml$/.test(n))
        .map((n) => zip.file(n)!.async('string')),
    );
    const ids = xml.join('').match(/(?:sldMasterId|sldLayoutId) id="\d+"/g)!.map((m) => m.replace(/\D/g, ''));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('exports the theme the deck shows, not the first one it stores', async () => {
    const store = new MemSlidesStore(await load({ slides: [{ shapes: ACCENT_BOX }] }));
    const other = store.read().themes.find((t) => t.id === 'coral') ?? store.read().themes[2];
    store.batch(() => store.applyTheme(other.id));
    expect(boxColor(await reload(store.read()), 0)).toBe(other.colors.accent1.toUpperCase());
  });
});

describe('changing layouts and adding slides in an imported deck', () => {
  const store = async (parts = TWO): Promise<MemSlidesStore> => new MemSlidesStore(await load(parts));

  it('keeps the master decoration when a built-in layout is applied, and undoes', async () => {
    const s = await store();
    const before = s.read();
    for (const slide of before.slides) s.batch(() => s.applyLayout(slide.id, 'title-slide'));
    const after = s.read();
    expect(after.slides.map((x) => x.layoutId)).toEqual(['title-slide', 'title-slide']);
    expect([staticYs(after, 0), staticYs(after, 1)]).toEqual([[0], [980]]);
    expect(boxColor(after, 1)).toBe('#00AA55');
    s.undo();
    s.undo();
    expect(s.read()).toEqual(before);
  });

  it('replaces the decoration of the layout it leaves, and shows what that layout hid', async () => {
    const s = await store({
      ...TWO,
      layoutAttrs: 'showMasterSp="0"',
      layoutShapes: rect(0, 3175000, 12192000, 635000, '00FF00'),
    });
    expect(staticYs(s.read(), 0)).toEqual([500]);
    s.batch(() => s.applyLayout(s.read().slides[0].id, 'title-slide'));
    expect(staticYs(s.read(), 0)).toEqual([0]);
  });

  it('gives a new slide the master of the slide before it', async () => {
    const s = await store();
    s.batch(() => s.addSlide('blank'));
    s.batch(() => s.addSlide('blank', 1));
    s.batch(() => s.addSlide('title-body', 0));
    const doc = s.read();
    expect(doc.slides.map((_, i) => staticYs(doc, i))).toEqual([[0], [0], [0], [980], [980]]);
    expect(doc.slides[4].masterId).toBe(doc.masters[1].id);
  });

  it('takes the master a picked imported layout belongs to', async () => {
    const s = await store({
      ...TWO,
      second: { ...TWO.second, layoutShapes: rect(0, 3175000, 12192000, 635000, '00FF00') },
    });
    const own = s.read().layouts.find((l) => l.name === 'Second layout')!;
    s.batch(() => s.applyLayout(s.read().slides[0].id, own.id));
    const doc = s.read();
    expect(doc.slides[0].masterId).toBe(own.masterId);
    expect(staticYs(doc, 0)).toEqual([980, 500]);
  });

  it('keeps background graphics hidden on a slide that hides them, through a round trip', async () => {
    const s = await store({ ...TWO, slides: [{ shapes: DEFAULT_SLIDE, attrs: 'showMasterSp="0"' }] });
    s.batch(() => s.applyLayout(s.read().slides[0].id, 'title-only'));
    expect(staticYs(s.read(), 0)).toEqual([]);
    expect(staticYs(await reload(s.read()), 0)).toEqual([]);
    s.batch(() => s.addSlide('blank'));
    expect(staticYs(s.read(), 1)).toEqual([0]);
  });

  it('decorates nothing in a deck that never had decoration', () => {
    const s = new MemSlidesStore();
    s.batch(() => s.addSlide('blank'));
    s.batch(() => s.applyLayout(s.read().slides[0].id, 'title-body'));
    const doc = s.read();
    expect(staticYs(doc, 0)).toEqual([]);
    expect(doc.slides[0]).not.toHaveProperty('masterId');
  });

  it('scales the decoration of every master with the slide height', async () => {
    const s = await store();
    s.batch(() => s.setSlideHeight(1440));
    expect(staticYs(s.read(), 1)).toEqual([1307]);
  });

  it('re-skins the whole deck when a theme is applied', async () => {
    const s = await store();
    const other = s.read().themes.at(-1)!;
    s.batch(() => s.applyTheme(other.id));
    expect(boxColor(s.read(), 1)).toBe(boxColor(s.read(), 0));
    s.undo();
    expectTwoLooks(s.read());
  });
});

describe('malformed stored values', () => {
  it('fall back to the deck master and theme', async () => {
    const doc = await load(TWO);
    const raw = structuredClone(doc) as unknown as {
      slides: Array<Record<string, unknown>>;
      masters: Array<Record<string, unknown>>;
      themes: Array<Record<string, unknown>>;
    };
    raw.slides[0].masterId = 7;
    raw.slides[0].hideMasterShapes = 'yes';
    raw.slides[1].masterId = 'gone';
    raw.masters[0].staticElements = [null, { type: 'text' }, ...doc.masters[0].staticElements!];
    raw.masters[1].staticElements = 'x';
    const read = migrateDocument(raw);
    expect(read.slides[0]).not.toHaveProperty('masterId');
    expect(slideMaster(read.slides[1], read)?.id).toBe(doc.masters[0].id);
    expect([staticYs(read, 0), staticYs(read, 1)]).toEqual([[0], [0]]);

    const broken = structuredClone(doc) as unknown as typeof raw;
    delete broken.themes.find((t) => t.name === 'Second')!.colors;
    delete broken.masters[1].background;
    const back = migrateDocument(broken);
    expect(boxColor(back, 1)).toBe('#4472C4');
    expect(background(back, 1)).toBe('#FFFFFF');
  });
});
