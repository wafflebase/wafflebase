import {
  parseRange,
  rangeToA1,
  toA1,
  columnToLetters,
  lettersToColumn,
} from './a1';
import { MAX_OUTPUT_CHARS } from './render';
import {
  annotationsFor,
  READ_ONLY_GRANT_MESSAGE,
  runTool,
  TOOLS,
  type ToolDef,
} from './tools';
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

describe('tool catalog', () => {
  const READ = [
    'list_documents',
    'search_documents',
    'read_document',
    'sheets_read_range',
    'sheets_list_charts',
    'docs_list_blocks',
    'docs_list_fields',
    'slides_list_elements',
    'list_chat_channels',
    'list_revisions',
    'forms_status',
    'forms_responses',
    'comments_list',
    'list_templates',
    'slides_list_layouts',
    'slides_lint',
    'guide',
    'board_list_elements',
    'render_preview',
    'docs_lint',
  ];
  const WRITE = [
    'create_document',
    'sheets_write_range',
    'docs_insert_markdown',
    'docs_replace_text',
    'notes_append',
    'notes_replace_text',
    'slides_add_slide',
    'slides_set_text',
    'board_add_stickies',
    'comment_add',
    'snapshot_document',
    'comment_reply',
    'comment_resolve',
    'sheets_format_range',
    'sheets_set_dimensions',
    'sheets_add_tab',
    'sheets_rename_tab',
    'sheets_add_chart',
    'sheets_update_chart',
    'sheets_add_conditional_format',
    'sheets_insert_image',
    'copy_document',
    'create_from_template',
    'docs_fill_fields',
    'slides_add_element',
    'slides_set_notes',
    'slides_duplicate_slide',
    'slides_move_slide',
    'upload_image',
    'board_add_sections',
    'board_add_text',
    'board_add_shapes',
    'board_add_connectors',
    'board_update_elements',
    'slides_add_table',
    'slides_build',
    'slides_set_background',
    'slides_set_theme',
    'docs_export_pdf',
  ];
  const SENSITIVE = [
    'docs_delete_block',
    'slides_delete_slide',
    'restore_revision',
    'chat_send_message',
    'forms_set_definition',
    'forms_publish',
    'sheets_delete_tab',
    'sheets_delete_chart',
    'board_delete_elements',
  ];

  // Write tools that replace existing content: hard to reverse without a
  // snapshot, so hosts should confirm them.
  const OVERWRITING = [
    'sheets_write_range',
    'docs_replace_text',
    'notes_replace_text',
    'slides_set_text',
    'sheets_format_range',
    'sheets_update_chart',
    'slides_set_notes',
    'board_update_elements',
    'slides_build',
    'slides_set_background',
    'slides_set_theme',
    'docs_fill_fields',
  ];

  it('exposes exactly the design-doc tools, each with a title', () => {
    expect(TOOLS.map((t) => t.name).sort()).toEqual(
      [...READ, ...WRITE, ...SENSITIVE].sort(),
    );
    for (const t of TOOLS) {
      expect(t.title).toBeTruthy();
      expect(t.description.length).toBeGreaterThan(10);
    }
  });

  it('annotates each class the way hosts map Read / Write / Sensitive', () => {
    // Hosts (the ChatGPT plugin scan) require all three hints as explicit
    // booleans, read tools included.
    for (const t of TOOLS) {
      const a = annotationsFor(t);
      expect(typeof a.readOnlyHint).toBe('boolean');
      expect(typeof a.destructiveHint).toBe('boolean');
      expect(typeof a.openWorldHint).toBe('boolean');
    }
    for (const name of READ) {
      expect(annotationsFor(def(name))).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      });
    }
    for (const name of WRITE) {
      expect(annotationsFor(def(name))).toMatchObject({
        readOnlyHint: false,
        destructiveHint: OVERWRITING.includes(name),
        openWorldHint: false,
      });
    }
    for (const name of SENSITIVE) {
      expect(annotationsFor(def(name))).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      });
    }
    expect(annotationsFor(def('chat_send_message')).openWorldHint).toBe(true);
    expect(annotationsFor(def('forms_publish')).openWorldHint).toBe(true);
    expect(annotationsFor(def('restore_revision')).openWorldHint).toBe(false);
  });

  it('never exposes a whole-content replace', () => {
    expect(TOOLS.some((t) => /replace_content|put_content/.test(t.name))).toBe(
      false,
    );
  });
});

describe('sheets_write_range', () => {
  const tabs = [
    { id: 'tab-1', name: 'Sheet1', type: 'sheet' },
    { id: 'tab-2', name: 'Budget', type: 'sheet' },
  ];

  it('maps a 2D array from the anchor into one batch PATCH', async () => {
    const { v1, calls } = fakeV1({
      'GET documents/doc-1/tabs': tabs,
      'PATCH documents/doc-1/tabs/tab-2/cells': { updated: 6 },
    });
    const result = await runTool(
      def('sheets_write_range'),
      {
        document_id: 'doc-1',
        tab_id: 'budget',
        anchor: 'Y9',
        values: [
          ['Item', 'Cost', 'Paid'],
          ['Rent', 1200, true],
        ],
      },
      { v1 },
    );
    expect(result.isError).toBeUndefined();
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch?.arg).toEqual({
      cells: {
        Y9: 'Item',
        Z9: 'Cost',
        AA9: 'Paid',
        Y10: 'Rent',
        Z10: '1200',
        AA10: 'TRUE',
      },
    });
    expect(result.structuredContent).toEqual({
      tab: { id: 'tab-2', name: 'Budget' },
      range: 'Y9:AA10',
      updated: 6,
      recalcPending: false,
    });
  });

  it('flags recalcPending when any value is a formula, and null clears', async () => {
    const { v1, calls } = fakeV1({
      'GET documents/doc-1/tabs': tabs,
      'PATCH documents/doc-1/tabs/tab-1/cells': { updated: 2 },
    });
    const result = await runTool(
      def('sheets_write_range'),
      { document_id: 'doc-1', anchor: 'A1', values: [['=SUM(B1:B3)', null]] },
      { v1 },
    );
    expect(calls.find((c) => c.method === 'PATCH')?.arg).toEqual({
      cells: { A1: '=SUM(B1:B3)', B1: null },
    });
    expect(result.structuredContent).toMatchObject({ recalcPending: true });
  });

  it('reports a bad anchor as a tool error without calling the API', async () => {
    const { v1, calls } = fakeV1({});
    const result = await runTool(
      def('sheets_write_range'),
      { document_id: 'doc-1', anchor: 'nope', values: [['x']] },
      { v1 },
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('not an A1 cell reference');
    expect(calls).toHaveLength(0);
  });
});

describe('sheets_read_range', () => {
  it('returns a dense grid over the range plus formulas', async () => {
    const { v1, calls } = fakeV1({
      'GET documents/doc-1/tabs': [{ id: 't1', name: 'Sheet1' }],
      'GET documents/doc-1/tabs/t1/cells': [
        { ref: 'A1', value: 'x', formula: null },
        { ref: 'B2', value: '3', formula: '=1+2' },
      ],
    });
    const result = await runTool(
      def('sheets_read_range'),
      { document_id: 'doc-1', range: 'B2:A1' },
      { v1 },
    );
    expect(calls[1].arg).toEqual({ range: 'A1:B2' });
    expect(result.structuredContent).toEqual({
      tab: { id: 't1', name: 'Sheet1' },
      range: 'A1:B2',
      values: [
        ['x', ''],
        ['', '3'],
      ],
      formulas: { B2: '=1+2' },
    });
  });
});

describe('read_document', () => {
  it('renders a note as Markdown and truncates long output with a note', async () => {
    const long = 'a'.repeat(MAX_OUTPUT_CHARS + 500);
    const { v1 } = fakeV1({
      'GET documents/n1': { id: 'n1', title: 'Notes', type: 'note' },
      'GET documents/n1/content': { content: long },
    });
    const result = await runTool(
      def('read_document'),
      { document_id: 'n1' },
      { v1 },
    );
    const out = text(result);
    expect(out.startsWith('# Notes')).toBe(true);
    expect(out).toContain('[truncated: showing');
    expect(out.length).toBeLessThan(MAX_OUTPUT_CHARS + 300);
  });

  it('renders a deck as an outline with slide ids and filters by number', async () => {
    const textBody = (t: string) => ({
      blocks: [
        {
          id: 'b',
          type: 'paragraph',
          inlines: [{ text: t, style: {} }],
          style: {},
        },
      ],
    });
    const deck = {
      slides: [
        {
          id: 's1',
          elements: [{ id: 'e1', type: 'text', data: textBody('Hello') }],
          notes: [],
        },
        {
          id: 's2',
          elements: [{ id: 'e2', type: 'text', data: textBody('World') }],
          notes: [],
        },
      ],
    };
    const { v1 } = fakeV1({
      'GET documents/d1': { id: 'd1', title: 'Deck', type: 'slides' },
      'GET documents/d1/content': deck,
    });
    const all = text(
      await runTool(def('read_document'), { document_id: 'd1' }, { v1 }),
    );
    expect(all).toContain('## Slide 1 (id: s1)');
    expect(all).toContain('Hello');
    expect(all).toContain('## Slide 2 (id: s2)');
    const one = text(
      await runTool(
        def('read_document'),
        { document_id: 'd1', slide: '2' },
        { v1 },
      ),
    );
    expect(one).not.toContain('Hello');
    expect(one).toContain('World');
  });

  it('reads one sheet tab with an optional range', async () => {
    const { v1, calls } = fakeV1({
      'GET documents/s1': { id: 's1', title: 'Budget', type: 'sheet' },
      'GET documents/s1/tabs': [
        { id: 't1', name: 'Sheet1', type: 'sheet' },
        { id: 't2', name: 'Q2', type: 'sheet' },
      ],
      'GET documents/s1/tabs/t2/cells': [
        { ref: 'A1', value: '5', formula: '=2+3' },
      ],
    });
    const out = text(
      await runTool(
        def('read_document'),
        { document_id: 's1', tab_id: 'Q2', range: 'a1:c3' },
        { v1 },
      ),
    );
    expect(calls.filter((c) => c.path.endsWith('/tabs'))).toHaveLength(1);
    expect(calls.at(-1)?.arg).toEqual({ range: 'A1:C3' });
    expect(out).toContain('Tab: Q2 (t2), range A1:C3');
    expect(out).toContain('A1\t5\t=2+3');
  });
});

describe('error mapping', () => {
  it('turns a v1 error into an MCP tool error instead of throwing', async () => {
    const { v1 } = fakeV1({
      'GET documents/missing': new V1Error(404, 'Document not found'),
    });
    const result = await runTool(
      def('read_document'),
      { document_id: 'missing' },
      { v1 },
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(
      'Wafflebase API error 404: Document not found',
    );
  });

  it('explains a read-only grant when a write is refused', async () => {
    const { v1 } = fakeV1({
      'POST documents/n1/content/append': new V1Error(
        403,
        'This API key does not have write access',
      ),
    });
    const result = await runTool(
      def('notes_append'),
      { document_id: 'n1', markdown: 'hi' },
      { v1 },
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(READ_ONLY_GRANT_MESSAGE);
  });
});

describe('new granular routes', () => {
  it('sends docs_insert_markdown per the route contract', async () => {
    const { v1, calls } = fakeV1({
      'POST documents/d1/content/blocks': { blockIds: ['b9'] },
    });
    const result = await runTool(
      def('docs_insert_markdown'),
      { document_id: 'd1', markdown: '# Hi', after_block_id: 'b1' },
      { v1 },
    );
    expect(calls[0].arg).toEqual({ markdown: '# Hi', afterBlockId: 'b1' });
    expect(text(result)).toContain('b9');
  });

  it('passes search filters as a comma list', async () => {
    const { v1, calls } = fakeV1({
      'GET documents': [{ id: 'x', title: 'Plan', type: 'doc' }],
    });
    await runTool(
      def('search_documents'),
      { query: 'plan', types: ['doc', 'note'] },
      { v1 },
    );
    expect(calls[0].arg).toEqual({ q: 'plan', type: 'doc,note' });
  });

  it('encodes ids taken from tool input into path segments', async () => {
    const { v1, calls } = fakeV1({
      'PATCH documents/d1/slides/s%2F1/elements/e%3F': { ok: true },
    });
    await runTool(
      def('slides_set_text'),
      { document_id: 'd1', slide_id: 's/1', element_id: 'e?', text: 'x' },
      { v1 },
    );
    expect(calls[0].path).toBe('documents/d1/slides/s%2F1/elements/e%3F');
  });
});

describe('docs_replace_text', () => {
  const BLOCKS = {
    blocks: [
      { id: 'b1', type: 'heading', text: 'Launch plan' },
      {
        id: 'b2',
        type: 'paragraph',
        text: 'Revenue grew   24% in Q3, driven by the EU rollout.',
      },
      { id: 'b3', type: 'table', text: 'Region\tOwner\nEU\tMina' },
    ],
  };

  it('reports the replacement count when something matched', async () => {
    const { v1, calls } = fakeV1({
      'POST documents/d1/content/replace-text': { replacements: 2 },
    });
    const result = await runTool(
      def('docs_replace_text'),
      { document_id: 'd1', find: 'EU', replace: 'Europe', all: true },
      { v1 },
    );
    expect(result.isError).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].arg).toEqual({ find: 'EU', replace: 'Europe', all: true });
    expect(text(result)).toContain('"replacements": 2');
  });

  it('fails on zero matches and quotes the text the find was meant to hit', async () => {
    const { v1, calls } = fakeV1({
      'POST documents/d1/content/replace-text': { replacements: 0 },
      'GET documents/d1/content/blocks': BLOCKS,
    });
    const result = await runTool(
      def('docs_replace_text'),
      { document_id: 'd1', find: 'Revenue grew **24%** in Q3', replace: 'x' },
      { v1 },
    );
    expect(result.isError).toBe(true);
    const out = text(result);
    expect(out).toContain('Nothing changed');
    // The exact document text, extra spaces included, ready to copy.
    expect(out).toContain('"Revenue grew   24% in Q3"');
    expect(out).toContain('block b2');
    expect(out).toMatch(/exact/i);
    expect(out).toContain('**');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST documents/d1/content/replace-text',
      'GET documents/d1/content/blocks',
    ]);
  });

  it('matches table cells written with Markdown pipes', async () => {
    const { v1 } = fakeV1({
      'POST documents/d1/content/replace-text': { replacements: 0 },
      'GET documents/d1/content/blocks': BLOCKS,
    });
    const result = await runTool(
      def('docs_replace_text'),
      { document_id: 'd1', find: '| EU | Mina |', replace: 'x' },
      { v1 },
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('block b3');
  });

  it('falls back to the block sharing the most words', async () => {
    const { v1 } = fakeV1({
      'POST documents/d1/content/replace-text': { replacements: 0 },
      'GET documents/d1/content/blocks': BLOCKS,
    });
    const result = await runTool(
      def('docs_replace_text'),
      { document_id: 'd1', find: 'driven by the US rollout', replace: 'x' },
      { v1 },
    );
    expect(result.isError).toBe(true);
    const out = text(result);
    expect(out).toContain('block b2');
    expect(out).toContain('EU rollout');
  });

  it('still fails clearly when no candidate exists or blocks cannot be read', async () => {
    const { v1 } = fakeV1({
      'POST documents/d1/content/replace-text': { replacements: 0 },
    });
    const result = await runTool(
      def('docs_replace_text'),
      { document_id: 'd1', find: 'zzz', replace: 'x' },
      { v1 },
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Nothing changed');
    expect(text(result)).toContain('docs_list_blocks');
  });
});

describe('a1 helpers', () => {
  it('round-trips columns and ranges', () => {
    expect(columnToLetters(27)).toBe('AA');
    expect(lettersToColumn('AA')).toBe(27);
    expect(toA1({ row: 3, col: 703 })).toBe('AAA3');
    expect(rangeToA1(parseRange('$c$5:a1'))).toBe('A1:C5');
    expect(() => parseRange('A1:')).toThrow();
  });
});

describe('V1Client', () => {
  it('scopes paths to the workspace and forwards the caller token', async () => {
    const fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve('[]'),
    });
    const client = new V1Client({
      baseUrl: 'http://127.0.0.1:3000/',
      workspaceId: 'ws 1',
      token: 'wfo_abc',
      clientIp: '203.0.113.9',
      fetch,
    });
    await client.get('documents', { q: 'a b', type: undefined });
    const [url, init] = fetch.mock.calls[0] as [
      string,
      { headers: Record<string, string> },
    ];
    expect(url).toBe(
      'http://127.0.0.1:3000/api/v1/workspaces/ws%201/documents?q=a+b',
    );
    expect(init.headers.Authorization).toBe('Bearer wfo_abc');
    expect(init.headers['X-Forwarded-For']).toBe('203.0.113.9');
  });

  it('raises V1Error with the Nest message on a non-2xx', async () => {
    const fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: () =>
        Promise.resolve(
          JSON.stringify({
            statusCode: 400,
            message: ['a', 'b'],
            error: 'Bad Request',
          }),
        ),
    });
    const client = new V1Client({
      baseUrl: 'http://x',
      workspaceId: 'w',
      token: 't',
      fetch,
    });
    await expect(client.post('documents', {})).rejects.toMatchObject({
      status: 400,
      message: 'a; b',
    });
  });
});

// Request shapes must match the v1 DTOs the tools call
// (`ApiV1PostChatMessageDto.text`, docs-edit's tab-less block routes).
describe('v1 request contracts', () => {
  it('chat_send_message posts { text }', async () => {
    const { v1, calls } = fakeV1({
      'POST chat/channels/c-1/messages': { id: 'm-1' },
    });
    const result = await runTool(
      def('chat_send_message'),
      { channel_id: 'c-1', text: 'hello' },
      { v1 },
    );
    expect(result.isError).toBeUndefined();
    expect(calls[0].arg).toEqual({ text: 'hello' });
  });

  it('docs_list_blocks sends no tabId (docs have a single body)', async () => {
    const { v1, calls } = fakeV1({
      'GET documents/d-1/content/blocks': { blocks: [] },
    });
    await runTool(def('docs_list_blocks'), { document_id: 'd-1' }, { v1 });
    expect(calls[0]).toEqual({
      method: 'GET',
      path: 'documents/d-1/content/blocks',
      arg: undefined,
    });
  });
});

describe('read_document sheet range cap', () => {
  it('refuses an explicit range over the cell cap before fetching cells', async () => {
    const { v1, calls } = fakeV1({
      'GET documents/s1': { id: 's1', type: 'sheet', title: 'Big' },
      'GET documents/s1/tabs': [{ id: 't1', name: 'Sheet1', type: 'sheet' }],
    });
    const result = await runTool(
      def('read_document'),
      { document_id: 's1', range: 'A1:Z100000' },
      { v1 },
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/more than 10000 cells/);
    expect(calls.some((c) => c.path.endsWith('/cells'))).toBe(false);
  });
});

describe('form tools', () => {
  const STATUS = {
    documentId: 'f1',
    publication: {
      publicId: 'pub1',
      version: 3,
      publishedAt: '2026-12-18T00:00:00.000Z',
      accepting: true,
      audience: 'link',
    },
    link: null,
    respondUrl: 'https://app.example.com/r/pub1',
    counts: { pending: 0, applied: 2 },
  };
  const DEFINITION = {
    title: 'Survey',
    description: '',
    items: [
      {
        id: 'q1',
        kind: 'question',
        type: 'short',
        title: 'Name',
        required: true,
      },
    ],
    theme: { preset: 'maple' },
    settings: {
      audience: 'link',
      oneResponsePerMember: false,
      accepting: true,
      confirmationMessage: '',
      closedMessage: '',
    },
  };

  it('forms_publish posts to the publish route and returns the server status', async () => {
    const { v1, calls } = fakeV1({ 'POST forms/f1/publish': STATUS });
    const result = await runTool(
      def('forms_publish'),
      { document_id: 'f1' },
      { v1 },
    );
    expect(result.isError).toBeUndefined();
    expect(calls).toEqual([
      { method: 'POST', path: 'forms/f1/publish', arg: undefined },
    ]);
    expect(result.structuredContent).toEqual(STATUS);
  });

  it('forms_status returns the status as the server sent it', async () => {
    const unpublished = { ...STATUS, publication: null, respondUrl: null };
    const { v1 } = fakeV1({ 'GET forms/f1': unpublished });
    const result = await runTool(
      def('forms_status'),
      { document_id: 'f1' },
      { v1 },
    );
    expect(result.structuredContent).toEqual(unpublished);
  });

  it('forms_responses pages with offset and limit', async () => {
    const page = {
      columns: [
        { key: 'ts', title: 'Timestamp' },
        { key: 'q1', title: 'Name' },
      ],
      rows: [['2026-12-18 09:00', 'Ada']],
      total: 1,
    };
    const { v1, calls } = fakeV1({ 'GET forms/f1/responses': page });
    const result = await runTool(
      def('forms_responses'),
      { document_id: 'f1', offset: 10, limit: 5 },
      { v1 },
    );
    expect(calls[0].arg).toEqual({ offset: 10, limit: 5 });
    expect(result.structuredContent).toEqual(page);
  });

  it('read_document returns a form definition and its status', async () => {
    const { v1 } = fakeV1({
      'GET documents/f1': { id: 'f1', title: 'Survey', type: 'form' },
      'GET forms/f1/definition': DEFINITION,
      'GET forms/f1': STATUS,
    });
    const out = text(
      await runTool(def('read_document'), { document_id: 'f1' }, { v1 }),
    );
    expect(out).toContain('# Survey');
    expect(out).toContain('"id": "q1"');
    expect(out).toContain('"applied": 2');
    expect(out).toContain('https://app.example.com/r/pub1');
  });

  it('forms_set_definition puts the definition and returns the saved one', async () => {
    const { v1, calls } = fakeV1({ 'PUT forms/f1/definition': DEFINITION });
    const result = await runTool(
      def('forms_set_definition'),
      { document_id: 'f1', definition: DEFINITION },
      { v1 },
    );
    expect(result.isError).toBeUndefined();
    expect(calls).toEqual([
      { method: 'PUT', path: 'forms/f1/definition', arg: DEFINITION },
    ]);
    expect(result.structuredContent).toEqual(DEFINITION);
  });

  it('forms_set_definition relays the server 400 as a tool error', async () => {
    const { v1 } = fakeV1({
      'PUT forms/f1/definition': new V1Error(
        400,
        'Invalid form definition: items[0].type unknown type',
      ),
    });
    const result = await runTool(
      def('forms_set_definition'),
      { document_id: 'f1', definition: { items: [] } },
      { v1 },
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Invalid form definition');
  });

  it('create_document accepts the form type', async () => {
    const { v1, calls } = fakeV1({
      'POST documents': { id: 'f2', title: 'Intake', type: 'form' },
    });
    const result = await runTool(
      def('create_document'),
      { title: 'Intake', type: 'form' },
      { v1 },
    );
    expect(result.isError).toBeUndefined();
    expect(calls[0].arg).toEqual({ title: 'Intake', type: 'form' });
  });
});
