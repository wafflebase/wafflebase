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

function text(result: { content: Array<{ text: string }> }): string {
  return result.content.map((c) => c.text).join('\n');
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
});
