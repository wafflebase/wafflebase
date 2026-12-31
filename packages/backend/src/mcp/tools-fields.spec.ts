import { annotationsFor, runTool, TOOLS, type ToolDef } from './tools';
import { V1Client, V1Error } from './v1-client';

function def(name: string): ToolDef {
  const found = TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

function fakeV1(answer: unknown) {
  const calls: Array<{ method: string; path: string; arg?: unknown }> = [];
  const respond = (method: string) => (path: string, arg?: unknown) => {
    calls.push({ method, path, arg });
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(answer);
  };
  const v1 = {
    get: respond('GET'),
    post: respond('POST'),
  } as unknown as V1Client;
  return { v1, calls };
}

/** Runs the tool the way the MCP SDK does: arguments parsed first. */
function call(name: string, args: Record<string, unknown>, v1: V1Client) {
  return runTool(def(name), def(name).inputSchema.parse(args), { v1 });
}

const FILLED = {
  filled: ['name'],
  shrunk: [],
  missingRequired: ['phone'],
  personOnly: ['signature'],
  pages: 1,
};

describe('form field tools', () => {
  it('reads with one tool and overwrites with the other', () => {
    expect(annotationsFor(def('docs_list_fields')).readOnlyHint).toBe(true);
    expect(annotationsFor(def('docs_fill_fields'))).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    });
  });

  it('lists the fields as the route answers them', async () => {
    const answer = { source: { name: 'Request' }, fields: [], problems: [] };
    const { v1, calls } = fakeV1(answer);
    const result = await call('docs_list_fields', { document_id: 'd/1' }, v1);
    expect(calls).toEqual([
      { method: 'GET', path: 'documents/d%2F1/fields', arg: undefined },
    ]);
    expect(result.structuredContent).toEqual(answer);
  });

  it('sends every value shape, and only the options given', async () => {
    const { v1, calls } = fakeV1(FILLED);
    const values = {
      name: 'Kim',
      how: ['a', 'b'],
      items: [{ name: 'desk', qty: '2' }],
    };
    const result = await call(
      'docs_fill_fields',
      { document_id: 'd1', values },
      v1,
    );
    expect(calls).toEqual([
      { method: 'POST', path: 'documents/d1/fields/fill', arg: { values } },
    ]);
    expect(result.structuredContent).toEqual(FILLED);
  });

  it('maps clear, overwrite and allow_overflow to the route', async () => {
    const { v1, calls } = fakeV1(FILLED);
    await call(
      'docs_fill_fields',
      {
        document_id: 'd1',
        clear: ['name'],
        overwrite: true,
        allow_overflow: true,
      },
      v1,
    );
    expect(calls[0].arg).toEqual({
      values: {},
      clear: ['name'],
      overwrite: true,
      allowOverflow: true,
    });
  });

  it('refuses a number, which would lose leading zeros', () => {
    expect(
      def('docs_fill_fields').inputSchema.safeParse({
        document_id: 'd1',
        values: { phone: 1012345678 },
      }).success,
    ).toBe(false);
  });

  it.each(['docs_list_fields', 'docs_fill_fields'])(
    '%s points to the editing tools when the document is not a form',
    async (name) => {
      const { v1 } = fakeV1(
        new V1Error(404, 'This document has no field list', 'NO_FIELD_LIST'),
      );
      const result = await call(name, { document_id: 'd1' }, v1);
      expect(result.isError).toBe(true);
      const [{ text }] = result.content as Array<{ text: string }>;
      expect(text).toContain('docs_replace_text');
      expect(text).not.toContain('Check the id');
    },
  );

  it('passes on what a refused fill says', async () => {
    const { v1 } = fakeV1(
      new V1Error(422, 'Nothing was written. name (OVERFLOW): 1 line over'),
    );
    const result = await call('docs_fill_fields', { document_id: 'd1' }, v1);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('name (OVERFLOW)');
  });

  it("reads a route's error code off the response body", async () => {
    const client = new V1Client({
      baseUrl: 'http://localhost',
      workspaceId: 'ws',
      token: 't',
      fetch: () =>
        Promise.resolve({
          ok: false,
          status: 404,
          text: () =>
            Promise.resolve(
              '{"statusCode":404,"code":"NO_FIELD_LIST","message":"none"}',
            ),
        }),
    });
    await expect(client.get('documents/d1/fields')).rejects.toMatchObject({
      status: 404,
      code: 'NO_FIELD_LIST',
      message: 'none',
    });
  });
});
