import {
  CRAWLER_TOKENS,
  documentCard,
  escapeHtml,
  genericCard,
  previewApiBase,
  renderPreviewPage,
  servesPreviewPage,
} from './share-link-preview';

const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

describe('servesPreviewPage', () => {
  it.each([
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'facebookexternalhit/1.1;kakaotalk-scrap/1.0;',
    'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    'Twitterbot/1.0',
    'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
    'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
    'TelegramBot (like TwitterBot)',
    'WhatsApp/2.23.20.0',
    // iMessage poses as Safari but appends the Facebook and X tokens.
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0',
    'Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5',
    'Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)',
    'facebookexternalhit/1.1;line-poker/1.0',
    'http.rb/5.1.1 (Mastodon/4.2.0; +https://mastodon.social/)',
    'Mozilla/5.0 (compatible; Bluesky Cardyb/1.1; +mailto:support@bsky.app)',
    'curl/8.4.0',
    '',
  ])('serves the page to %p', (ua) => {
    expect(servesPreviewPage(ua)).toBe(true);
  });

  /**
   * The table above mostly exercises the non-`Mozilla/` branch, which serves
   * the page before the token list is consulted. Here every token rides on a
   * browser UA that is itself redirected (asserted below), so the token alone
   * decides — and a token added to the list is tested with no edit here.
   */
  const browserCarrying = (token: string) =>
    `Mozilla/5.0 (compatible; ${token}1.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36`;

  it('redirects the carrier UA when it carries no token', () => {
    expect(servesPreviewPage(browserCarrying(''))).toBe(false);
  });

  // Upper-cased: real UAs spell these `Twitterbot`, `LinkedInBot`, `Yeti/`.
  it.each(CRAWLER_TOKENS.map((token) => [token]))(
    'serves the page to a Mozilla/ UA carrying %p',
    (token) => {
      expect(servesPreviewPage(browserCarrying(token.toUpperCase()))).toBe(
        true,
      );
    },
  );

  it('serves the page when there is no User-Agent at all', () => {
    expect(servesPreviewPage(undefined)).toBe(true);
  });

  it.each([
    CHROME,
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
    // In-app browsers must stay browsers.
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.4.5',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/440.0]',
    'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 Line/13.21.0',
  ])('redirects the browser %p', (ua) => {
    expect(servesPreviewPage(ua)).toBe(false);
  });
});

describe('escapeHtml', () => {
  it('escapes every character that can break out of text or an attribute', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&amp;</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;amp;&lt;/a&gt;',
    );
  });
});

describe('documentCard', () => {
  const base = {
    imageUrl: 'https://api.example.com/s/t/image?v=1',
    url: 'https://api.example.com/s/t',
    openUrl: 'https://app.example.com/shared/t',
  };

  it('describes the document by type', () => {
    const card = documentCard({ ...base, title: 'Q3 budget', type: 'sheet' });
    expect(card.title).toBe('Q3 budget');
    expect(card.description).toMatch(/^Spreadsheet shared on Wafflebase\./);
  });

  it('names a blank title Untitled and collapses whitespace', () => {
    expect(documentCard({ ...base, title: '  ', type: 'doc' }).title).toBe(
      'Untitled',
    );
    expect(documentCard({ ...base, title: null, type: 'doc' }).title).toBe(
      'Untitled',
    );
    expect(documentCard({ ...base, title: 'a\n\tb', type: 'doc' }).title).toBe(
      'a b',
    );
  });

  it('caps a long title', () => {
    const card = documentCard({ ...base, title: 'x'.repeat(500), type: 'doc' });
    expect(card.title).toHaveLength(200);
    expect(card.title.endsWith('…')).toBe(true);
  });

  it('falls back to a generic label for an unknown type', () => {
    const card = documentCard({ ...base, title: 't', type: 'mystery' });
    expect(card.description).toMatch(/^Document shared/);
  });
});

describe('renderPreviewPage', () => {
  const card = documentCard({
    title: `</title><script>alert("x")</script>`,
    type: 'doc',
    imageUrl: 'https://api.example.com/s/t/image?v=1&x="y"',
    url: 'https://api.example.com/s/t',
    openUrl: 'https://app.example.com/shared/t?a=1&b="2"',
  });
  const html = renderPreviewPage(card);

  it('escapes every interpolated value', () => {
    expect(html).not.toContain('<script>alert');
    expect(html).toContain(
      '&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;',
    );
    expect(html).toContain(
      'content="https://api.example.com/s/t/image?v=1&amp;x=&quot;y&quot;"',
    );
    expect(html).toContain(
      'href="https://app.example.com/shared/t?a=1&amp;b=&quot;2&quot;"',
    );
  });

  it('has no meta refresh, which some scrapers follow', () => {
    expect(html).not.toMatch(/http-equiv/i);
  });

  it('emits the same tags for the document and the generic card', () => {
    const tags = (page: string) =>
      [...page.matchAll(/<meta (?:property|name)="([^"]+)"/g)].map((m) => m[1]);
    const generic = renderPreviewPage(
      genericCard({ imageUrl: 'i', url: 'u', openUrl: 'o' }),
    );
    expect(tags(generic)).toEqual(tags(html));
    expect(tags(html)).toEqual(
      expect.arrayContaining([
        'og:title',
        'og:description',
        'og:url',
        'og:image',
        'twitter:card',
        'twitter:image',
      ]),
    );
  });
});

describe('previewApiBase', () => {
  it('uses the configured public API URL', () => {
    expect(
      previewApiBase('http://internal:3000', {
        PUBLIC_API_URL: 'https://example.com/api/',
      }),
    ).toBe('https://example.com/api');
    expect(
      previewApiBase('http://internal:3000', {
        GITHUB_CALLBACK_URL: 'https://api.example.com/auth/github/callback',
      }),
    ).toBe('https://api.example.com');
  });

  it("falls back to the request's origin when nothing is configured", () => {
    expect(previewApiBase('https://api.example.com', {})).toBe(
      'https://api.example.com',
    );
  });
});
