import * as express from 'express';
import * as request from 'supertest';
import {
  shareHostMiddleware,
  shareHostRewrite,
  shareLinkBase,
} from './share-host';

const TOKEN = 'bed3dbe8-bdce-46ef-a76e-65fd67178cde';

describe('shareLinkBase', () => {
  it('is the origin of PUBLIC_SHARE_URL', () => {
    expect(
      shareLinkBase({ PUBLIC_SHARE_URL: ' https://share.example.com/x/ ' }),
    ).toBe('https://share.example.com');
  });

  it('is null when unset, empty or not an http(s) URL', () => {
    for (const value of [undefined, '', 'share.example.com', 'ftp://a.b']) {
      expect(shareLinkBase({ PUBLIC_SHARE_URL: value })).toBeNull();
    }
  });
});

describe('shareHostRewrite', () => {
  it('maps a token and its image onto the /s/ routes', () => {
    expect(shareHostRewrite(`/${TOKEN}`)).toBe(`/s/${TOKEN}`);
    expect(shareHostRewrite(`/${TOKEN}/`)).toBe(`/s/${TOKEN}`);
    expect(shareHostRewrite(`/${TOKEN}/image`)).toBe(`/s/${TOKEN}/image`);
  });

  it('matches the token case-insensitively, as Express routes do', () => {
    expect(shareHostRewrite(`/${TOKEN.toUpperCase()}/IMAGE`)).toBe(
      `/s/${TOKEN.toUpperCase()}/IMAGE`,
    );
  });

  it('leaves every other path alone', () => {
    for (const path of [
      '/',
      '/health',
      '/favicon.ico',
      `/s/${TOKEN}`,
      `/${TOKEN}/resolve`,
      '/workspaces/1/x',
    ]) {
      expect(shareHostRewrite(path)).toBeNull();
    }
  });
});

describe('shareHostMiddleware', () => {
  const env = { PUBLIC_SHARE_URL: 'https://share.example.com' };

  function app(middlewareEnv: Record<string, string | undefined>) {
    const server = express();
    server.use(shareHostMiddleware(middlewareEnv));
    server.get('/s/:token', (req, res) => {
      res.json({ route: 'preview', token: req.params.token, url: req.url });
    });
    server.get('/s/:token/image', (req, res) => {
      res.json({ route: 'image', token: req.params.token });
    });
    server.get('/health', (_req, res) => {
      res.json({ route: 'health' });
    });
    return server;
  }

  it('serves /<token> on the share host as /s/<token>, query kept', async () => {
    const res = await request(app(env))
      .get(`/${TOKEN}?utm=x`)
      .set('Host', 'Share.Example.com')
      .expect(200);
    expect(res.body).toEqual({
      route: 'preview',
      token: TOKEN,
      url: `/s/${TOKEN}?utm=x`,
    });
  });

  it('serves the card image', async () => {
    const res = await request(app(env))
      .get(`/${TOKEN}/image`)
      .set('Host', 'share.example.com')
      .expect(200);
    expect(res.body).toEqual({ route: 'image', token: TOKEN });
  });

  // An alias, not a gate: a share host equal to the API host breaks nothing.
  it('passes every other path on the share host to the router', async () => {
    const res = await request(app(env))
      .get('/health')
      .set('Host', 'share.example.com')
      .expect(200);
    expect(res.body).toEqual({ route: 'health' });
  });

  // A proxy hop may be http (`:80`), and a resolver may keep the root dot.
  it('matches either default port and a trailing dot, but not another port', async () => {
    for (const host of [
      'share.example.com:443',
      'share.example.com:80',
      'share.example.com.',
    ]) {
      await request(app(env)).get(`/${TOKEN}`).set('Host', host).expect(200);
    }
    await request(app(env))
      .get(`/${TOKEN}`)
      .set('Host', 'share.example.com:8443')
      .expect(404);
  });

  // `req.hostname` would read X-Forwarded-Host under `trust proxy`.
  it('ignores X-Forwarded-Host, even behind a trusted proxy', async () => {
    const server = app(env);
    server.set('trust proxy', 1);
    await request(server)
      .get(`/${TOKEN}`)
      .set('Host', 'api.example.com')
      .set('X-Forwarded-Host', 'share.example.com')
      .expect(404);
  });

  it('leaves token paths on other hosts alone', async () => {
    await request(app(env))
      .get(`/${TOKEN}`)
      .set('Host', 'api.example.com')
      .expect(404);
  });

  it('does nothing when PUBLIC_SHARE_URL is unset', async () => {
    await request(app({}))
      .get(`/${TOKEN}`)
      .set('Host', 'share.example.com')
      .expect(404);
  });
});
