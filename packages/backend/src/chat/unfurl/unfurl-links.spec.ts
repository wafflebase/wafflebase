import { createHash } from 'crypto';
import { loadUnfurlConfig } from './unfurl-config';
import { normalizeUnfurlUrl, pickUnfurlLinks } from './unfurl-links';

const ORIGIN = 'https://wafflebase.test';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('normalizeUnfurlUrl', () => {
  it('lowercases scheme and host, drops the fragment and a default port', () => {
    expect(normalizeUnfurlUrl('HTTPS://Example.COM:443/A?b=1#frag')).toBe(
      'https://example.com/A?b=1',
    );
    expect(normalizeUnfurlUrl('http://example.com:80/')).toBe(
      'http://example.com/',
    );
    expect(normalizeUnfurlUrl('https://example.com:8443/x')).toBe(
      'https://example.com:8443/x',
    );
  });

  it('refuses non-http(s), credentials and garbage', () => {
    expect(normalizeUnfurlUrl('ftp://example.com/')).toBeNull();
    expect(normalizeUnfurlUrl('mailto:a@example.com')).toBeNull();
    expect(normalizeUnfurlUrl('https://user:pw@example.com/')).toBeNull();
    expect(normalizeUnfurlUrl('/s/abc')).toBeNull();
  });
});

describe('pickUnfurlLinks', () => {
  it('picks external links in body order with hash and position', () => {
    const links = pickUnfurlLinks(
      'see https://a.example/x and https://b.example/y#top',
      ORIGIN,
    );
    expect(links).toEqual([
      {
        url: 'https://a.example/x',
        normalized: 'https://a.example/x',
        urlHash: sha('https://a.example/x'),
        position: 0,
      },
      {
        url: 'https://b.example/y#top',
        normalized: 'https://b.example/y',
        urlHash: sha('https://b.example/y'),
        position: 1,
      },
    ]);
  });

  it('skips this deployment, duplicates, and links inside code', () => {
    const links = pickUnfurlLinks(
      [
        `${ORIGIN}/d/0b6f3c2e-8a4d-4f1e-9c7b-2d5e6f708192`,
        'https://a.example/x',
        'HTTPS://A.EXAMPLE/x#again',
        '`https://code.example/`',
        '[named](https://named.example/)',
      ].join(' '),
      ORIGIN,
    );
    expect(links.map((l) => l.url)).toEqual([
      'https://a.example/x',
      'https://named.example/',
    ]);
  });

  it('caps a message at three', () => {
    const body = [1, 2, 3, 4, 5].map((n) => `https://s${n}.example/`).join(' ');
    expect(pickUnfurlLinks(body, ORIGIN).map((l) => l.position)).toEqual([
      0, 1, 2,
    ]);
  });

  it('answers none for a body without links', () => {
    expect(pickUnfurlLinks('just text', undefined)).toEqual([]);
  });
});

describe('loadUnfurlConfig', () => {
  it('is off unless the literal true, and drops CIDRs that do not parse', () => {
    expect(loadUnfurlConfig({})).toEqual({
      enabled: false,
      allowHttp: false,
      allowedCidrs: [],
    });
    expect(
      loadUnfurlConfig({
        WAFFLEBASE_CHAT_UNFURL_ENABLED: 'true',
        WAFFLEBASE_CHAT_UNFURL_ALLOW_HTTP: 'yes',
        WAFFLEBASE_CHAT_UNFURL_ALLOWED_CIDRS: '10.0.0.0/8, nope, 127.0.0.1',
      }),
    ).toEqual({
      enabled: true,
      allowHttp: false,
      allowedCidrs: ['10.0.0.0/8'],
    });
  });
});
