import { annotationsFor, runTool, TOOLS, type ToolDef } from './tools';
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
  } as unknown as V1Client;
  return { v1, calls };
}

function text(result: {
  content: Array<{ type: string; text?: string }>;
}): string {
  return result.content.map((c) => c.text ?? '').join('\n');
}

const FOLDER = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

describe('create, copy and template tools', () => {
  const saved = process.env.FRONTEND_URL;
  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://app.example.com';
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = saved;
  });

  it('classifies the tools', () => {
    expect(def('copy_document').class).toBe('write');
    expect(def('create_from_template').class).toBe('write');
    expect(def('list_templates').class).toBe('read');
    for (const name of ['copy_document', 'create_from_template']) {
      expect(annotationsFor(def(name)).destructiveHint).toBe(false);
    }
  });

  describe('create_document', () => {
    it("returns the new document's web URL", async () => {
      const { v1, calls } = fakeV1({
        'POST documents': { id: 'd1', title: 'Plan', type: 'doc' },
      });
      const result = await runTool(
        def('create_document'),
        { title: 'Plan', type: 'doc' },
        { v1 },
      );
      expect(result.isError).toBeUndefined();
      expect(calls[0].arg).toEqual({ title: 'Plan', type: 'doc' });
      expect(result.structuredContent).toMatchObject({
        id: 'd1',
        url: 'https://app.example.com/d/d1',
      });
      expect(text(result)).toContain('https://app.example.com/d/d1');
    });

    it('creates into a folder when folder_id is given', async () => {
      const { v1, calls } = fakeV1({
        'POST documents': {
          id: 's1',
          title: 'Budget',
          type: 'sheet',
          folderId: FOLDER,
        },
      });
      const result = await runTool(
        def('create_document'),
        { title: 'Budget', type: 'sheet', folder_id: FOLDER },
        { v1 },
      );
      expect(calls[0].arg).toEqual({
        title: 'Budget',
        type: 'sheet',
        folderId: FOLDER,
      });
      expect(result.structuredContent).toMatchObject({
        folderId: FOLDER,
        url: 'https://app.example.com/s/s1',
      });
    });

    it('omits the URL when the frontend origin is not configured', async () => {
      process.env.FRONTEND_URL = 'not a url';
      const { v1 } = fakeV1({
        'POST documents': { id: 'n1', title: 'Notes', type: 'note' },
      });
      const result = await runTool(
        def('create_document'),
        { title: 'Notes', type: 'note' },
        { v1 },
      );
      expect(result.isError).toBeUndefined();
      expect(result.structuredContent).not.toHaveProperty('url');
    });
  });

  describe('copy_document', () => {
    it('copies over the v1 copy route and returns the copy with its URL', async () => {
      const { v1, calls } = fakeV1({
        'POST documents/p%201/copy': {
          id: 'p2',
          title: 'Deck (copy)',
          type: 'slides',
        },
      });
      const result = await runTool(
        def('copy_document'),
        { document_id: 'p 1' },
        { v1 },
      );
      expect(result.isError).toBeUndefined();
      expect(calls).toEqual([
        { method: 'POST', path: 'documents/p%201/copy', arg: undefined },
      ]);
      expect(result.structuredContent).toMatchObject({
        id: 'p2',
        title: 'Deck (copy)',
        type: 'slides',
        url: 'https://app.example.com/p/p2',
      });
    });

    it('reports a missing source as a tool error', async () => {
      const { v1 } = fakeV1({});
      const result = await runTool(
        def('copy_document'),
        { document_id: 'nope' },
        { v1 },
      );
      expect(result.isError).toBe(true);
      expect(text(result)).toContain('404');
    });
  });

  describe('list_templates', () => {
    it('lists the workspace gallery by default as compact cards', async () => {
      const { v1, calls } = fakeV1({
        'GET templates': {
          items: [
            {
              id: 't1',
              documentType: 'doc',
              title: 'Weekly report',
              description: 'A one-page status update',
              category: 'reports',
              tags: ['weekly'],
              locale: 'ko',
              fillable: true,
              useCount: 12,
              thumbnailId: 'x',
              visibility: 'workspace',
              status: 'listed',
              publishedAt: '2026-12-01T00:00:00.000Z',
              author: { id: 1, username: 'a', photo: null },
              canManage: false,
              review: null,
            },
          ],
          nextCursor: null,
        },
      });
      // The SDK validates arguments (applying defaults) before the handler.
      const args: unknown = def('list_templates').inputSchema.parse({});
      const result = await runTool(def('list_templates'), args, { v1 });
      expect(result.isError).toBeUndefined();
      expect(calls[0]).toEqual({
        method: 'GET',
        path: 'templates',
        arg: {
          scope: 'workspace',
          type: undefined,
          locale: undefined,
          q: undefined,
          limit: 24,
          cursor: undefined,
        },
      });
      expect(result.structuredContent).toEqual({
        templates: [
          {
            id: 't1',
            title: 'Weekly report',
            type: 'doc',
            description: 'A one-page status update',
            category: 'reports',
            tags: ['weekly'],
            locale: 'ko',
            fillable: true,
            useCount: 12,
          },
        ],
        nextCursor: null,
      });
    });

    it('passes scope, type, locale, query, limit and cursor through', async () => {
      const { v1, calls } = fakeV1({
        'GET templates': { items: [], nextCursor: 'c2' },
      });
      const result = await runTool(
        def('list_templates'),
        {
          scope: 'public',
          type: 'slides',
          locale: 'ko',
          query: 'pitch',
          limit: 5,
          cursor: 'a3bb189e-8bf9-4888-9912-ace4e6543002',
        },
        { v1 },
      );
      expect(calls[0].arg).toEqual({
        scope: 'public',
        type: 'slides',
        locale: 'ko',
        q: 'pitch',
        limit: 5,
        cursor: 'a3bb189e-8bf9-4888-9912-ace4e6543002',
      });
      expect(result.structuredContent).toEqual({
        templates: [],
        nextCursor: 'c2',
      });
    });
  });

  describe('create_from_template', () => {
    it('starts a document from the template and returns its id and URL', async () => {
      const { v1, calls } = fakeV1({
        'POST templates/t1/use': {
          id: 'd9',
          title: 'Weekly report',
          type: 'doc',
        },
      });
      const result = await runTool(
        def('create_from_template'),
        { template_id: 't1' },
        { v1 },
      );
      expect(result.isError).toBeUndefined();
      expect(calls[0]).toEqual({
        method: 'POST',
        path: 'templates/t1/use',
        arg: {},
      });
      expect(result.structuredContent).toMatchObject({
        id: 'd9',
        title: 'Weekly report',
        type: 'doc',
        url: 'https://app.example.com/d/d9',
        fillable: false,
      });
    });

    it('says when the new document is a form to fill in', async () => {
      const { v1 } = fakeV1({
        'POST templates/t1/use': { id: 'd9', type: 'doc', fillable: true },
      });
      const result = await runTool(
        def('create_from_template'),
        { template_id: 't1' },
        { v1 },
      );
      expect(result.structuredContent).toMatchObject({ fillable: true });
    });

    it('files the new document into a folder when asked', async () => {
      const { v1, calls } = fakeV1({
        'POST templates/t1/use': { id: 'd9', title: 'W', type: 'doc' },
      });
      await runTool(
        def('create_from_template'),
        { template_id: 't1', folder_id: FOLDER },
        { v1 },
      );
      expect(calls[0].arg).toEqual({ folderId: FOLDER });
    });
  });
});
