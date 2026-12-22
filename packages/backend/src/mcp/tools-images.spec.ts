import { runTool, TOOLS, type ToolDef } from './tools';
import { decodeImageData, IMAGE_TOOLS } from './tools-images';
import { V1Client, V1Error, type FetchLike } from './v1-client';
import { MAX_IMAGE_UPLOAD_BYTES } from '../image/image.constants';

function def(name: string): ToolDef {
  const found = TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

/** A 1x1 PNG. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
/** A GIF header claiming 600x300. */
const GIF = Buffer.from([
  ...Buffer.from('GIF89a'),
  0x58,
  0x02,
  0x2c,
  0x01,
  0,
  0,
  0,
]).toString('base64');

const URL = '/api/v1/workspaces/ws-1/images/0b0c.png';

function fakeV1(answer: unknown = { id: '0b0c.png', url: URL }) {
  const calls: Array<{ method: string; path: string; form?: FormData }> = [];
  const v1 = {
    workspaceId: 'ws-1',
    request: (method: string, path: string, opts?: { form?: FormData }) => {
      calls.push({ method, path, form: opts?.form });
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
  } as unknown as V1Client;
  return { v1, calls };
}

function text(result: {
  content: Array<{ type: string; text?: string }>;
}): string {
  return result.content.map((c) => c.text ?? '').join('\n');
}

describe('upload_image', () => {
  it('is registered as a write tool', () => {
    for (const t of IMAGE_TOOLS) expect(def(t.name)).toBe(t);
    expect(def('upload_image').class).toBe('write');
  });

  it('posts the bytes as a multipart file and answers id, url and size', async () => {
    const { v1, calls } = fakeV1();
    const res = await runTool(
      def('upload_image'),
      { data: GIF, mime_type: 'image/gif', filename: 'chart.gif' },
      { v1 },
    );
    expect(res.isError).toBeUndefined();
    expect(res.structuredContent).toEqual({
      imageId: '0b0c.png',
      url: URL,
      width: 600,
      height: 300,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', path: 'images' });
    const file = calls[0].form!.get('file') as File;
    expect(file.name).toBe('chart.gif');
    expect(file.type).toBe('image/gif');
    expect(Buffer.from(await file.arrayBuffer())).toEqual(
      Buffer.from(GIF, 'base64'),
    );
  });

  it('accepts a data: URL and names the file by type', async () => {
    const { v1, calls } = fakeV1();
    const res = await runTool(
      def('upload_image'),
      { data: `data:image/png;base64,${PNG}`, mime_type: 'image/png' },
      { v1 },
    );
    expect(res.structuredContent).toMatchObject({ width: 1, height: 1 });
    expect((calls[0].form!.get('file') as File).name).toBe('image.png');
  });

  it('refuses bytes whose magic does not match mime_type, without uploading', async () => {
    const { v1, calls } = fakeV1();
    const res = await runTool(
      def('upload_image'),
      { data: PNG, mime_type: 'image/jpeg' },
      { v1 },
    );
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('image/png, not image/jpeg');
    const junk = await runTool(
      def('upload_image'),
      {
        data: Buffer.from('<svg/>').toString('base64'),
        mime_type: 'image/png',
      },
      { v1 },
    );
    expect(junk.isError).toBe(true);
    expect(text(junk)).toContain('not a readable image/png');
    expect(calls).toEqual([]);
  });

  it('refuses invalid base64 and images over the cap', async () => {
    const { v1, calls } = fakeV1();
    const bad = await runTool(
      def('upload_image'),
      { data: 'not base64!', mime_type: 'image/png' },
      { v1 },
    );
    expect(text(bad)).toContain('not valid base64');
    const big = Buffer.alloc(MAX_IMAGE_UPLOAD_BYTES + 1);
    Buffer.from(PNG, 'base64').copy(big);
    const tooBig = await runTool(
      def('upload_image'),
      { data: big.toString('base64'), mime_type: 'image/png' },
      { v1 },
    );
    expect(tooBig.isError).toBe(true);
    expect(text(tooBig)).toContain('the limit is 10 MB');
    expect(calls).toEqual([]);
  });

  it('surfaces an API refusal as a tool error', async () => {
    const { v1 } = fakeV1(new V1Error(400, 'Unsupported file type: x'));
    const res = await runTool(
      def('upload_image'),
      { data: PNG, mime_type: 'image/png' },
      { v1 },
    );
    expect(text(res)).toContain('Wafflebase API error 400');
  });

  it('decodes base64url and ignores whitespace', () => {
    expect(decodeImageData('aGk_\n')).toEqual(Buffer.from('hi?'));
    expect(() => decodeImageData('data:image/png,abc')).toThrow('base64');
  });
});

describe('V1Client multipart', () => {
  it('sends a form as the body and leaves Content-Type to fetch', async () => {
    const fetch = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValue({
        ok: true,
        status: 201,
        text: () => Promise.resolve('{"id":"x","url":"/u"}'),
      });
    const client = new V1Client({
      baseUrl: 'http://127.0.0.1:3000/',
      workspaceId: 'ws 1',
      token: 'wfo_t',
      fetch,
    });
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array([1])]), 'a.png');
    await expect(client.request('POST', 'images', { form })).resolves.toEqual({
      id: 'x',
      url: '/u',
    });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:3000/api/v1/workspaces/ws%201/images');
    expect(init.body).toBe(form);
    expect(init.headers['Content-Type']).toBeUndefined();
    expect(init.headers.Authorization).toBe('Bearer wfo_t');

    await client.post('x', { a: 1 });
    expect(fetch.mock.calls[1][1].body).toBe('{"a":1}');
    expect(fetch.mock.calls[1][1].headers['Content-Type']).toBe(
      'application/json',
    );
  });
});
