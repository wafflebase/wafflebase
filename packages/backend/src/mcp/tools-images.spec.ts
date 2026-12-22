import { runTool, TOOLS, type ToolDef } from './tools';
import { decodeImageData, IMAGE_TOOLS } from './tools-images';
import { V1Client, V1Error, type FetchLike } from './v1-client';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_UPLOAD_BYTES,
} from '../image/image.constants';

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

/** 3x2 samples written by real encoders (macOS sips, libwebp cwebp). */
const SAMPLES: Record<string, string> = {
  png: 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAA6ADAAQAAAABAAAAAgAAAABqvnfpAAAAFElEQVQIHWNkYPhfzwAFTDAGiAYAIiEBgrsG/REAAAAASUVORK5CYII=',
  jpeg: '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAA6ADAAQAAAABAAAAAgAAAAD/wAARCAACAAMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwACAgICAgIDAgIDBQMDAwUGBQUFBQYIBgYGBgYICggICAgICAoKCgoKCgoKDAwMDAwMDg4ODg4PDw8PDw8PDw8P/9sAQwECAgIEBAQHBAQHEAsJCxAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ/90ABAAB/9oADAMBAAIRAxEAPwDuKKKK/wBAD5c//9k=',
  gif: 'R0lGODdhAwACAJEAAAAAAAAA/////wAAACH5BAkAAAMAIf8LWE1QIERhdGFYTVD/PHg6eG1wbWV0YSB4bWxuczp4PSJhZG9iZTpuczptZXRhLyIgeDp4bXB0az0iWE1QIENvcmUgNi4wLjAiPgogICA8cmRmOlJERiB4bWxuczpyZGY9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMiPgogICAgICA8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0iIgogICAgICAgICAgICB4bWxuczpleGlmPSJodHRwOi8vbnMuYWRvYmUuY29tL2V4aWYvMS4wLyI+CiAgICAgICAgIDxleGlmOkNvbG9yU3BhY2U+MTwvZXhpsmY6Q29sb3JTcGFjZT4KICAgICAgICAgPGV4aWY6UGl4ZWxYRGltZW5zaW9uPjM8L2V4aWY6UGl4ZWxYRGltZW5zaW9uPgogICAgICAgICA8ZXhpZjpQaXhlbFlEaW1lbnNpb24+MjwvZXhpZjpQaXhlbFlEaW1lbnNpb24+CiAgICAgIDwvcmRmOkRlc2NyaXB0aW9uPgogICA8L3JkZjpSREY+CjwveDp4bXBtZXRhPgoALAAAAAADAAIAAAICjF8AOw==',
  webpLossy:
    'UklGRjYAAABXRUJQVlA4ICoAAABwAQCdASoDAAIAAgA0JaACdAFAAAD+2O7/6En//E2f/0mz4RUYTSR2AAA=',
  webpLossless: 'UklGRhwAAABXRUJQVlA4TA8AAAAvAkAAEAcQ0f/+BSKi/wEA',
  webpExtended:
    'UklGRloAAABXRUJQVlA4WAoAAAAQAAAAAgAAAQAAQUxQSAcAAAAAf39/f39/AFZQOCAsAAAAkAEAnQEqAwACAAIANCWgAnS6AAOYAP75k2//kB//kB//kB//ID/iF3sgMAA=',
};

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

  it.each([
    ['png', 'image/png'],
    ['jpeg', 'image/jpeg'],
    ['gif', 'image/gif'],
    ['webpLossy', 'image/webp'],
    ['webpLossless', 'image/webp'],
    ['webpExtended', 'image/webp'],
  ] as const)('reads the pixel size of a real %s', async (name, mime_type) => {
    const { v1, calls } = fakeV1();
    const res = await runTool(
      def('upload_image'),
      { data: SAMPLES[name], mime_type },
      { v1 },
    );
    expect(res.isError).toBeUndefined();
    expect(res.structuredContent).toMatchObject({ width: 3, height: 2 });
    expect(calls).toHaveLength(1);
  });

  it('accepts exactly the types POST images stores', () => {
    const schema = def('upload_image').inputSchema;
    for (const mime_type of ALLOWED_IMAGE_MIME_TYPES) {
      expect(schema.safeParse({ data: PNG, mime_type }).success).toBe(true);
    }
    expect(
      schema.safeParse({ data: PNG, mime_type: 'image/svg+xml' }).success,
    ).toBe(false);
  });

  it('refuses a truncated header whose size cannot be read', async () => {
    const { v1, calls } = fakeV1();
    for (const [name, mime_type, keep] of [
      ['png', 'image/png', 20],
      ['jpeg', 'image/jpeg', 30],
      ['webpLossy', 'image/webp', 24],
    ] as const) {
      const cut = Buffer.from(SAMPLES[name], 'base64').subarray(0, keep);
      const res = await runTool(
        def('upload_image'),
        { data: cut.toString('base64'), mime_type },
        { v1 },
      );
      expect(res.isError).toBe(true);
      expect(text(res)).toContain(`not a readable ${mime_type}`);
    }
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
