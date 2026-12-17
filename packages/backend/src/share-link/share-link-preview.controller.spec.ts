import {
  GoneException,
  INestApplication,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { ShareLinkPreviewController } from './share-link-preview.controller';
import { ShareLinkService } from './share-link.service';
import { FileService } from '../file/file.service';

const CRAWLER = 'facebookexternalhit/1.1';
const BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TOKEN = 'bed3dbe8-bdce-46ef-a76e-65fd67178cde';
const THUMB_AT = new Date('2026-12-01T00:00:00Z');
const LG_BLOB = '0f8fad5b-d9cb-469f-a165-70867728950e.webp';
const SM_BLOB = '7c9e6679-7425-40de-944b-e07fc1f90ae7.webp';

function liveLink(document: Record<string, unknown> = {}) {
  return {
    token: TOKEN,
    documentId: 'doc-1',
    role: 'viewer',
    document: {
      id: 'doc-1',
      title: 'Q3 <budget> & "plan"',
      type: 'sheet',
      thumbnailSmId: SM_BLOB,
      thumbnailLgId: LG_BLOB,
      thumbnailAt: THUMB_AT,
      ...document,
    },
  };
}

describe('ShareLinkPreviewController', () => {
  let app: INestApplication;
  const shareLinkService = { findByToken: jest.fn() };
  const fileService = { getObject: jest.fn() };
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ShareLinkPreviewController],
      providers: [
        { provide: ShareLinkService, useValue: shareLinkService },
        { provide: FileService, useValue: fileService },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    process.env = savedEnv;
  });

  beforeEach(() => {
    jest.resetAllMocks();
    process.env.FRONTEND_URL = 'https://app.example.com';
    process.env.PUBLIC_API_URL = 'https://api.example.com';
  });

  const get = (path: string, ua: string) =>
    request(app.getHttpServer()).get(path).set('User-Agent', ua);

  describe('GET /s/:token', () => {
    it('redirects a browser to the SPA without looking the token up', async () => {
      const res = await get(`/s/${TOKEN}`, BROWSER).expect(302);
      expect(res.headers.location).toBe(
        `https://app.example.com/shared/${TOKEN}`,
      );
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers.vary).toMatch(/User-Agent/i);
      expect(shareLinkService.findByToken).not.toHaveBeenCalled();
    });

    it('keeps a sub-path FRONTEND_URL', async () => {
      process.env.FRONTEND_URL = 'https://example.com/app/';
      const res = await get(`/s/${TOKEN}`, BROWSER).expect(302);
      expect(res.headers.location).toBe(
        `https://example.com/app/shared/${TOKEN}`,
      );
    });

    it('gives a crawler the document card for a live link', async () => {
      shareLinkService.findByToken.mockResolvedValue(liveLink());
      const res = await get(`/s/${TOKEN}`, CRAWLER).expect(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-security-policy']).toMatch(
        /script-src 'sha256-/,
      );
      const html = res.text;
      expect(html).toContain(
        '<meta property="og:title" content="Q3 &lt;budget&gt; &amp; &quot;plan&quot;">',
      );
      expect(html).toContain('Spreadsheet shared on Wafflebase');
      expect(html).toContain(
        `<meta property="og:url" content="https://api.example.com/s/${TOKEN}">`,
      );
      expect(html).toContain(
        `<meta property="og:image" content="https://api.example.com/s/${TOKEN}/image?v=${THUMB_AT.getTime()}">`,
      );
      expect(html).toContain(`href="https://app.example.com/shared/${TOKEN}"`);
    });

    it('uses the fallback image when the document has no thumbnail', async () => {
      shareLinkService.findByToken.mockResolvedValue(
        liveLink({ thumbnailLgId: null, thumbnailAt: null }),
      );
      const res = await get(`/s/${TOKEN}`, CRAWLER).expect(200);
      expect(res.text).toContain(
        '<meta property="og:image" content="https://app.example.com/og-image.png">',
      );
      expect(res.text).toContain('Q3 &lt;budget&gt;');
    });

    it.each([
      ['unknown or revoked', new NotFoundException('Share link not found')],
      ['expired', new GoneException('Share link has expired')],
    ])(
      'gives a crawler the generic card for a %s link',
      async (_label, err) => {
        shareLinkService.findByToken.mockRejectedValue(err);
        const res = await get(`/s/${TOKEN}`, CRAWLER).expect(200);
        const html = res.text;
        expect(html).toContain(
          '<meta property="og:title" content="Wafflebase">',
        );
        expect(html).toContain(
          '<meta property="og:image" content="https://app.example.com/og-image.png">',
        );
        expect(html).not.toContain('budget');
        expect(html).not.toContain('/image?v=');
      },
    );

    it('propagates an outage instead of caching it as the generic card', async () => {
      shareLinkService.findByToken.mockRejectedValue(new Error('db down'));
      await get(`/s/${TOKEN}`, CRAWLER).expect(500);
    });

    it('escapes and encodes a hostile token', async () => {
      shareLinkService.findByToken.mockRejectedValue(new NotFoundException());
      const evil = encodeURIComponent('"><script>x</script>');
      const res = await get(`/s/${evil}`, CRAWLER).expect(200);
      expect(res.text).not.toContain('<script>x');
      expect(res.text).toContain(`https://api.example.com/s/${evil}"`);
    });

    it("uses the request's origin when no API URL is configured", async () => {
      delete process.env.PUBLIC_API_URL;
      delete process.env.WAFFLEBASE_API_ORIGIN;
      delete process.env.GITHUB_CALLBACK_URL;
      shareLinkService.findByToken.mockRejectedValue(new NotFoundException());
      const res = await get(`/s/${TOKEN}`, CRAWLER)
        .set('Host', 'api.selfhosted.test')
        .expect(200);
      expect(res.text).toContain(
        `content="http://api.selfhosted.test/s/${TOKEN}"`,
      );
    });

    it("takes the scheme from a TLS proxy's X-Forwarded-Proto", async () => {
      delete process.env.PUBLIC_API_URL;
      delete process.env.WAFFLEBASE_API_ORIGIN;
      delete process.env.GITHUB_CALLBACK_URL;
      shareLinkService.findByToken.mockRejectedValue(new NotFoundException());
      const res = await get(`/s/${TOKEN}`, CRAWLER)
        .set('Host', 'api.selfhosted.test')
        .set('X-Forwarded-Proto', 'https, http')
        .expect(200);
      expect(res.text).toContain(
        `content="https://api.selfhosted.test/s/${TOKEN}"`,
      );
    });
  });

  describe('GET /s/:token/image', () => {
    it('streams the lg thumbnail for a live link', async () => {
      shareLinkService.findByToken.mockResolvedValue(liveLink());
      fileService.getObject.mockResolvedValue({
        body: new Uint8Array([1, 2, 3]),
        contentType: 'application/octet-stream',
      });
      const res = await get(`/s/${TOKEN}/image?v=1`, CRAWLER).expect(200);
      expect(fileService.getObject).toHaveBeenCalledWith(LG_BLOB);
      expect(res.headers['content-type']).toBe('image/webp');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['cache-control']).toBe('private, max-age=300');
    });

    it.each([
      ['revoked', () => Promise.reject(new NotFoundException())],
      ['expired', () => Promise.reject(new GoneException())],
      [
        'without a thumbnail',
        () => Promise.resolve(liveLink({ thumbnailLgId: null })),
      ],
    ])('redirects to the fallback image when %s', async (_label, lookup) => {
      shareLinkService.findByToken.mockImplementation(lookup);
      const res = await get(`/s/${TOKEN}/image`, CRAWLER).expect(302);
      expect(res.headers.location).toBe('https://app.example.com/og-image.png');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(fileService.getObject).not.toHaveBeenCalled();
    });

    it('redirects to the fallback when the blob vanished', async () => {
      shareLinkService.findByToken.mockResolvedValue(liveLink());
      fileService.getObject.mockRejectedValue(new NotFoundException());
      const res = await get(`/s/${TOKEN}/image`, CRAWLER).expect(302);
      expect(res.headers.location).toBe('https://app.example.com/og-image.png');
    });

    it('propagates a storage outage', async () => {
      shareLinkService.findByToken.mockResolvedValue(liveLink());
      fileService.getObject.mockRejectedValue(
        new InternalServerErrorException(),
      );
      await get(`/s/${TOKEN}/image`, CRAWLER).expect(500);
    });
  });
});
