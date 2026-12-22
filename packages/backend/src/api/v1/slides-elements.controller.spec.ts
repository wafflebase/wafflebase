import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MAX_FONT_SIZE } from '@wafflebase/docs';
import type { Block } from '@wafflebase/docs';
import { MemSlidesStore } from '@wafflebase/slides';
import type { Element, Slide } from '@wafflebase/slides';
import { ApiV1SlidesElementsController } from './slides-elements.controller';

const WS = 'ws-1';
const DOC = 'doc-1';
const FRAME = { x: 10, y: 20, w: 300, h: 100, rotation: 0 };

/**
 * A deck with one `title-body` slide (two seeded text placeholders) plus a
 * bare shape, an image, and a group holding a text box — every branch the
 * list and the patch take.
 */
function harness(type = 'slides') {
  const store = new MemSlidesStore();
  let slideId!: string;
  const ids: Record<string, string> = {};
  store.batch(() => {
    slideId = store.addSlide('title-body');
    ids.shape = store.addElement(slideId, {
      type: 'shape',
      frame: FRAME,
      data: { kind: 'rect' },
    });
    ids.image = store.addElement(slideId, {
      type: 'image',
      frame: FRAME,
      data: { src: 'https://example.com/a.png' },
    });
    ids.group = store.addElement(slideId, {
      type: 'group',
      frame: FRAME,
      data: { children: [] },
    });
    ids.nested = store.addElement(
      slideId,
      {
        type: 'text',
        frame: FRAME,
        data: {
          blocks: [
            {
              id: 'b1',
              type: 'paragraph',
              inlines: [{ text: 'inside', style: { bold: true } }],
              style: {} as Block['style'],
            },
          ],
        },
      },
      ids.group,
    );
  });
  const root = store.read() as unknown as Record<string, unknown>;
  const slide = () => (root.slides as Slide[]).find((s) => s.id === slideId)!;
  const el = (id: string): { data: Record<string, unknown> } => {
    const walk = (els: Element[]): Element | undefined => {
      for (const e of els) {
        if (e.id === id) return e;
        if (e.type === 'group') {
          const hit = walk(e.data.children);
          if (hit) return hit;
        }
      }
      return undefined;
    };
    return walk(slide().elements) as unknown as {
      data: Record<string, unknown>;
    };
  };
  const title = slide().elements.find(
    (e) => e.placeholderRef?.type === 'title',
  )!;
  ids.title = title.id;

  const update = jest.fn((fn: (r: Record<string, unknown>) => void) =>
    fn(root),
  );
  const doc = { getRoot: () => root, update };
  const withDocument = jest.fn(
    (
      ...args: [id: string, cb: (d: typeof doc) => unknown, options?: unknown]
    ) => Promise.resolve(args[1](doc)),
  );
  const documentService = {
    getDocumentOrThrow: jest
      .fn()
      .mockResolvedValue({ id: DOC, workspaceId: WS, type }),
  };
  const controller = new ApiV1SlidesElementsController(
    documentService as never,
    { withDocument } as never,
  );
  return { controller, withDocument, update, slideId, ids, el, slide };
}

describe('ApiV1SlidesElementsController', () => {
  it('refuses a non-slides document before opening Yorkie', async () => {
    const { controller, withDocument, slideId } = harness('doc');
    await expect(controller.list(WS, DOC, slideId)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(withDocument).not.toHaveBeenCalled();
  });

  describe('list', () => {
    it('reports every element, groups flattened, read-only', async () => {
      const { controller, withDocument, slideId, ids } = harness();
      const { elements } = await controller.list(WS, DOC, slideId);
      expect(withDocument.mock.calls[0][2]).toMatchObject({
        docKeyPrefix: 'slides-',
        syncMode: 'readonly',
      });
      const byId = new Map(elements.map((e) => [e.id, e]));
      expect(byId.get(ids.title)).toMatchObject({
        kind: 'text',
        text: '',
        placeholder: 'title',
      });
      expect(byId.get(ids.shape)).toEqual({
        id: ids.shape,
        kind: 'shape',
        text: '',
        x: 10,
        y: 20,
        width: 300,
        height: 100,
      });
      expect(byId.get(ids.image)).not.toHaveProperty('text');
      expect(byId.get(ids.nested)).toMatchObject({
        kind: 'text',
        text: 'inside',
        parentId: ids.group,
      });
    });

    it('404s an unknown slide', async () => {
      const { controller } = harness();
      await expect(controller.list(WS, DOC, 'nope')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('setText', () => {
    it('replaces a placeholder’s text keeping its first-run style', async () => {
      const { controller, slideId, ids, el } = harness();
      const before = (el(ids.title).data as { blocks: Block[] }).blocks[0];
      const res = await controller.setText(WS, DOC, slideId, ids.title, {
        text: 'Quarterly review\nQ4 2026',
      });
      expect(res).toMatchObject({ id: ids.title, kind: 'text' });
      expect(res.text).toBe('Quarterly review\nQ4 2026');

      const blocks = (el(ids.title).data as { blocks: Block[] }).blocks;
      expect(blocks.map((b) => b.inlines[0].text)).toEqual([
        'Quarterly review',
        'Q4 2026',
      ]);
      for (const b of blocks) {
        expect(b.inlines[0].style).toEqual(before.inlines[0].style);
        expect(b.style.alignment).toBe(before.style.alignment);
      }
      expect(new Set(blocks.map((b) => b.id)).size).toBe(2);
    });

    it('reads markdown into bullets and emphasis in the first-run style', async () => {
      const { controller, slideId, ids, el } = harness();
      const before = (el(ids.title).data as { blocks: Block[] }).blocks[0];
      const res = await controller.setText(WS, DOC, slideId, ids.title, {
        text: 'Plan **now**\n\n- one\n  - [two]{color=#A93F48}',
        format: 'markdown',
      });
      expect(res.text).toBe('Plan now\none\ntwo');
      const blocks = (el(ids.title).data as { blocks: Block[] }).blocks;
      expect(blocks.map((b) => [b.type, b.listLevel])).toEqual([
        ['paragraph', undefined],
        ['list-item', 0],
        ['list-item', 1],
      ]);
      expect(blocks[0].inlines[1].style).toEqual({
        ...before.inlines[0].style,
        bold: true,
      });
      expect(blocks[2].inlines[0].style.color).toEqual({
        kind: 'srgb',
        value: '#A93F48',
      });
    });

    it('keeps plain text literal by default and refuses an unknown format', async () => {
      const { controller, slideId, ids } = harness();
      const res = await controller.setText(WS, DOC, slideId, ids.title, {
        text: '**not bold**',
      });
      expect(res.text).toBe('**not bold**');
      await expect(
        controller.setText(WS, DOC, slideId, ids.title, {
          text: 'x',
          format: 'html',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('writes only the element’s blocks, never the whole data object', async () => {
      const { controller, slideId, ids, el } = harness();
      const data = el(ids.title).data;
      await controller.setText(WS, DOC, slideId, ids.title, { text: 'Hi' });
      // Same object: `blocks` was assigned on it, `data` was not replaced,
      // so a peer's concurrent change to another field of it survives.
      expect(el(ids.title).data).toBe(data);
    });

    it('creates a shape’s text body on first write', async () => {
      const { controller, slideId, ids, el } = harness();
      const res = await controller.setText(WS, DOC, slideId, ids.shape, {
        text: 'Label',
      });
      expect(res.text).toBe('Label');
      const text = (el(ids.shape).data as { text?: { blocks: Block[] } }).text;
      expect(text?.blocks[0].inlines[0].text).toBe('Label');
    });

    it('leaves an untyped shape body-less when set to empty text', async () => {
      const { controller, slideId, ids, update, el } = harness();
      await controller.setText(WS, DOC, slideId, ids.shape, { text: '' });
      expect(update).not.toHaveBeenCalled();
      expect(el(ids.shape).data).not.toHaveProperty('text');
    });

    it('reaches a text box inside a group', async () => {
      const { controller, slideId, ids, el } = harness();
      const res = await controller.setText(WS, DOC, slideId, ids.nested, {
        text: 'changed',
      });
      expect(res).toMatchObject({ parentId: ids.group, text: 'changed' });
      const blocks = (el(ids.nested).data as { blocks: Block[] }).blocks;
      expect(blocks[0].inlines[0]).toEqual({
        text: 'changed',
        style: { bold: true },
      });
    });

    it('bands a poisoned first run instead of committing it', async () => {
      const { controller, slideId, ids, el } = harness();
      const seeded = (el(ids.title).data as { blocks: Block[] }).blocks;
      seeded[0].inlines[0].style.fontSize = 1e9;
      await controller.setText(WS, DOC, slideId, ids.title, { text: 'x' });
      const blocks = (el(ids.title).data as { blocks: Block[] }).blocks;
      expect(blocks[0].inlines[0].style.fontSize).toBe(MAX_FONT_SIZE);
    });

    it('400s an element that holds no text, without writing', async () => {
      const { controller, slideId, ids, update } = harness();
      await expect(
        controller.setText(WS, DOC, slideId, ids.image, { text: 'x' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(update).not.toHaveBeenCalled();
    });

    it('404s an unknown element or slide', async () => {
      const { controller, slideId, ids } = harness();
      await expect(
        controller.setText(WS, DOC, slideId, 'nope', { text: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        controller.setText(WS, DOC, 'nope', ids.title, { text: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('400s a missing or non-string text', async () => {
      const { controller, slideId, ids } = harness();
      for (const body of [undefined, {}, { text: 3 }, []]) {
        await expect(
          controller.setText(WS, DOC, slideId, ids.title, body),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
    });
  });

  describe('add', () => {
    const BOX = { x: 120, y: 200, width: 800, height: 120 };
    const IMAGE_ID = '0123abcd-0000-4000-8000-0123456789ab.png';

    it('appends a styled text box at the given frame', async () => {
      const { controller, slideId, slide } = harness();
      const before = slide().elements.length;
      const res = await controller.add(WS, DOC, slideId, {
        type: 'text',
        ...BOX,
        text: 'Revenue grew 40%\nChurn fell',
        fontSize: 32,
        bold: true,
        color: '#112233',
        align: 'center',
      });
      expect(res).toMatchObject({
        kind: 'text',
        text: 'Revenue grew 40%\nChurn fell',
        x: 120,
        y: 200,
        width: 800,
        height: 120,
      });
      const els = slide().elements;
      expect(els).toHaveLength(before + 1);
      const added = els.at(-1) as Element & { type: 'text' };
      expect(added.id).toBe(res.id);
      expect(added.data.autofit).toBe('grow');
      const [first, second] = added.data.blocks;
      expect(first.inlines[0]).toEqual({
        text: 'Revenue grew 40%',
        style: {
          fontSize: 32,
          bold: true,
          color: { kind: 'srgb', value: '#112233' },
        },
      });
      expect(first.style.alignment).toBe('center');
      expect(second.inlines[0].text).toBe('Churn fell');
    });

    it('adds a markdown text box with italic and line height', async () => {
      const { controller, slideId, slide } = harness();
      await controller.add(WS, DOC, slideId, {
        type: 'text',
        ...BOX,
        text: '- *a*\n- b',
        format: 'markdown',
        italic: false,
        lineHeight: 1.2,
      });
      const added = slide().elements.at(-1) as Element & { type: 'text' };
      expect(added.data.blocks.map((b) => b.type)).toEqual([
        'list-item',
        'list-item',
      ]);
      expect(added.data.blocks[0].inlines[0].style.italic).toBe(true);
      expect(added.data.blocks[0].style.lineHeight).toBe(1.2);
    });

    it('adds a table from rows with a header band and column weights', async () => {
      const { controller, slideId, slide } = harness();
      const res = await controller.add(WS, DOC, slideId, {
        type: 'table',
        x: 100,
        y: 300,
        width: 900,
        rows: [
          ['Plan', 'Price', 'Seats'],
          ['Free', '$0', '1'],
        ],
        columnWidths: [2, 1, 1],
        fontSize: 20,
        headerFill: '#223344',
        cellFills: [{ row: 2, col: 3, fill: '#FFEEEE' }],
      });
      expect(res).toMatchObject({ kind: 'table', x: 100, y: 300, width: 900 });
      const table = slide().elements.at(-1) as Element & { type: 'table' };
      expect(table.data.columnWidths).toEqual([450, 225, 225]);
      expect(table.data.rows[0].cells[0].style.fill).toEqual({
        kind: 'srgb',
        value: '#223344',
      });
      expect(table.data.rows[1].cells[2].style.fill).toEqual({
        kind: 'srgb',
        value: '#FFEEEE',
      });
      expect(
        table.data.rows[1].cells[0].body.blocks[0].inlines[0],
      ).toMatchObject({ text: 'Free', style: { fontSize: 20 } });
    });

    it('reads table cells as markdown with format markdown', async () => {
      const { controller, slideId, slide } = harness();
      for (const format of ['markdown', undefined]) {
        await controller.add(WS, DOC, slideId, {
          type: 'table',
          x: 0,
          y: 0,
          width: 600,
          header: false,
          rows: [['**a** [b]{color=#A93F48}']],
          ...(format ? { format } : {}),
        });
      }
      const [md, plain] = slide()
        .elements.slice(-2)
        .map(
          (e) =>
            (e as Element & { type: 'table' }).data.rows[0].cells[0].body
              .blocks[0].inlines,
        );
      expect(md.map((i) => i.text)).toEqual(['a', ' ', 'b']);
      expect(md[0].style).toMatchObject({ bold: true, fontSize: 18 });
      expect(md[2].style.color).toEqual({ kind: 'srgb', value: '#A93F48' });
      expect(plain.map((i) => i.text)).toEqual(['**a** [b]{color=#A93F48}']);
    });

    it('400s a malformed table', async () => {
      const { controller, slideId, update } = harness();
      const base = { type: 'table', x: 0, y: 0, width: 500 };
      for (const body of [
        { ...base },
        { ...base, rows: [] },
        { ...base, rows: [[1, 2]] },
        { ...base, rows: [['a']], columnWidths: [0] },
        {
          ...base,
          rows: [['a']],
          cellFills: [{ row: 0, col: 1, fill: '#000000' }],
        },
      ]) {
        await expect(
          controller.add(WS, DOC, slideId, body),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(update).not.toHaveBeenCalled();
    });

    it('seeds a plain text box from the slide default run', async () => {
      const { controller, slideId, slide } = harness();
      await controller.add(WS, DOC, slideId, {
        type: 'text',
        ...BOX,
        text: 'x',
      });
      const added = slide().elements.at(-1) as Element & { type: 'text' };
      expect(added.data.blocks[0].inlines[0].style).toEqual({
        fontSize: 18,
        color: { kind: 'role', role: 'text' },
      });
    });

    it('adds a shape with theme fill, or a given fill and label', async () => {
      const { controller, slideId, slide } = harness();
      await controller.add(WS, DOC, slideId, { type: 'shape', ...BOX });
      const plain = slide().elements.at(-1) as Element & { type: 'shape' };
      expect(plain.data).toEqual({
        kind: 'rect',
        fill: { kind: 'role', role: 'accent1' },
        stroke: { color: { kind: 'role', role: 'text' }, width: 1 },
      });

      const res = await controller.add(WS, DOC, slideId, {
        type: 'shape',
        ...BOX,
        shape: 'ellipse',
        fill: '#ffcc00',
        text: 'Step 1',
      });
      expect(res).toMatchObject({ kind: 'shape', text: 'Step 1' });
      const labelled = slide().elements.at(-1) as Element & { type: 'shape' };
      expect(labelled.data.kind).toBe('ellipse');
      expect(labelled.data.fill).toEqual({ kind: 'srgb', value: '#ffcc00' });
    });

    it('adds an image from an uploaded image id or an https URL', async () => {
      const { controller, slideId, slide } = harness();
      await controller.add(WS, DOC, slideId, {
        type: 'image',
        ...BOX,
        imageId: IMAGE_ID,
        alt: 'Chart',
      });
      const uploaded = slide().elements.at(-1) as Element & { type: 'image' };
      // The origin prefix depends on the environment; see 'image id URL'.
      expect(uploaded.data).toEqual({
        src: expect.stringMatching(
          new RegExp(`/api/v1/workspaces/${WS}/images/${IMAGE_ID}$`),
        ) as unknown,
        alt: 'Chart',
      });

      await controller.add(WS, DOC, slideId, {
        type: 'image',
        ...BOX,
        src: 'https://example.com/logo.png',
      });
      const external = slide().elements.at(-1) as Element & { type: 'image' };
      expect(external.data.src).toBe('https://example.com/logo.png');
    });

    describe('image id URL', () => {
      const API_ENV = [
        'PUBLIC_API_URL',
        'WAFFLEBASE_API_ORIGIN',
        'GITHUB_CALLBACK_URL',
      ] as const;
      let saved: Record<string, string | undefined>;
      beforeEach(() => {
        saved = Object.fromEntries(API_ENV.map((k) => [k, process.env[k]]));
        for (const k of API_ENV) delete process.env[k];
      });
      afterEach(() => {
        for (const k of API_ENV) {
          if (saved[k] === undefined) delete process.env[k];
          else process.env[k] = saved[k];
        }
      });

      const addImage = async () => {
        const { controller, slideId, slide } = harness();
        await controller.add(WS, DOC, slideId, {
          type: 'image',
          ...BOX,
          imageId: IMAGE_ID,
        });
        return (slide().elements.at(-1) as Element & { type: 'image' }).data
          .src;
      };

      // The editor stores `VITE_BACKEND_API_URL` + the upload's path
      // (`resolveImageUrl`); the frontend and API are different origins in
      // production, so a relative src would resolve against the frontend.
      it('is absolute on the public API origin when one is configured', async () => {
        process.env.PUBLIC_API_URL = 'https://api.example.com/';
        expect(await addImage()).toBe(
          `https://api.example.com/api/v1/workspaces/${WS}/images/${IMAGE_ID}`,
        );
      });

      it('stays relative when no public API origin is configured', async () => {
        expect(await addImage()).toBe(
          `/api/v1/workspaces/${WS}/images/${IMAGE_ID}`,
        );
      });
    });

    it('400s an invalid request without writing', async () => {
      const { controller, slideId, update } = harness();
      const bad: unknown[] = [
        undefined,
        { type: 'chart', ...BOX },
        { type: 'text', ...BOX },
        { type: 'text', ...BOX, text: 'x', width: 0 },
        { type: 'text', ...BOX, text: 'x', x: Number.NaN },
        { type: 'text', ...BOX, text: 'x', y: 1e9 },
        { type: 'text', ...BOX, text: 'x', fontSize: 0 },
        { type: 'text', ...BOX, text: 'x', color: 'red' },
        { type: 'text', ...BOX, text: 'x', align: 'justify' },
        { type: 'shape', ...BOX, shape: 'notAShape' },
        { type: 'image', ...BOX },
        { type: 'image', ...BOX, src: 'http://example.com/a.png' },
        { type: 'image', ...BOX, src: 'javascript:alert(1)' },
        { type: 'image', ...BOX, imageId: '../secret' },
        {
          type: 'image',
          ...BOX,
          imageId: IMAGE_ID,
          src: 'https://example.com/a.png',
        },
      ];
      for (const body of bad) {
        await expect(
          controller.add(WS, DOC, slideId, body),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(update).not.toHaveBeenCalled();
    });

    it('404s an unknown slide without writing', async () => {
      const { controller, update } = harness();
      await expect(
        controller.add(WS, DOC, 'nope', { type: 'text', ...BOX, text: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(update).not.toHaveBeenCalled();
    });
  });
});
