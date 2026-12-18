import * as express from 'express';
import * as request from 'supertest';
import {
  shareHostMiddleware,
  shareHostTarget,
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

describe('shareHostTarget', () => {
  it('maps a token and its image onto the /s/ routes', () => {
    expect(shareHostTarget(`/${TOKEN}`)).toEqual({ rewrite: `/s/${TOKEN}` });
    expect(shareHostTarget(`/${TOKEN}/`)).toEqual({ rewrite: `/s/${TOKEN}` });
    expect(shareHostTarget(`/${TOKEN}/image`)).toEqual({
      rewrite: `/s/${TOKEN}/image`,
    });
  });

  it('sends the bare host to the frontend', () => {
    expect(shareHostTarget('/')).toEqual({ redirect: true });
  });

  it('reaches nothing else', () => {
    for (const path of ['/a/b', `/${TOKEN}/resolve`, '/workspaces/1/x']) {
      expect(shareHostTarget(path)).toBeNull();
    }
  });
});

describe('shareHostMiddleware', () => {
  const env = {
    PUBLIC_SHARE_URL: 'https://share.example.com',
    FRONTEND_URL: 'https://app.example.com/',
  };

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

  it('redirects the bare share host to the frontend', async () => {
    const res = await request(app(env))
      .get('/')
      .set('Host', 'share.example.com')
      .expect(302);
    expect(res.headers.location).toBe('https://app.example.com');
  });

  it('answers 404 for every other path on the share host', async () => {
    await request(app(env))
      .get('/health/x')
      .set('Host', 'share.example.com')
      .expect(404);
  });

  it('leaves other hosts alone', async () => {
    const res = await request(app(env))
      .get('/health')
      .set('Host', 'api.example.com')
      .expect(200);
    expect(res.body).toEqual({ route: 'health' });
  });

  it('does nothing when PUBLIC_SHARE_URL is unset', async () => {
    await request(app({}))
      .get(`/${TOKEN}`)
      .set('Host', 'share.example.com')
      .expect(404);
    await request(app({}))
      .get(`/s/${TOKEN}`)
      .set('Host', 'share.example.com')
      .expect(200);
  });
});
