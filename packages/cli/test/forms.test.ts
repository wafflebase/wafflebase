import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerFormsCommand } from '../src/commands/forms.js';
import { createProgram } from '../src/commands/root.js';

const BASE = 'https://api.example.com/api/v1/workspaces/ws-1';
const PUBLIC = 'https://api.example.com/api/v1/public/forms';

const STATUS = {
  documentId: 'form-1',
  publication: {
    publicId: 'pub-9',
    version: 2,
    publishedAt: '2026-12-18T00:00:00.000Z',
    accepting: true,
    audience: 'link',
  },
  link: { sheetId: 'sheet-1', tabId: 'tab-1', sheetTitle: 'Survey (Responses)' },
  respondUrl: 'https://app.example.com/r/pub-9',
  counts: { pending: 1, applied: 4 },
};

const DEFINITION = {
  title: 'Survey',
  description: '',
  items: [
    { id: 'q1', kind: 'question', type: 'short', title: 'Name', required: true },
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

const PAGE = {
  columns: [
    { key: 'ts', title: 'Timestamp' },
    { key: 'q1', title: 'Name' },
    { key: 'q2', title: 'Name' },
  ],
  rows: [['2026-12-18 09:00', 'Ada', 'Lovelace']],
  total: 1,
};

/**
 * `forms` reaches the workspace routes under `/api/v1/workspaces/:id/forms`
 * and the public submit route under `/api/v1/public/forms`. These pin the
 * method, URL and body each subcommand sends and how results render.
 */
describe('forms command', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let stdout: ReturnType<typeof vi.spyOn>;
  let stderr: ReturnType<typeof vi.spyOn>;
  let reply: { status: number; body: unknown };
  /** Per-call replies, consumed first; `reply` answers the rest. */
  let queue: Array<{ status: number; body: unknown }>;
  let dir: string;
  const originalExitCode = process.exitCode;
  const originalEnv = {
    session: process.env.WAFFLEBASE_SESSION,
    config: process.env.WAFFLEBASE_CONFIG,
  };

  beforeEach(() => {
    stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
    stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.WAFFLEBASE_SESSION = '/nonexistent/wafflebase-session.json';
    process.env.WAFFLEBASE_CONFIG = '/nonexistent/wafflebase-config.yaml';
    reply = { status: 200, body: STATUS };
    queue = [];
    fetchMock = vi.fn(async () => {
      const r = queue.shift() ?? reply;
      return {
        ok: r.status < 400,
        status: r.status,
        json: async () => r.body,
      };
    });
    vi.stubGlobal('fetch', fetchMock);
    process.exitCode = 0;
    dir = mkdtempSync(join(tmpdir(), 'wfb-forms-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    stdout.mockRestore();
    stderr.mockRestore();
    vi.unstubAllGlobals();
    process.exitCode = originalExitCode;
    for (const [key, value] of [
      ['WAFFLEBASE_SESSION', originalEnv.session],
      ['WAFFLEBASE_CONFIG', originalEnv.config],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  function run(argv: string[]): Promise<unknown> {
    const program = createProgram();
    registerFormsCommand(program);
    return program.parseAsync(
      [
        '--api-key',
        'wfb_test',
        '--server',
        'https://api.example.com',
        '--workspace',
        'ws-1',
        ...argv,
      ],
      { from: 'user' },
    );
  }

  function requests() {
    return fetchMock.mock.calls.map(([url, init]) => ({
      url: url as string,
      method: (init as { method: string }).method,
      body: (init as { body?: string }).body
        ? (JSON.parse((init as { body: string }).body) as unknown)
        : undefined,
    }));
  }

  function lastStdout(): unknown {
    return JSON.parse(String(stdout.mock.calls.at(-1)?.[0]));
  }

  function lastError(): { code: string; message: string } {
    return JSON.parse(String(stderr.mock.calls.at(-1)?.[0])).error;
  }

  it('create makes a form document', async () => {
    reply = { status: 201, body: { id: 'form-1', title: 'Survey', type: 'form' } };
    await run(['forms', 'create', '--title', 'Survey']);

    expect(requests()).toEqual([
      {
        url: `${BASE}/documents`,
        method: 'POST',
        body: { title: 'Survey', type: 'form' },
      },
    ]);
    expect(lastStdout()).toEqual({ id: 'form-1', title: 'Survey', type: 'form' });
  });

  function writeJson(name: string, value: unknown): string {
    const file = join(dir, name);
    writeFileSync(file, JSON.stringify(value));
    return file;
  }

  it('create --from-json creates the form, then stores the definition', async () => {
    const { title: _title, ...untitled } = DEFINITION;
    const file = writeJson('form.json', untitled);
    queue = [
      { status: 201, body: { id: 'form-1', title: 'Survey', type: 'form' } },
      { status: 200, body: DEFINITION },
    ];
    await run(['forms', 'create', '--title', 'Survey', '--from-json', file]);

    expect(requests()).toEqual([
      {
        url: `${BASE}/documents`,
        method: 'POST',
        body: { title: 'Survey', type: 'form' },
      },
      {
        url: `${BASE}/forms/form-1/definition`,
        method: 'PUT',
        // A file without a title takes --title.
        body: { ...untitled, title: 'Survey' },
      },
    ]);
    expect(lastStdout()).toEqual({
      id: 'form-1',
      title: 'Survey',
      type: 'form',
      definition: DEFINITION,
    });
  });

  it('create --from-json keeps the file title over --title', async () => {
    const file = writeJson('form.json', { ...DEFINITION, title: 'Own title' });
    queue = [{ status: 201, body: { id: 'form-1', title: 'Doc', type: 'form' } }];
    reply = { status: 200, body: DEFINITION };
    await run(['forms', 'create', '--title', 'Doc', '--from-json', file]);

    expect((requests()[1].body as { title: string }).title).toBe('Own title');
  });

  it('create --from-json reads the file before creating anything', async () => {
    await run([
      'forms',
      'create',
      '--title',
      'Survey',
      '--from-json',
      join(dir, 'missing.json'),
    ]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(lastError().code).toBe('INVALID_ARGUMENT');
    expect(process.exitCode).toBe(1);
  });

  it('create --from-json names the created form when the definition is refused', async () => {
    const file = writeJson('form.json', { items: 'nope' });
    queue = [
      { status: 201, body: { id: 'form-1', title: 'Survey', type: 'form' } },
      {
        status: 400,
        body: { message: 'Invalid form definition: items must be an array' },
      },
    ];
    await run(['forms', 'create', '--title', 'Survey', '--from-json', file]);

    const messages = stderr.mock.calls.map((c) => String(c[0]));
    expect(messages.some((m) => m.includes('created form form-1'))).toBe(true);
    expect(lastError().message).toContain('Invalid form definition');
    expect(process.exitCode).toBe(1);
  });

  it('get reads the definition', async () => {
    reply = { status: 200, body: DEFINITION };
    await run(['forms', 'get', 'form-1']);

    expect(requests()).toEqual([
      { url: `${BASE}/forms/form-1/definition`, method: 'GET', body: undefined },
    ]);
    expect(lastStdout()).toEqual(DEFINITION);
  });

  it('set puts the file as the definition', async () => {
    const file = writeJson('form.json', DEFINITION);
    reply = { status: 200, body: DEFINITION };
    await run(['forms', 'set', 'form-1', '--from-json', file]);

    expect(requests()).toEqual([
      { url: `${BASE}/forms/form-1/definition`, method: 'PUT', body: DEFINITION },
    ]);
    expect(lastStdout()).toEqual(DEFINITION);
  });

  it('set refuses a file that is not a JSON object', async () => {
    const file = writeJson('form.json', [1, 2]);
    await run(['forms', 'set', 'form-1', '--from-json', file]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(lastError().code).toBe('INVALID_ARGUMENT');
  });

  it('previews set under --dry-run without a request', async () => {
    const file = writeJson('form.json', DEFINITION);
    await run(['--dry-run', 'forms', 'set', 'form-1', '--from-json', file]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(lastStdout()).toEqual({
      dry_run: true,
      method: 'PUT',
      url: `${BASE}/forms/form-1/definition`,
      body: DEFINITION,
    });
  });

  it('status prints the server status, respondUrl included', async () => {
    await run(['forms', 'status', 'form-1']);

    expect(requests()).toEqual([
      { url: `${BASE}/forms/form-1`, method: 'GET', body: undefined },
    ]);
    expect(lastStdout()).toEqual(STATUS);
  });

  it('publish posts to /publish', async () => {
    await run(['forms', 'publish', 'form-1']);

    expect(requests()).toEqual([
      { url: `${BASE}/forms/form-1/publish`, method: 'POST', body: undefined },
    ]);
    expect(lastStdout()).toEqual(STATUS);
  });

  it('link sends {} for a new sheet and { sheetId } for an existing one', async () => {
    await run(['forms', 'link', 'form-1']);
    await run(['forms', 'link', 'form-1', '--sheet', 'sheet-7']);

    expect(requests()).toEqual([
      { url: `${BASE}/forms/form-1/link`, method: 'POST', body: {} },
      {
        url: `${BASE}/forms/form-1/link`,
        method: 'POST',
        body: { sheetId: 'sheet-7' },
      },
    ]);
  });

  it('responses passes paging and prints the page as JSON', async () => {
    reply = { status: 200, body: PAGE };
    await run(['forms', 'responses', 'form-1', '--limit', '50', '--offset', '10']);

    expect(requests()).toEqual([
      {
        url: `${BASE}/forms/form-1/responses?offset=10&limit=50`,
        method: 'GET',
        body: undefined,
      },
    ]);
    expect(lastStdout()).toEqual(PAGE);
  });

  it('responses renders a table keyed by column title, deduplicating titles', async () => {
    reply = { status: 200, body: PAGE };
    await run(['--format', 'table', 'forms', 'responses', 'form-1']);

    const table = String(stdout.mock.calls.at(-1)?.[0]);
    expect(table).toContain('Timestamp');
    expect(table).toContain('Name (2)');
    expect(table).toContain('Lovelace');
  });

  it('responses refuses a non-numeric --limit locally', async () => {
    await run(['forms', 'responses', 'form-1', '--limit', 'ten']);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(lastError().code).toBe('INVALID_ARGUMENT');
  });

  it('submit posts inline answers to the public route', async () => {
    reply = { status: 202, body: { accepted: true, seq: 5 } };
    await run([
      'forms',
      'submit',
      'pub-9',
      '--answers',
      '{"q1":"Ada","q2":["a","b"]}',
    ]);

    expect(requests()).toEqual([
      {
        url: `${PUBLIC}/pub-9/responses`,
        method: 'POST',
        body: { answers: { q1: 'Ada', q2: ['a', 'b'] } },
      },
    ]);
    const init = fetchMock.mock.calls[0][1] as { headers: Record<string, string> };
    expect(init.headers.Authorization).toBe('Bearer wfb_test');
    expect(lastStdout()).toEqual({ accepted: true, seq: 5 });
  });

  it('submit reads answers from a file', async () => {
    const file = writeJson('answers.json', { answers: { q1: 'From file' } });
    reply = { status: 202, body: { accepted: true, seq: 6 } };
    await run(['forms', 'submit', 'pub-9', '--answers', file]);

    expect(requests()[0].body).toEqual({ answers: { q1: 'From file' } });
  });

  it('submit refuses an answer that is not a string or string array', async () => {
    await run(['forms', 'submit', 'pub-9', '--answers', '{"q1":3}']);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(lastError().code).toBe('INVALID_ARGUMENT');
  });

  it('submit reports 422 validation errors per question', async () => {
    reply = { status: 422, body: { errors: { q1: 'required', q2: 'email' } } };
    await run(['forms', 'submit', 'pub-9', '--answers', '{}']);

    const err = lastError();
    expect(err.code).toBe('INVALID_ANSWERS');
    expect(err.message).toContain('q1: required');
    expect(err.message).toContain('q2: email');
    expect(process.exitCode).toBe(1);
  });

  it('submit forwards a 409 as a user error', async () => {
    reply = { status: 409, body: { message: 'This form is closed' } };
    await run(['forms', 'submit', 'pub-9', '--answers', '{"q1":"x"}']);

    expect(lastError().message).toContain('This form is closed');
    expect(process.exitCode).toBe(1);
  });

  it('previews submit under --dry-run without a request', async () => {
    await run(['--dry-run', 'forms', 'submit', 'pub-9', '--answers', '{"q1":"x"}']);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(lastStdout()).toEqual({
      dry_run: true,
      method: 'POST',
      url: `${PUBLIC}/pub-9/responses`,
      body: { answers: { q1: 'x' } },
    });
  });

  it('previews link under --dry-run without a request', async () => {
    await run(['--dry-run', 'forms', 'link', 'form-1', '--sheet', 's-1']);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(lastStdout()).toEqual({
      dry_run: true,
      method: 'POST',
      url: `${BASE}/forms/form-1/link`,
      body: { sheetId: 's-1' },
    });
  });
});
