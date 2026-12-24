import { COMMENTS_TOOLS } from './tools-comments';
import { runTool, TOOLS, type ToolDef } from './tools';
import { V1Client, V1Error } from './v1-client';

function def(name: string): ToolDef {
  const found = COMMENTS_TOOLS.find((t) => t.name === name);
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

const ALICE = { userId: '1', username: 'alice', photo: 'https://x/a.png' };
const BOB = { userId: '2', username: 'bob' };
const T0 = Date.UTC(2026, 11, 20, 9, 0, 0);

const THREADS = [
  {
    id: 't-cell',
    anchor: {
      kind: 'sheet-cell',
      tabId: 'tab-1',
      rowId: 'r1',
      colId: 'c1',
      ref: 'B2',
    },
    comments: [
      { id: 'c1', author: ALICE, body: 'Is this total right?', createdAt: T0 },
      {
        id: 'c2',
        author: BOB,
        body: 'Checking.',
        createdAt: T0 + 60_000,
        editedAt: T0 + 120_000,
      },
    ],
    resolved: false,
    createdAt: T0,
  },
  {
    id: 't-text',
    anchor: {
      kind: 'docs-range',
      blockId: 'b-7',
      posRange: [{ leftSiblingID: 'x' }, { leftSiblingID: 'y' }],
      quotedText: 'quarterly revenue grew 12%',
    },
    comments: [
      { id: 'c3', author: BOB, body: 'Source?', createdAt: T0 + 1000 },
    ],
    resolved: true,
    resolvedAt: T0 + 5000,
    resolvedBy: ALICE,
    createdAt: T0 + 1000,
  },
  {
    id: 't-pdf',
    anchor: {
      kind: 'pdf-region',
      pageIndex: 2,
      rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
    },
    comments: [{ id: 'c4', author: ALICE, body: 'Typo', createdAt: T0 }],
    resolved: false,
    createdAt: T0,
  },
  {
    id: 't-pdf-text',
    anchor: {
      kind: 'pdf-text',
      pageIndex: 0,
      rects: [{ x: 0, y: 0, w: 1, h: 0.1 }],
      quote: 'Terms and conditions',
    },
    comments: [{ id: 'c5', author: BOB, body: 'Reword', createdAt: T0 }],
    resolved: false,
    createdAt: T0,
  },
];

describe('comment tools', () => {
  it('are spread into the catalog', () => {
    for (const t of COMMENTS_TOOLS) {
      expect(TOOLS).toContain(t);
    }
    expect(COMMENTS_TOOLS.map((t) => t.name).sort()).toEqual([
      'comment_reply',
      'comment_resolve',
      'comments_list',
    ]);
    expect(def('comments_list').class).toBe('read');
    expect(def('comment_reply').class).toBe('write');
    expect(def('comment_resolve').class).toBe('write');
    expect(def('comment_reply').overwrites).toBeFalsy();
    expect(def('comment_resolve').overwrites).toBeFalsy();
  });

  describe('comments_list', () => {
    it('lists open threads by default with compact anchors', async () => {
      const { v1, calls } = fakeV1({
        'GET documents/doc%201/comments': { threads: THREADS },
      });
      const result = await runTool(
        def('comments_list'),
        def('comments_list').inputSchema.parse({ document_id: 'doc 1' }),
        { v1 },
      );
      expect(result.isError).toBeUndefined();
      expect(calls).toEqual([
        { method: 'GET', path: 'documents/doc%201/comments', arg: undefined },
      ]);
      const out = result.structuredContent as {
        total: number;
        open: number;
        resolved: number;
        threads: Array<Record<string, unknown>>;
      };
      expect(out.total).toBe(4);
      expect(out.open).toBe(3);
      expect(out.resolved).toBe(1);
      expect(out.threads.map((t) => t.id)).toEqual([
        't-cell',
        't-pdf',
        't-pdf-text',
      ]);
      expect(out.threads[0]).toEqual({
        id: 't-cell',
        anchor: { type: 'cell', tab_id: 'tab-1', ref: 'B2' },
        resolved: false,
        comments: [
          {
            id: 'c1',
            author: 'alice',
            body: 'Is this total right?',
            created_at: '2026-12-20T09:00:00.000Z',
          },
          {
            id: 'c2',
            author: 'bob',
            body: 'Checking.',
            created_at: '2026-12-20T09:01:00.000Z',
            edited: true,
          },
        ],
      });
      expect(out.threads[1].anchor).toEqual({
        type: 'pdf_region',
        page: 3,
        rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
      });
      expect(out.threads[2].anchor).toEqual({
        type: 'pdf_text',
        page: 1,
        quote: 'Terms and conditions',
      });
      // The CRDT position pair and author photos never reach the model.
      expect(text(result)).not.toContain('leftSiblingID');
      expect(text(result)).not.toContain('photo');
      expect(text(result)).not.toContain('rowId');
    });

    it('shows resolved threads with who resolved them', async () => {
      const { v1 } = fakeV1({
        'GET documents/d/comments': { threads: THREADS },
      });
      const result = await runTool(
        def('comments_list'),
        def('comments_list').inputSchema.parse({
          document_id: 'd',
          status: 'resolved',
        }),
        { v1 },
      );
      const out = result.structuredContent as {
        threads: Array<Record<string, unknown>>;
      };
      expect(out.threads).toEqual([
        {
          id: 't-text',
          anchor: {
            type: 'text',
            quote: 'quarterly revenue grew 12%',
            block_id: 'b-7',
          },
          resolved: true,
          resolved_by: 'alice',
          comments: [
            {
              id: 'c3',
              author: 'bob',
              body: 'Source?',
              created_at: '2026-12-20T09:00:01.000Z',
            },
          ],
        },
      ]);
    });

    it('returns every thread with status "all"', async () => {
      const { v1 } = fakeV1({
        'GET documents/d/comments': { threads: THREADS },
      });
      const result = await runTool(
        def('comments_list'),
        def('comments_list').inputSchema.parse({
          document_id: 'd',
          status: 'all',
        }),
        { v1 },
      );
      const out = result.structuredContent as { threads: unknown[] };
      expect(out.threads).toHaveLength(4);
    });

    it('marks a sheet thread whose cell was deleted as orphaned', async () => {
      const { v1 } = fakeV1({
        'GET documents/d/comments': {
          threads: [
            {
              ...THREADS[0],
              anchor: { ...THREADS[0].anchor, ref: null },
            },
          ],
        },
      });
      const result = await runTool(
        def('comments_list'),
        def('comments_list').inputSchema.parse({ document_id: 'd' }),
        { v1 },
      );
      const out = result.structuredContent as {
        threads: Array<{ anchor: unknown }>;
      };
      expect(out.threads[0].anchor).toEqual({
        type: 'cell',
        tab_id: 'tab-1',
        ref: null,
        orphaned: true,
      });
    });

    it('caps a long quote and passes unknown anchors through by kind', async () => {
      const long = 'x'.repeat(1000);
      const { v1 } = fakeV1({
        'GET documents/d/comments': {
          threads: [
            {
              ...THREADS[1],
              resolved: false,
              anchor: { ...THREADS[1].anchor, quotedText: long },
            },
            { ...THREADS[2], id: 't-board', anchor: { kind: 'board', x: 1 } },
          ],
        },
      });
      const result = await runTool(
        def('comments_list'),
        def('comments_list').inputSchema.parse({ document_id: 'd' }),
        { v1 },
      );
      const out = result.structuredContent as {
        threads: Array<{ anchor: { quote?: string; type: string } }>;
      };
      expect(out.threads[0].anchor.quote!.length).toBeLessThan(260);
      expect(out.threads[0].anchor.quote!.endsWith('…')).toBe(true);
      expect(out.threads[1].anchor).toEqual({ type: 'board' });
    });

    it('surfaces the v1 refusal for a type without comments', async () => {
      const { v1 } = fakeV1({
        'GET documents/n/comments': new V1Error(
          400,
          'Comments are available on sheet / doc / pdf / slides documents; "n" is a "note" document.',
        ),
      });
      const result = await runTool(
        def('comments_list'),
        def('comments_list').inputSchema.parse({ document_id: 'n' }),
        { v1 },
      );
      expect(result.isError).toBe(true);
      expect(text(result)).toContain('sheet / doc / pdf');
    });
  });

  describe('comment_reply', () => {
    it('posts the reply to the thread', async () => {
      const { v1, calls } = fakeV1({
        'POST documents/d/comments/t%2F1/replies': {
          threadId: 't/1',
          comment: { id: 'c9', author: BOB, body: 'Fixed', createdAt: T0 },
        },
      });
      const result = await runTool(
        def('comment_reply'),
        def('comment_reply').inputSchema.parse({
          document_id: 'd',
          thread_id: 't/1',
          body: 'Fixed',
        }),
        { v1 },
      );
      expect(result.isError).toBeUndefined();
      expect(calls).toEqual([
        {
          method: 'POST',
          path: 'documents/d/comments/t%2F1/replies',
          arg: { body: 'Fixed' },
        },
      ]);
      expect(result.structuredContent).toEqual({
        thread_id: 't/1',
        comment: {
          id: 'c9',
          author: 'bob',
          body: 'Fixed',
          created_at: '2026-12-20T09:00:00.000Z',
        },
      });
    });

    it('rejects an empty body before calling the API', () => {
      expect(() =>
        def('comment_reply').inputSchema.parse({
          document_id: 'd',
          thread_id: 't',
          body: '',
        }),
      ).toThrow();
    });
  });

  describe('comment_resolve', () => {
    it('resolves a thread by default', async () => {
      const { v1, calls } = fakeV1({
        'PATCH documents/d/comments/t-cell': {
          ...THREADS[0],
          resolved: true,
          resolvedAt: T0 + 9000,
          resolvedBy: BOB,
        },
      });
      const result = await runTool(
        def('comment_resolve'),
        def('comment_resolve').inputSchema.parse({
          document_id: 'd',
          thread_id: 't-cell',
        }),
        { v1 },
      );
      expect(calls).toEqual([
        {
          method: 'PATCH',
          path: 'documents/d/comments/t-cell',
          arg: { resolved: true },
        },
      ]);
      expect(result.structuredContent).toEqual({
        id: 't-cell',
        resolved: true,
        resolved_by: 'bob',
      });
    });

    it('reopens a thread with resolved: false', async () => {
      const { v1, calls } = fakeV1({
        'PATCH documents/d/comments/t-text': {
          ...THREADS[1],
          resolved: false,
          resolvedAt: undefined,
          resolvedBy: undefined,
        },
      });
      const result = await runTool(
        def('comment_resolve'),
        def('comment_resolve').inputSchema.parse({
          document_id: 'd',
          thread_id: 't-text',
          resolved: false,
        }),
        { v1 },
      );
      expect(calls[0].arg).toEqual({ resolved: false });
      expect(result.structuredContent).toEqual({
        id: 't-text',
        resolved: false,
      });
    });
  });
});
