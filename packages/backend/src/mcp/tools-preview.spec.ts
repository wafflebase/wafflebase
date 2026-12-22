import { runTool, TOOLS, type ToolDef } from './tools';
import { PREVIEW_TOOLS } from './tools-preview';
import { V1Client, V1Error } from './v1-client';

function def(name: string): ToolDef {
  const found = TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

function fakeV1(routes: Record<string, unknown>) {
  const calls: Array<{ method: string; path: string; arg?: unknown }> = [];
  const get = (path: string, arg?: unknown): Promise<unknown> => {
    calls.push({ method: 'GET', path, arg });
    const key = `GET ${path}`;
    if (!(key in routes)) {
      return Promise.reject(new V1Error(404, `No route ${key}`));
    }
    return Promise.resolve(routes[key]);
  };
  const v1 = { workspaceId: 'ws-1', get } as unknown as V1Client;
  return { v1, calls };
}

type Content = Array<{
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}>;

describe('preview tools', () => {
  it('are registered in the catalog as read tools', () => {
    for (const t of PREVIEW_TOOLS) {
      expect(def(t.name)).toBe(t);
      expect(t.class).toBe('read');
    }
  });

  describe('render_preview', () => {
    it('returns the PNG as an image with a freshness line', async () => {
      const { v1, calls } = fakeV1({
        'GET documents/d1/preview': {
          format: 'png',
          mimeType: 'image/png',
          data: 'iVBORw0KGgo=',
          width: 1280,
          height: 720,
          label: 'slide 3 of 10 (id s3)',
          target: { kind: 'slide', slide: 3 },
          notes: ['Approximate render.'],
          renderedAt: '2026-12-22T01:00:00.000Z',
          documentUpdatedAt: '2026-12-22T00:59:00.000Z',
        },
      });
      const result = await runTool(
        def('render_preview'),
        { document_id: 'd1', slide: '3', width: 1280 },
        { v1 },
      );
      expect(result.isError).toBeUndefined();
      expect(calls[0].arg).toEqual({
        format: 'png',
        slide: '3',
        page: undefined,
        width: 1280,
        region: undefined,
      });
      const content = result.content as Content;
      expect(content[0].text).toContain(
        'Rendered slide 3 of 10 (id s3) of d1 at 1280×720 px',
      );
      expect(content[0].text).toContain('last edited 2026-12-22T00:59:00.000Z');
      expect(content[0].text).toContain('- Approximate render.');
      expect(content[1]).toEqual({
        type: 'image',
        data: 'iVBORw0KGgo=',
        mimeType: 'image/png',
      });
      expect(result.structuredContent).toMatchObject({
        width: 1280,
        format: 'png',
      });
    });

    it('sends a board region as x,y,w,h', async () => {
      const { v1, calls } = fakeV1({ 'GET documents/b1/preview': {} });
      await runTool(
        def('render_preview'),
        {
          document_id: 'b1',
          region: { x: -10, y: 20, width: 300, height: 200 },
        },
        { v1 },
      );
      expect((calls[0].arg as { region: string }).region).toBe(
        '-10,20,300,200',
      );
    });

    it('falls back to SVG text when the server cannot rasterize', async () => {
      const { v1 } = fakeV1({
        'GET documents/d1/preview': {
          format: 'svg',
          svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
          notes: [
            'PNG rasterizer is not installed on this server; returning SVG instead.',
          ],
        },
      });
      const result = await runTool(
        def('render_preview'),
        { document_id: 'd1' },
        { v1 },
      );
      const content = result.content as Content;
      expect(content).toHaveLength(1);
      expect(content[0].text).toContain('<svg xmlns');
    });

    it('surfaces a missing slide as a tool error', async () => {
      const { v1 } = fakeV1({});
      const result = await runTool(
        def('render_preview'),
        { document_id: 'd1', slide: '99' },
        { v1 },
      );
      expect(result.isError).toBe(true);
    });
  });

  describe('docs_lint', () => {
    const blocks = [
      {
        id: 'h1',
        type: 'heading',
        headingLevel: 2,
        inlines: [{ text: '개요', style: {} }],
        style: {},
      },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `li${i}`,
        type: 'list-item',
        listKind: 'unordered',
        inlines: [{ text: `item ${i}`, style: {} }],
        style: {},
      })),
    ];

    it('reports findings with block references', async () => {
      const { v1 } = fakeV1({
        'GET documents/d1': { id: 'd1', type: 'doc' },
        'GET documents/d1/content': { blocks },
      });
      const result = await runTool(
        def('docs_lint'),
        { document_id: 'd1' },
        { v1 },
      );
      const text = (result.content as Content)[0].text!;
      expect(text).toMatch(/generic-heading: block h1 \(#1\)/);
      expect(text).toMatch(/missing-lead: block h1/);
      expect(text).toMatch(/bullet-wall: block li0 \(#2\)/);
      const structured = result.structuredContent as {
        counts: Record<string, number>;
        blockCount: number;
      };
      expect(structured.blockCount).toBe(9);
      expect(structured.counts['bullet-wall']).toBe(1);
    });

    it('narrows to the given rules', async () => {
      const { v1 } = fakeV1({
        'GET documents/d1': { id: 'd1', type: 'doc' },
        'GET documents/d1/content': { blocks },
      });
      const result = await runTool(
        def('docs_lint'),
        { document_id: 'd1', rules: ['generic-heading'] },
        { v1 },
      );
      const findings = (
        result.structuredContent as { findings: Array<{ rule: string }> }
      ).findings;
      expect(findings.map((f) => f.rule)).toEqual(['generic-heading']);
    });

    it('says so when there is nothing to report', async () => {
      const { v1 } = fakeV1({
        'GET documents/d1': { id: 'd1', type: 'doc' },
        'GET documents/d1/content': { blocks: [] },
      });
      const result = await runTool(
        def('docs_lint'),
        { document_id: 'd1' },
        { v1 },
      );
      expect((result.content as Content)[0].text).toBe(
        'No findings in 0 block(s).',
      );
    });

    it('refuses a non-doc document and points slides at slides_lint', async () => {
      const { v1, calls } = fakeV1({
        'GET documents/s1': { id: 's1', type: 'slides' },
      });
      const result = await runTool(
        def('docs_lint'),
        { document_id: 's1' },
        { v1 },
      );
      expect(result.isError).toBe(true);
      expect((result.content as Content)[0].text).toContain('slides_lint');
      expect(calls).toHaveLength(1);
    });
  });
});
