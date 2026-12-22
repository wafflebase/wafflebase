import { runTool, TOOLS, type ToolDef } from './tools';
import { SLIDES_TOOLS } from './tools-slides';
import { V1Client, V1Error } from './v1-client';

function def(name: string): ToolDef {
  const found = TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

function fakeV1(routes: Record<string, unknown>) {
  const calls: Array<{ method: string; path: string; arg?: unknown }> = [];
  const respond =
    (method: string) =>
    (path: string, arg?: unknown): Promise<unknown> => {
      calls.push({ method, path, arg });
      const key = `${method} ${path}`;
      if (!(key in routes)) {
        return Promise.reject(new V1Error(404, `No route ${key}`));
      }
      const value = routes[key];
      if (value instanceof Error) return Promise.reject(value);
      return Promise.resolve(value);
    };
  const v1 = {
    workspaceId: 'ws-1',
    get: respond('GET'),
    post: respond('POST'),
    patch: respond('PATCH'),
    delete: respond('DELETE'),
    request: (method: string, path: string, opts?: { body?: unknown }) =>
      respond(method)(path, opts?.body),
  } as unknown as V1Client;
  return { v1, calls };
}

function text(result: {
  content: Array<{ type: string; text?: string }>;
}): string {
  return result.content.map((c) => c.text ?? '').join('\n');
}

const DECK = 'documents/d1';

describe('slides tools', () => {
  it('are registered in the catalog', () => {
    for (const t of SLIDES_TOOLS) expect(def(t.name)).toBe(t);
  });

  it('slides_list_layouts reports layouts and the slide size', async () => {
    const layouts = {
      layouts: [
        {
          id: 'title-body',
          name: 'Title and body',
          masterId: 'm',
          placeholders: ['title', 'body'],
        },
      ],
      slideWidth: 1920,
      slideHeight: 1440,
    };
    const { v1, calls } = fakeV1({ [`GET ${DECK}/layouts`]: layouts });
    const res = await runTool(
      def('slides_list_layouts'),
      { document_id: 'd1' },
      { v1 },
    );
    expect(res.isError).toBeUndefined();
    expect(res.structuredContent).toEqual(layouts);
    expect(text(res)).toContain('"slideHeight": 1440');
    expect(calls).toEqual([{ method: 'GET', path: `${DECK}/layouts` }]);
  });

  describe('slides_add_element', () => {
    const PATH = `POST ${DECK}/slides/s%2F1/elements`;

    it('maps snake_case input onto the v1 body, omitting unset fields', async () => {
      const { v1, calls } = fakeV1({ [PATH]: { id: 'e1', kind: 'text' } });
      const res = await runTool(
        def('slides_add_element'),
        {
          document_id: 'd1',
          slide_id: 's/1',
          type: 'text',
          x: 100,
          y: 80,
          width: 1720,
          height: 140,
          text: 'Agenda',
          font_size: 44,
          bold: true,
          align: 'center',
        },
        { v1 },
      );
      expect(res.isError).toBeUndefined();
      expect(text(res)).toContain('"id": "e1"');
      expect(calls[0].arg).toEqual({
        type: 'text',
        x: 100,
        y: 80,
        width: 1720,
        height: 140,
        text: 'Agenda',
        fontSize: 44,
        bold: true,
        align: 'center',
      });
    });

    it('passes an image id and alt through', async () => {
      const { v1, calls } = fakeV1({ [PATH]: { id: 'e2', kind: 'image' } });
      await runTool(
        def('slides_add_element'),
        {
          document_id: 'd1',
          slide_id: 's/1',
          type: 'image',
          x: 0,
          y: 0,
          width: 640,
          height: 360,
          image_id: 'abc.png',
          alt: 'Revenue chart',
        },
        { v1 },
      );
      expect(calls[0].arg).toMatchObject({
        type: 'image',
        imageId: 'abc.png',
        alt: 'Revenue chart',
      });
    });

    it('surfaces a v1 validation error as a tool error', async () => {
      const { v1 } = fakeV1({
        [PATH]: new V1Error(400, "'src' must be an https URL"),
      });
      const res = await runTool(
        def('slides_add_element'),
        {
          document_id: 'd1',
          slide_id: 's/1',
          type: 'image',
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          src: 'http://example.com/a.png',
        },
        { v1 },
      );
      expect(res.isError).toBe(true);
      expect(text(res)).toContain('https URL');
    });
  });

  it('slides_set_notes PUTs the text to the slide’s notes', async () => {
    const { v1, calls } = fakeV1({
      [`PUT ${DECK}/slides/s1/notes`]: { id: 's1', notes: 'Say hi' },
    });
    const res = await runTool(
      def('slides_set_notes'),
      { document_id: 'd1', slide_id: 's1', text: 'Say hi' },
      { v1 },
    );
    expect(res.isError).toBeUndefined();
    expect(calls).toEqual([
      {
        method: 'PUT',
        path: `${DECK}/slides/s1/notes`,
        arg: { text: 'Say hi' },
      },
    ]);
  });

  it('slides_duplicate_slide posts to the duplicate route', async () => {
    const { v1, calls } = fakeV1({
      [`POST ${DECK}/slides/s1/duplicate`]: {
        id: 's2',
        index: 2,
        slideCount: 3,
      },
    });
    const res = await runTool(
      def('slides_duplicate_slide'),
      { document_id: 'd1', slide_id: 's1' },
      { v1 },
    );
    expect(text(res)).toContain('"id": "s2"');
    expect(calls[0].path).toBe(`${DECK}/slides/s1/duplicate`);
  });

  it('slides_move_slide posts the 1-based index', async () => {
    const { v1, calls } = fakeV1({
      [`POST ${DECK}/slides/s1/move`]: { id: 's1', index: 1, slideCount: 3 },
    });
    await runTool(
      def('slides_move_slide'),
      { document_id: 'd1', slide_id: 's1', index: 1 },
      { v1 },
    );
    expect(calls[0].arg).toEqual({ index: 1 });
  });

  describe('slides_lint', () => {
    it('passes slide and rules as query parameters and counts findings', async () => {
      const finding = {
        rule: 'overflow',
        severity: 'error',
        slideId: 's1',
        slideIndex: 1,
        slide: 2,
        elementId: 'e1',
        message: 'text height exceeds box',
      };
      const { v1, calls } = fakeV1({
        [`GET ${DECK}/lint`]: { findings: [finding] },
      });
      const res = await runTool(
        def('slides_lint'),
        { document_id: 'd1', slide: 2, rules: ['overflow', 'overlap'] },
        { v1 },
      );
      expect(calls[0].arg).toEqual({ slide: 2, rules: 'overflow,overlap' });
      const body = JSON.parse(text(res)) as { count: number };
      expect(body.count).toBe(1);
      expect(text(res)).toContain('text height exceeds box');
    });

    it('omits unset filters', async () => {
      const { v1, calls } = fakeV1({ [`GET ${DECK}/lint`]: { findings: [] } });
      const res = await runTool(
        def('slides_lint'),
        { document_id: 'd1' },
        { v1 },
      );
      expect(calls[0].arg).toEqual({ slide: undefined, rules: undefined });
      expect(JSON.parse(text(res))).toEqual({ count: 0, findings: [] });
    });
  });

  describe('slides_build', () => {
    it('posts the spec, then lints the built slide in the same call', async () => {
      const { v1, calls } = fakeV1({
        [`POST ${DECK}/slides/build`]: {
          id: 's9',
          index: 3,
          layoutId: 'title-body',
          slideCount: 3,
          elements: [{ id: 'e1', kind: 'text', role: 'title' }],
        },
        [`GET ${DECK}/lint`]: {
          findings: [{ rule: 'overflow', slide: 3, message: 'too long' }],
        },
      });
      const res = await runTool(
        def('slides_build'),
        {
          document_id: 'd1',
          layout: 'Title and body',
          title: 'Why now',
          body: ['- a', '- b'],
          big_number: '42%',
          image: { image_id: 'img.png', alt: 'Chart' },
          elements: [
            {
              type: 'table',
              x: 0,
              y: 0,
              width: 800,
              rows: [['A', 'B']],
              column_widths: [2, 1],
            },
            {
              type: 'text',
              x: 0,
              y: 0,
              width: 100,
              height: 50,
              text: 'x',
              font_size: 20,
            },
          ],
        },
        { v1 },
      );
      expect(res.isError).toBeUndefined();
      expect(calls[0]).toMatchObject({
        method: 'POST',
        path: `${DECK}/slides/build`,
        arg: {
          layout: 'Title and body',
          title: 'Why now',
          body: ['- a', '- b'],
          bigNumber: '42%',
          image: { imageId: 'img.png', alt: 'Chart' },
          elements: [
            {
              type: 'table',
              x: 0,
              y: 0,
              width: 800,
              rows: [['A', 'B']],
              columnWidths: [2, 1],
            },
            {
              type: 'text',
              x: 0,
              y: 0,
              width: 100,
              height: 50,
              text: 'x',
              fontSize: 20,
            },
          ],
        },
      });
      expect(calls[1]).toEqual({
        method: 'GET',
        path: `${DECK}/lint`,
        arg: { slide: 3 },
      });
      const out: unknown = JSON.parse(text(res));
      expect(out).toMatchObject({ id: 's9', lint: { count: 1 } });
    });
  });

  it('slides_add_table maps rows and styling onto a table element', async () => {
    const PATH = `POST ${DECK}/slides/s1/elements`;
    const { v1, calls } = fakeV1({ [PATH]: { id: 't1', kind: 'table' } });
    await runTool(
      def('slides_add_table'),
      {
        document_id: 'd1',
        slide_id: 's1',
        x: 160,
        y: 300,
        width: 1600,
        rows: [
          ['Plan', 'Price'],
          ['Free', '$0'],
        ],
        header: true,
        header_fill: '#112233',
        cell_fills: [{ row: 2, col: 2, fill: '#FFEEEE' }],
        font_size: 20,
      },
      { v1 },
    );
    expect(calls[0].arg).toEqual({
      type: 'table',
      x: 160,
      y: 300,
      width: 1600,
      rows: [
        ['Plan', 'Price'],
        ['Free', '$0'],
      ],
      header: true,
      headerFill: '#112233',
      cellFills: [{ row: 2, col: 2, fill: '#FFEEEE' }],
      fontSize: 20,
    });
  });

  it('slides_set_background PUTs colour and image id', async () => {
    const PATH = `PUT ${DECK}/slides/s1/background`;
    const { v1, calls } = fakeV1({ [PATH]: { id: 's1', background: {} } });
    await runTool(
      def('slides_set_background'),
      {
        document_id: 'd1',
        slide_id: 's1',
        color: '#000000',
        image_id: 'a.png',
      },
      { v1 },
    );
    expect(calls[0].arg).toEqual({ color: '#000000', imageId: 'a.png' });
  });

  it('slides_set_theme PATCHes theme id, colours and fonts', async () => {
    const { v1, calls } = fakeV1({
      [`PATCH ${DECK}/theme`]: { themeId: 'swiss' },
    });
    const res = await runTool(
      def('slides_set_theme'),
      {
        document_id: 'd1',
        theme_id: 'swiss',
        colors: { accent1: '#A93F48' },
        fonts: { heading: 'Georgia' },
      },
      { v1 },
    );
    expect(res.isError).toBeUndefined();
    expect(calls[0].arg).toEqual({
      themeId: 'swiss',
      colors: { accent1: '#A93F48' },
      fonts: { heading: 'Georgia' },
    });
  });

  it('slides_set_text passes format only when given', async () => {
    const PATH = `PATCH ${DECK}/slides/s1/elements/e1`;
    const { v1, calls } = fakeV1({ [PATH]: { id: 'e1' } });
    await runTool(
      def('slides_set_text'),
      { document_id: 'd1', slide_id: 's1', element_id: 'e1', text: 'a' },
      { v1 },
    );
    await runTool(
      def('slides_set_text'),
      {
        document_id: 'd1',
        slide_id: 's1',
        element_id: 'e1',
        text: '- a',
        format: 'markdown',
      },
      { v1 },
    );
    expect(calls.map((c) => c.arg)).toEqual([
      { text: 'a' },
      { text: '- a', format: 'markdown' },
    ]);
  });

  it('slides_lint accepts the new rules', async () => {
    const { v1, calls } = fakeV1({ [`GET ${DECK}/lint`]: { findings: [] } });
    const res = await runTool(
      def('slides_lint'),
      { document_id: 'd1', rules: ['vertical-budget', 'fake-table'] },
      { v1 },
    );
    expect(res.isError).toBeUndefined();
    expect(calls[0].arg).toMatchObject({ rules: 'vertical-budget,fake-table' });
  });
});
