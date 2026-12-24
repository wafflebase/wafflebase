import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Readable, Writable } from 'stream';
import { DocumentFileController } from './document-file.controller';

const ID = '0b9f3f0e-1111-4222-8333-444455556666';

/** A response that keeps what is written to it. */
function response() {
  const chunks: Buffer[] = [];
  const headers: Record<string, string> = {};
  const res = new Writable({
    write: (chunk: Buffer, _, done) => {
      chunks.push(chunk);
      done();
    },
  });
  const state = { code: 0 };
  Object.assign(res, {
    status: (code: number) => {
      state.code = code;
    },
    setHeader: (k: string, v: string) => {
      headers[k] = v;
    },
  });
  return { res, headers, state, text: () => Buffer.concat(chunks).toString() };
}

function setup(options: { owned?: boolean; member?: boolean } = {}) {
  const openObject = jest.fn((_id: string, range?: string) =>
    Promise.resolve({
      body: Readable.from([Buffer.from('film')]),
      contentLength: 4,
      contentRange: range && 'bytes 0-3/9',
    }),
  );
  const controller = new DocumentFileController(
    {
      document: jest.fn().mockResolvedValue({ id: 'd1', workspaceId: 'w1' }),
      ownsFile: jest.fn().mockResolvedValue(options.owned ?? false),
    } as never,
    {
      assertMember: jest.fn(() =>
        options.member === false
          ? Promise.reject(new Error('no'))
          : Promise.resolve({}),
      ),
    } as never,
    {
      findByToken: jest.fn((token: string) =>
        Promise.resolve({ documentId: token }),
      ),
    } as never,
    { openObject } as never,
  );
  const out = response();
  const get = (
    fileId: string,
    { token, range, user = '1' }: Record<string, string | undefined> = {},
  ) =>
    controller.getDocumentMedia(
      'd1',
      fileId,
      token,
      range,
      { user: user ? { id: user } : undefined },
      out.res as never,
    );
  return { get, openObject, ...out };
}

describe('GET /documents/:id/media/:fileId', () => {
  it('streams with a pinned type', async () => {
    const t = setup();
    await t.get(`${ID}.mp4`);
    expect(t.text()).toBe('film');
    expect(t.state.code).toBe(200);
    expect(t.headers).toMatchObject({
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': '4',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it('answers a range', async () => {
    const t = setup();
    await t.get(`${ID}.mp3`, { range: 'bytes=0-3' });
    expect(t.openObject).toHaveBeenCalledWith(`${ID}.mp3`, 'bytes=0-3');
    expect(t.state.code).toBe(206);
    expect(t.headers['Content-Range']).toBe('bytes 0-3/9');
  });

  it.each([`${ID}.html`, `${ID}.pdf`, ID, `../${ID}.mp4`, 'x.mp4'])(
    'refuses %s, which is no video or sound',
    async (fileId) => {
      const t = setup();
      await expect(t.get(fileId)).rejects.toBeInstanceOf(NotFoundException);
      expect(t.openObject).not.toHaveBeenCalled();
    },
  );

  it('refuses a file that is a document of its own', async () => {
    const t = setup({ owned: true });
    await expect(t.get(`${ID}.mp4`)).rejects.toBeInstanceOf(NotFoundException);
    expect(t.openObject).not.toHaveBeenCalled();
  });

  it('is only for who may read the deck', async () => {
    const outsider = setup({ member: false });
    await expect(outsider.get(`${ID}.mp4`)).rejects.toThrow('Not allowed');
    await expect(outsider.get(`${ID}.mp4`, { token: 'other' })).rejects.toThrow(
      'Not allowed',
    );
    await expect(
      outsider.get(`${ID}.mp4`, { user: '' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(outsider.openObject).not.toHaveBeenCalled();
    await outsider.get(`${ID}.mp4`, { user: '', token: 'd1' });
    expect(outsider.openObject).toHaveBeenCalled();
  });
});
