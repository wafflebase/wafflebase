import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { MAX_FONT_SIZE, MAX_LINE_HEIGHT } from '@wafflebase/docs';
import { BUILT_IN_LAYOUTS, MemSlidesStore } from '@wafflebase/slides';
import type { Slide } from '@wafflebase/slides';
import { ApiV1SlidesController } from './slides.controller';

const WS = 'ws-1';
const DOC = 'doc-1';

/**
 * The per-slide verbs. The point they have to demonstrate is the one their
 * docblock claims: a slide operation lands as a **granular** change, so a
 * concurrent edit to another slide (or to another field of the same one)
 * survives — `root.slides = <array>` would be last-write-wins over the deck.
 */
function harness(type = 'slides') {
  const store = new MemSlidesStore();
  store.batch(() => {
    store.addSlide('title-body');
    store.addSlide('title-body');
  });
  const root = store.read() as unknown as Record<string, unknown>;

  const doc = {
    getRoot: () => root,
    update: (fn: (r: Record<string, unknown>) => void) => fn(root),
  };
  const withDocument = jest.fn(
    (_id: string, cb: (d: typeof doc) => unknown, _options?: unknown) =>
      Promise.resolve(cb(doc)),
  );
  const documentService = {
    getDocumentOrThrow: jest
      .fn()
      .mockResolvedValue({ id: DOC, workspaceId: WS, type }),
  };
  const controller = new ApiV1SlidesController(
    documentService as never,
    { withDocument } as never,
  );
  const slides = () => root.slides as Slide[];
  return { controller, withDocument, documentService, root, slides };
}

describe('ApiV1SlidesController', () => {
  it('refuses a non-slides document before opening Yorkie', async () => {
    const { controller, withDocument } = harness('sheet');
    await expect(controller.add(WS, DOC, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('opens the deck’s own Yorkie document', async () => {
    const { controller, withDocument } = harness();
    await controller.layouts(WS, DOC);
    expect(withDocument.mock.calls.at(-1)?.[2]).toMatchObject({
      docKeyPrefix: 'slides-',
      syncMode: 'readonly',
    });
  });

  describe('add', () => {
    it('appends a slide seeded from the layout', async () => {
      const { controller, slides } = harness();
      const res = await controller.add(WS, DOC, {});
      expect(res).toMatchObject({ index: 3, slideCount: 3 });
      expect(slides()).toHaveLength(3);
      expect(slides()[2].id).toBe(res.id);
    });

    it('inserts at a 1-based index and clamps past the end', async () => {
      const { controller, slides } = harness();
      const first = await controller.add(WS, DOC, { index: 1 });
      expect(slides()[0].id).toBe(first.id);
      const last = await controller.add(WS, DOC, { index: 99 });
      expect(slides().at(-1)?.id).toBe(last.id);
      expect(last.slideCount).toBe(4);
    });

    it('400s a non-positive index', async () => {
      const { controller } = harness();
      await expect(
        controller.add(WS, DOC, { index: 0 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('bands a poisoned master before seeding the new slide', async () => {
      // `addSlide` seeds every placeholder from the master's
      // `placeholderStyles`, which any collaborator can write and which
      // passes through no codec — so without a band this writer *commits*
      // `fontSize: 1e9` into real blocks on `root.slides`.
      const { controller, root, slides } = harness();
      const masters = root.masters as {
        placeholderStyles: Record<string, Record<string, number>>;
      }[];
      for (const style of Object.values(masters[0].placeholderStyles)) {
        style.fontSize = 1e9;
        style.lineHeight = 1e9;
      }

      const res = await controller.add(WS, DOC, { layoutId: 'title-body' });
      const added = slides().find((s) => s.id === res.id);
      const texts = (added?.elements ?? []).filter((e) => e.type === 'text');
      expect(texts.length).toBeGreaterThan(0);
      for (const el of texts) {
        const blocks = (
          el.data as {
            blocks: {
              style: { lineHeight?: number };
              inlines: { style: { fontSize?: number } }[];
            }[];
          }
        ).blocks;
        expect(blocks[0].inlines[0].style.fontSize).toBe(MAX_FONT_SIZE);
        expect(blocks[0].style.lineHeight).toBe(MAX_LINE_HEIGHT);
      }
    });

    it('keeps a concurrent edit to another slide', async () => {
      // The whole reason these verbs exist beside `PUT .../content`: only the
      // one slide is written, so nothing else in the array is replaced.
      const { controller, slides } = harness();
      const untouched = slides()[0];
      const peerEdit = { ...untouched.elements[0] };
      await controller.add(WS, DOC, {});
      expect(slides()[0]).toBe(untouched);
      expect(slides()[0].elements[0]).toEqual(peerEdit);
    });
  });

  describe('a deck with a second master', () => {
    const twoMasters = () => {
      const h = harness();
      const masters = h.root.masters as Record<string, unknown>[];
      const layouts = h.root.layouts as Record<string, unknown>[];
      masters.push({ ...structuredClone(masters[0]), id: 'second' });
      // Imported masters: the built-in layouts belong to neither.
      masters[0].id = 'first';
      (h.root.meta as { masterId: string }).masterId = 'first';
      const base = layouts.find((l) => l.id === 'title-body');
      layouts.push({
        ...structuredClone(base),
        id: 'imported',
        masterId: 'second',
      });
      h.slides()[0].masterId = 'second';
      return h;
    };

    it('puts a new slide on the master of the slide before it', async () => {
      const { controller, slides } = twoMasters();
      await controller.add(WS, DOC, { index: 2 });
      await controller.build(WS, DOC, { index: 2, title: 'x' });
      await controller.build(WS, DOC, { title: 'x' });
      expect(slides().map((s) => s.masterId)).toEqual([
        'second',
        'second',
        'second',
        undefined,
        undefined,
      ]);
    });

    it('keeps or changes the master of a rebuilt slide with its layout', async () => {
      const { controller, slides } = twoMasters();
      const [a, b] = slides().map((s) => s.id);
      await controller.build(WS, DOC, {
        slideId: a,
        layout: 'title-only',
        title: 'x',
      });
      await controller.build(WS, DOC, {
        slideId: b,
        layout: 'imported',
        title: 'x',
      });
      expect(slides().map((s) => s.masterId)).toEqual(['second', 'second']);
    });
  });

  describe('duplicate', () => {
    it('inserts the copy after the source with fresh element ids', async () => {
      const { controller, slides } = harness();
      const sourceId = slides()[0].id;
      const sourceElementIds = slides()[0].elements.map((e) => e.id);

      const res = await controller.duplicate(WS, DOC, sourceId);

      expect(res).toMatchObject({ index: 2, slideCount: 3 });
      expect(slides()[1].id).toBe(res.id);
      for (const element of slides()[1].elements) {
        expect(sourceElementIds).not.toContain(element.id);
      }
      // The source object itself was never rewritten.
      expect(slides()[0].id).toBe(sourceId);
    });

    it('404s an unknown slide and writes nothing', async () => {
      const { controller, slides } = harness();
      await expect(
        controller.duplicate(WS, DOC, 'nope'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(slides()).toHaveLength(2);
    });
  });

  describe('move', () => {
    it('moves a slide to a 1-based position', async () => {
      const { controller, slides } = harness();
      const lastId = slides()[1].id;
      expect(await controller.move(WS, DOC, lastId, { index: 1 })).toEqual({
        id: lastId,
        index: 1,
        slideCount: 2,
      });
      expect(slides()[0].id).toBe(lastId);
    });

    it('400s a missing or invalid index', async () => {
      const { controller, slides } = harness();
      const id = slides()[0].id;
      await expect(controller.move(WS, DOC, id, {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        controller.move(WS, DOC, id, { index: -2 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('404s an unknown slide', async () => {
      const { controller } = harness();
      await expect(
        controller.move(WS, DOC, 'nope', { index: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('remove', () => {
    it('deletes one slide and leaves the rest untouched', async () => {
      const { controller, slides } = harness();
      const kept = slides()[1];
      const res = await controller.remove(WS, DOC, slides()[0].id);
      expect(res).toMatchObject({ slideCount: 1 });
      expect(slides()).toHaveLength(1);
      expect(slides()[0]).toBe(kept);
    });

    it('409s the last remaining slide', async () => {
      const { controller, slides } = harness();
      await controller.remove(WS, DOC, slides()[0].id);
      await expect(
        controller.remove(WS, DOC, slides()[0].id),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(slides()).toHaveLength(1);
    });

    it('404s an unknown slide', async () => {
      const { controller } = harness();
      await expect(controller.remove(WS, DOC, 'nope')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('layouts', () => {
    it('reports the deck’s own layout ids with their placeholder types', async () => {
      const { controller } = harness();
      const { layouts } = await controller.layouts(WS, DOC);
      expect(layouts.find((l) => l.id === 'title-body')).toMatchObject({
        placeholders: ['title', 'body'],
      });
    });

    it('reports the deck’s slide size, honoring a per-deck height', async () => {
      const { controller, root } = harness();
      expect(await controller.layouts(WS, DOC)).toMatchObject({
        slideWidth: 1920,
        slideHeight: 1080,
      });
      (root.meta as Record<string, unknown>).slideHeight = 1440;
      expect(await controller.layouts(WS, DOC)).toMatchObject({
        slideWidth: 1920,
        slideHeight: 1440,
      });
    });
  });

  describe('setNotes', () => {
    it('replaces one slide’s notes, one paragraph per line', async () => {
      const { controller, slides } = harness();
      const [first, second] = slides();
      const otherNotes = second.notes;
      const res = await controller.setNotes(WS, DOC, first.id, {
        text: 'Open with the churn number.\nPause for questions.',
      });
      expect(res).toEqual({
        id: first.id,
        notes: 'Open with the churn number.\nPause for questions.',
      });
      expect(slides()[0].notes.map((b) => b.inlines[0].text)).toEqual([
        'Open with the churn number.',
        'Pause for questions.',
      ]);
      expect(slides()[1].notes).toBe(otherNotes);
    });

    it('clears notes with empty text', async () => {
      const { controller, slides } = harness();
      const id = slides()[0].id;
      await controller.setNotes(WS, DOC, id, { text: 'x' });
      await controller.setNotes(WS, DOC, id, { text: '' });
      expect(slides()[0].notes).toEqual([]);
    });

    it('400s a non-string text and 404s an unknown slide', async () => {
      const { controller, slides } = harness();
      for (const body of [undefined, {}, { text: 1 }]) {
        await expect(
          controller.setNotes(WS, DOC, slides()[0].id, body),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      await expect(
        controller.setNotes(WS, DOC, 'nope', { text: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('lint', () => {
    function addOffSlideBox(root: Record<string, unknown>, slideIndex = 1) {
      const slide = (root.slides as Slide[])[slideIndex];
      slide.elements.push({
        id: 'off',
        type: 'shape',
        frame: { x: 2000, y: 200, w: 600, h: 400, rotation: 0 },
        data: { kind: 'rect', fill: { kind: 'srgb', value: '#ff0000' } },
      } as Slide['elements'][number]);
      return slide.id;
    }

    it('reports findings with 1-based slide numbers, read-only', async () => {
      const { controller, root, withDocument } = harness();
      const slideId = addOffSlideBox(root);
      const { findings } = await controller.lint(WS, DOC);
      expect(withDocument.mock.calls.at(-1)?.[2]).toMatchObject({
        syncMode: 'readonly',
      });
      expect(findings).toContainEqual(
        expect.objectContaining({
          rule: 'out-of-bounds',
          slide: 2,
          slideId,
          elementId: 'off',
        }),
      );
    });

    it('narrows to one slide and to the named rules', async () => {
      const { controller, root } = harness();
      addOffSlideBox(root);
      const onFirst = await controller.lint(WS, DOC, '1', 'out-of-bounds');
      expect(onFirst.findings).toEqual([]);
      const onSecond = await controller.lint(WS, DOC, '2', 'out-of-bounds');
      expect(onSecond.findings.map((f) => f.rule)).toEqual(['out-of-bounds']);
    });

    it('400s an unknown rule or a bad slide number', async () => {
      const { controller } = harness();
      await expect(
        controller.lint(WS, DOC, undefined, 'overflow,nope'),
      ).rejects.toBeInstanceOf(BadRequestException);
      for (const slide of ['0', 'x', '1.5']) {
        await expect(controller.lint(WS, DOC, slide)).rejects.toBeInstanceOf(
          BadRequestException,
        );
      }
    });
  });

  describe('build', () => {
    const textOf = (el: Slide['elements'][number]) =>
      el.type === 'text'
        ? el.data.blocks.map((b) => b.inlines.map((i) => i.text).join(''))
        : [];

    it('builds a slide from a layout name, filling placeholders by role', async () => {
      const { controller, slides } = harness();
      const res = await controller.build(WS, DOC, {
        layout: 'Title and body',
        title: 'Roadmap',
        body: '- **Q1** ship\n  - beta\n- Q2 *scale*',
        index: 1,
      });
      expect(res).toMatchObject({
        index: 1,
        layoutId: 'title-body',
        slideCount: 3,
      });
      const slide = slides()[0];
      expect(slide.id).toBe(res.id);
      const roles: Record<string, string> = {};
      for (const e of res.elements) if (e.role) roles[e.role] = e.id;
      const title = slide.elements.find((e) => e.id === roles.title)!;
      const body = slide.elements.find((e) => e.id === roles.body)!;
      expect(textOf(title)).toEqual(['Roadmap']);
      expect(textOf(body)).toEqual(['Q1 ship', 'beta', 'Q2 scale']);
      if (body.type !== 'text' || title.type !== 'text') throw new Error();
      const [q1, beta] = body.data.blocks;
      expect(q1).toMatchObject({ type: 'list-item', listKind: 'unordered' });
      expect(beta.listLevel).toBe(1);
      expect(q1.inlines[0].style).toMatchObject({ bold: true, fontSize: 27 });
      // The title keeps its master typography.
      expect(title.data.blocks[0].inlines[0].style.fontSize).toBe(44);
    });

    it('picks a layout from the texts and adds extra elements and notes', async () => {
      const { controller, slides } = harness();
      const res = await controller.build(WS, DOC, {
        title: 'Pricing',
        notes: 'Say the prices',
        background: '#102030',
        elements: [
          {
            type: 'table',
            x: 80,
            y: 300,
            width: 1200,
            rows: [
              ['Plan', 'Price'],
              ['Free', '$0'],
            ],
          },
          {
            type: 'text',
            x: 80,
            y: 900,
            width: 600,
            height: 60,
            text: '*fine print*',
          },
        ],
      });
      expect(res.layoutId).toBe('title-only');
      const slide = slides().find((s) => s.id === res.id)!;
      expect(res.elements.map((e) => e.kind)).toEqual([
        'text',
        'table',
        'text',
      ]);
      expect(slide.background).toEqual({
        fill: { kind: 'srgb', value: '#102030' },
      });
      expect(slide.notes[0].inlines[0].text).toBe('Say the prices');
      const note = slide.elements[2];
      if (note.type !== 'text') throw new Error();
      // Extra text elements follow the build's markdown default.
      expect(note.data.blocks[0].inlines[0]).toMatchObject({
        text: 'fine print',
        style: { italic: true },
      });
    });

    it('replaces an existing slide in place, keeping its position', async () => {
      const { controller, slides } = harness();
      const target = slides()[1];
      const other = slides()[0];
      const res = await controller.build(WS, DOC, {
        slideId: target.id,
        layout: 'quote',
        title: 'Simplicity is prerequisite for reliability.',
        subtitle: '— Dijkstra',
      });
      expect(res).toMatchObject({ id: target.id, index: 2, slideCount: 2 });
      expect(slides()[1].layoutId).toBe('quote');
      expect(slides()[1].elements.map((e) => e.placeholderRef?.type)).toEqual([
        'title',
        'subtitle',
      ]);
      expect(slides()[0]).toBe(other);
    });

    it('reads table cells in the build format, unless the table names its own', async () => {
      const { controller, slides } = harness();
      const table = (format?: string) => ({
        type: 'table',
        x: 80,
        y: 300,
        width: 1200,
        header: false,
        rows: [['**Free** tier']],
        ...(format ? { format } : {}),
      });
      const cellRuns = async (body: Record<string, unknown>) => {
        const res = await controller.build(WS, DOC, body);
        const el = slides()
          .find((s) => s.id === res.id)!
          .elements.find((e) => e.type === 'table')!;
        if (el.type !== 'table') throw new Error();
        return el.data.rows[0].cells[0].body.blocks[0].inlines;
      };

      // Default build format (Markdown), like sibling text elements.
      const md = await cellRuns({ title: 'T', elements: [table()] });
      expect(md.map((i) => i.text).join('')).toBe('Free tier');
      expect(md[0].style.bold).toBe(true);
      // The build's `format: 'plain'` reaches the table too.
      const plain = await cellRuns({
        title: 'T',
        format: 'plain',
        elements: [table()],
      });
      expect(plain.map((i) => i.text).join('')).toBe('**Free** tier');
      // An explicit format on the table wins over the build's.
      const own = await cellRuns({ title: 'T', elements: [table('plain')] });
      expect(own.map((i) => i.text).join('')).toBe('**Free** tier');
    });

    describe('rebuilding an existing slide', () => {
      /** Give slide 2 notes, a background, a transition and an animation. */
      function decorated() {
        const h = harness();
        const target = h.slides()[1];
        const animated = target.elements[0].id;
        target.notes = [
          {
            id: 'n1',
            type: 'paragraph',
            style: {},
            inlines: [{ text: 'Keep me', style: {} }],
          },
        ] as unknown as Slide['notes'];
        target.background = { fill: { kind: 'srgb', value: '#abcdef' } };
        target.transition = { type: 'fade', durationMs: 300 };
        target.animations = [
          {
            id: 'a1',
            elementId: animated,
            category: 'entrance',
            effect: 'fadeIn',
            start: 'onClick',
            durationMs: 500,
          },
        ];
        target.triggers = [
          { elementId: animated, animations: target.animations },
        ];
        return { ...h, target, animated };
      }

      it('keeps notes, background and transition the spec omits, and prunes animations of removed elements', async () => {
        const { controller, slides, target, animated } = decorated();
        const res = await controller.build(WS, DOC, {
          slideId: target.id,
          layout: 'title-only',
          title: 'Rebuilt',
        });
        const live = slides().find((s) => s.id === res.id)!;
        expect(live.elements.some((e) => e.id === animated)).toBe(false);
        expect(live.notes[0].inlines[0].text).toBe('Keep me');
        expect(live.background).toEqual({
          fill: { kind: 'srgb', value: '#abcdef' },
        });
        expect(live.transition).toEqual({ type: 'fade', durationMs: 300 });
        expect(live.animations ?? []).toEqual([]);
        expect(live.triggers ?? []).toEqual([]);
      });

      it('replaces notes and background the spec provides', async () => {
        const { controller, slides, target } = decorated();
        await controller.build(WS, DOC, {
          slideId: target.id,
          title: 'Rebuilt',
          notes: 'New notes',
          background: '#000000',
        });
        const live = slides().find((s) => s.id === target.id)!;
        expect(live.notes).toHaveLength(1);
        expect(live.notes[0].inlines[0].text).toBe('New notes');
        expect(live.background).toEqual({
          fill: { kind: 'srgb', value: '#000000' },
        });
      });
    });

    it('scales a built-in layout the deck lacks to the deck height', async () => {
      // A 4:3 deck (own layouts already in 1440 space) made before `quote`.
      const h = harness();
      const meta = h.root.meta as { slideHeight?: number };
      meta.slideHeight = 1440;
      const scaled = new MemSlidesStore();
      scaled.batch(() => scaled.setSlideHeight(1440));
      h.root.layouts = scaled.read().layouts.filter((l) => l.id !== 'quote');
      const res = await h.controller.build(WS, DOC, {
        layout: 'quote',
        title: 'Less is more.',
        subtitle: '— Mies',
      });
      const slide = h.slides().find((s) => s.id === res.id)!;
      const builtIn = BUILT_IN_LAYOUTS.find((l) => l.id === 'quote')!;
      expect(slide.elements.map((e) => e.frame)).toEqual(
        builtIn.placeholders.map((p) => ({
          ...p.frame,
          y: p.frame.y * (1440 / 1080),
          h: p.frame.h * (1440 / 1080),
        })),
      );
      for (const e of slide.elements) {
        expect(e.frame.y + e.frame.h).toBeLessThanOrEqual(1440);
      }
    });

    it('places an image in the image-text picture area', async () => {
      const { controller, slides } = harness();
      const res = await controller.build(WS, DOC, {
        layout: 'image-text',
        title: 'Our team',
        image: { src: 'https://example.com/team.png', alt: 'Team' },
      });
      const img = slides()
        .find((s) => s.id === res.id)!
        .elements.find((e) => e.type === 'image')!;
      expect(img.frame).toMatchObject({ x: 0, y: 0, w: 960, h: 1080 });
    });

    it('400s an unknown layout, a role the layout lacks, and writes nothing', async () => {
      const { controller, slides } = harness();
      await expect(
        controller.build(WS, DOC, { layout: 'nope', title: 'x' }),
      ).rejects.toThrow(/Unknown layout "nope"/);
      await expect(
        controller.build(WS, DOC, { layout: 'title-only', body: 'x' }),
      ).rejects.toThrow(/has 0 "body" placeholder/);
      await expect(
        controller.build(WS, DOC, {
          layout: 'title-body',
          image: { src: 'https://e.com/a.png' },
        }),
      ).rejects.toThrow(/no picture area/);
      expect(slides()).toHaveLength(2);
    });

    it('404s an unknown slide id', async () => {
      const { controller } = harness();
      await expect(
        controller.build(WS, DOC, { slideId: 'nope', title: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('setBackground', () => {
    it('sets a colour and an image, and clears with neither', async () => {
      const { controller, slides } = harness();
      const id = slides()[0].id;
      const res = await controller.setBackground(WS, DOC, id, {
        color: '#FFEEDD',
        imageId: '0123abcd-0000-4000-8000-0123456789ab.png',
      });
      expect(slides()[0].background.fill).toEqual({
        kind: 'srgb',
        value: '#FFEEDD',
      });
      expect(slides()[0].background.image?.src).toMatch(
        /\/api\/v1\/workspaces\/ws-1\/images\//,
      );
      expect(res.id).toBe(id);
      await controller.setBackground(WS, DOC, id, {});
      expect(slides()[0].background).toEqual({});
    });

    it('400s a bad colour and 404s an unknown slide', async () => {
      const { controller, slides } = harness();
      await expect(
        controller.setBackground(WS, DOC, slides()[0].id, { color: 'red' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        controller.setBackground(WS, DOC, 'nope', { color: '#000000' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('setTheme', () => {
    it('switches to a built-in theme, adding it to the deck', async () => {
      const { controller, root } = harness();
      const res = await controller.setTheme(WS, DOC, { themeId: 'coral' });
      expect(res.themeId).toBe('coral');
      expect((root.meta as { themeId: string }).themeId).toBe('coral');
      expect((root.themes as { id: string }[]).map((t) => t.id)).toContain(
        'coral',
      );
    });

    it('re-skins the slides of every other master too', async () => {
      const { controller, root } = harness();
      const masters = root.masters as { id: string; themeId: string }[];
      masters.push({ ...masters[0], id: 'second', themeId: 'its-own' });
      await controller.setTheme(WS, DOC, { colors: { accent1: '#112233' } });
      expect(masters[1].themeId).toBe('its-own');
      await controller.setTheme(WS, DOC, { themeId: 'coral' });
      expect(masters[1].themeId).toBe('coral');
    });

    it('patches colour slots and fonts of the active theme', async () => {
      const { controller, root } = harness();
      const res = await controller.setTheme(WS, DOC, {
        colors: { accent1: '#A93F48' },
        fonts: { heading: 'Georgia' },
      });
      expect(res.colors.accent1).toBe('#A93F48');
      expect(res.fonts.heading).toBe('Georgia');
      const theme = (
        root.themes as { id: string; colors: { accent1: string } }[]
      ).find((t) => t.id === res.themeId)!;
      expect(theme.colors.accent1).toBe('#A93F48');
    });

    it('400s unknown themes, slots and an empty patch', async () => {
      const { controller } = harness();
      await expect(
        controller.setTheme(WS, DOC, { themeId: 'nope' }),
      ).rejects.toThrow(/Unknown theme/);
      await expect(
        controller.setTheme(WS, DOC, { colors: { accent9: '#000000' } }),
      ).rejects.toThrow(/Unknown colour slot/);
      await expect(controller.setTheme(WS, DOC, {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  it('lints with the new rules by name', async () => {
    const { controller } = harness();
    const res = await controller.lint(
      WS,
      DOC,
      undefined,
      'vertical-budget,fake-table',
    );
    expect(res.findings).toEqual([]);
  });
});
