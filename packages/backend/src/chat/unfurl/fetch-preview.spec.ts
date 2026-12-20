import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fetchLinkPreview, IMAGE_MAX_BYTES } from './fetch-preview';
import { gif, jpeg, png } from './test-images';

const LOCAL = { allowHttp: true, allowedCidrs: ['127.0.0.1/32'] };

describe('fetchLinkPreview', () => {
  let server: http.Server;
  let port: number;
  let hits: string[];
  let routes: Record<
    string,
    (req: http.IncomingMessage, res: http.ServerResponse) => void
  >;

  beforeEach(async () => {
    hits = [];
    routes = {};
    server = http.createServer((req, res) => {
      hits.push(req.url ?? '');
      const route = routes[req.url ?? ''];
      if (route) route(req, res);
      else {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });

  const base = () => `http://127.0.0.1:${port}`;
  const send =
    (type: string, body: string | Buffer, status = 200) =>
    (_req: http.IncomingMessage, res: http.ServerResponse) => {
      res.statusCode = status;
      res.setHeader('content-type', type);
      res.end(body);
    };
  const html = (head: string) =>
    send(
      'text/html; charset=utf-8',
      `<html><head>${head}</head><body>x</body></html>`,
    );

  it('builds a card from og tags and downloads a relative og:image', async () => {
    routes['/post'] = html(
      '<meta property="og:title" content="A &amp; B">' +
        '<meta property="og:description" content="Desc">' +
        '<meta property="og:site_name" content="Site">' +
        '<meta property="og:image" content="img/cover.png">',
    );
    routes['/img/cover.png'] = send('image/png', png(1200, 630));
    const result = await fetchLinkPreview(`${base()}/post`, LOCAL);
    expect(result).toEqual({
      status: 'ok',
      kind: 'link',
      title: 'A & B',
      description: 'Desc',
      siteName: 'Site',
      image: {
        bytes: png(1200, 630),
        mime: 'image/png',
        width: 1200,
        height: 630,
      },
    });
  });

  it('resolves og:image against the final URL after a redirect', async () => {
    routes['/short'] = (_req, res) => {
      res.statusCode = 301;
      res.setHeader('location', '/articles/1');
      res.end();
    };
    routes['/articles/1'] = html(
      '<title>Article</title><meta property="og:image" content="hero.gif">',
    );
    routes['/articles/hero.gif'] = send('image/gif', gif(10, 20));
    const result = await fetchLinkPreview(`${base()}/short`, LOCAL);
    expect(result).toMatchObject({
      status: 'ok',
      title: 'Article',
      image: { mime: 'image/gif', width: 10, height: 20 },
    });
  });

  it('sniffs the og:image: a non-image body drops the image, not the card', async () => {
    routes['/p'] = html(
      '<title>T</title><meta property="og:image" content="/fake.png">',
    );
    routes['/fake.png'] = send('image/png', '<svg onload="alert(1)"/>');
    const result = await fetchLinkPreview(`${base()}/p`, LOCAL);
    expect(result).toMatchObject({ status: 'ok', title: 'T', image: null });
  });

  it('falls back to og:image:width/height when the image size is unreadable', async () => {
    routes['/p'] = html(
      '<title>T</title><meta property="og:image" content="/i.jpg">' +
        '<meta property="og:image:width" content="800">' +
        '<meta property="og:image:height" content="400">',
    );
    routes['/i.jpg'] = send(
      'image/jpeg',
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    );
    const result = await fetchLinkPreview(`${base()}/p`, LOCAL);
    expect(result).toMatchObject({
      status: 'ok',
      image: { mime: 'image/jpeg', width: 800, height: 400 },
    });
  });

  it('ignores a non-http og:image', async () => {
    routes['/p'] = html(
      '<title>T</title><meta property="og:image" content="data:image/png;base64,AAAA">',
    );
    const result = await fetchLinkPreview(`${base()}/p`, LOCAL);
    expect(result).toMatchObject({ status: 'ok', image: null });
    expect(hits).toEqual(['/p']);
  });

  it('unfurls a direct image link as kind image, sniffed not trusted', async () => {
    routes['/photo'] = send('image/webp', jpeg(640, 480));
    const result = await fetchLinkPreview(`${base()}/photo`, LOCAL);
    expect(result).toEqual({
      status: 'ok',
      kind: 'image',
      title: null,
      description: null,
      siteName: null,
      image: {
        bytes: jpeg(640, 480),
        mime: 'image/jpeg',
        width: 640,
        height: 480,
      },
    });
  });

  it('fails a direct image link whose bytes are not an image', async () => {
    routes['/x.png'] = send('image/png', '<html>');
    expect(await fetchLinkPreview(`${base()}/x.png`, LOCAL)).toEqual({
      status: 'failed',
      reason: 'unsupported image',
    });
  });

  it('fails an image over the 5 MB cap', async () => {
    const big = Buffer.concat([png(1, 1), Buffer.alloc(IMAGE_MAX_BYTES)]);
    routes['/big.png'] = send('image/png', big);
    expect(await fetchLinkPreview(`${base()}/big.png`, LOCAL)).toEqual({
      status: 'failed',
      reason: 'image too large',
    });
  });

  it('reads only the first 512 KB of a page; a head title there is enough', async () => {
    const filler = 'a'.repeat(1024 * 1024);
    routes['/long'] = send(
      'text/html',
      `<html><head><title>Long</title></head><body>${filler}</body></html>`,
    );
    const result = await fetchLinkPreview(`${base()}/long`, LOCAL);
    expect(result).toMatchObject({ status: 'ok', title: 'Long' });
  });

  it('yields none for a page with no title and no image', async () => {
    routes['/empty'] = html('<meta name="description" content="only this">');
    expect(await fetchLinkPreview(`${base()}/empty`, LOCAL)).toEqual({
      status: 'none',
    });
  });

  it('keeps an image-only card', async () => {
    routes['/p'] = html('<meta name="twitter:image" content="/i.png">');
    routes['/i.png'] = send('image/png', png(2, 3));
    expect(await fetchLinkPreview(`${base()}/p`, LOCAL)).toMatchObject({
      status: 'ok',
      title: null,
      image: { width: 2, height: 3 },
    });
  });

  it.each([
    ['a non-2xx status', '/gone', send('text/html', 'x', 410), 'http 410'],
    [
      'an unsupported type',
      '/data',
      send('application/json', '{}'),
      'unsupported content type',
    ],
  ])('fails on %s', async (_name, path, route, reason) => {
    routes[`${path}?k=secret`] = route;
    expect(await fetchLinkPreview(`${base()}${path}?k=secret`, LOCAL)).toEqual({
      status: 'failed',
      reason,
    });
  });

  it('fails a blocked address without contacting it and without the URL in the reason', async () => {
    const result = await fetchLinkPreview(`${base()}/p?token=secret`, {
      allowHttp: true,
      allowedCidrs: [],
    });
    expect(result).toMatchObject({ status: 'failed' });
    const reason = (result as { reason: string }).reason;
    expect(reason).toMatch(/^private_address/);
    expect(reason).not.toContain('secret');
    expect(reason).not.toContain(String(port));
    expect(hits).toHaveLength(0);
  });

  it('fails a redirect to a blocked address', async () => {
    routes['/r'] = (_req, res) => {
      res.statusCode = 302;
      res.setHeader('location', 'http://10.0.0.1/admin');
      res.end();
    };
    const result = await fetchLinkPreview(`${base()}/r`, LOCAL);
    expect(result).toMatchObject({ status: 'failed' });
    expect((result as { reason: string }).reason).toMatch(/^private_address/);
  });

  it('times out a page that never answers', async () => {
    routes['/hang'] = () => {
      /* never answer */
    };
    const result = await fetchLinkPreview(`${base()}/hang`, {
      ...LOCAL,
      timeoutMs: 200,
    });
    expect(result).toEqual({
      status: 'failed',
      reason: 'timeout: The request timed out',
    });
  });

  it('drops an og:image that outlives the remaining deadline', async () => {
    routes['/p'] = html(
      '<title>T</title><meta property="og:image" content="/slow.png">',
    );
    routes['/slow.png'] = () => {
      /* never answer */
    };
    const result = await fetchLinkPreview(`${base()}/p`, {
      ...LOCAL,
      timeoutMs: 600,
    });
    expect(result).toMatchObject({ status: 'ok', title: 'T', image: null });
  });
});
