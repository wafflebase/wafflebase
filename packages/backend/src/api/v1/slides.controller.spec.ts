import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { MAX_FONT_SIZE, MAX_LINE_HEIGHT } from '@wafflebase/docs';
import { MemSlidesStore } from '@wafflebase/slides';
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
});
