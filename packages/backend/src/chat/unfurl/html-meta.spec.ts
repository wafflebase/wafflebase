import { cleanText, decodeHtml, parseHtmlMeta } from './html-meta';

const page = (head: string, body = '') =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe('parseHtmlMeta', () => {
  it.each<[string, string, Record<string, unknown>]>([
    [
      'Open Graph wins over twitter and <title>',
      page(
        '<title>Doc title</title>' +
          '<meta name="description" content="Plain">' +
          '<meta name="twitter:title" content="Tw title">' +
          '<meta property="og:title" content="OG title">' +
          '<meta property="og:description" content="OG desc">' +
          '<meta property="og:site_name" content="Site">' +
          '<meta property="og:image" content="/a.png">' +
          '<meta property="og:image:width" content="1200">' +
          '<meta property="og:image:height" content="630">',
      ),
      {
        title: 'OG title',
        description: 'OG desc',
        siteName: 'Site',
        image: '/a.png',
        imageWidth: 1200,
        imageHeight: 630,
      },
    ],
    [
      'twitter fills in for missing og',
      page(
        '<title>Doc</title>' +
          '<meta name="twitter:title" content="Tw">' +
          '<meta name="twitter:description" content="Tw desc">' +
          '<meta name="twitter:image" content="https://cdn.test/t.jpg">' +
          '<meta property="og:image:width" content="99">',
      ),
      {
        title: 'Tw',
        description: 'Tw desc',
        siteName: null,
        image: 'https://cdn.test/t.jpg',
        // Width belongs to og:image, not to a twitter image.
        imageWidth: null,
        imageHeight: null,
      },
    ],
    [
      '<title> and meta description as the last resort',
      page(
        '<TITLE>\n  Hello\t  world \n</TITLE><META NAME="Description" CONTENT="  A   page ">',
      ),
      { title: 'Hello world', description: 'A page', image: null },
    ],
    [
      'entities are decoded in text and attributes',
      page(
        '<title>Tom &amp; Jerry &#8212; &lt;b&gt;</title>' +
          '<meta property="og:description" content="caf&eacute; &quot;q&quot;">',
      ),
      { title: 'Tom & Jerry — <b>', description: 'café "q"' },
    ],
    [
      'the first og:image wins',
      page(
        '<meta property="og:image" content="first.png">' +
          '<meta property="og:image" content="second.png">',
      ),
      { image: 'first.png' },
    ],
    [
      'og:image:secure_url when og:image is empty',
      page(
        '<meta property="og:image" content=" ">' +
          '<meta property="og:image:secure_url" content="https://x.test/s.png">',
      ),
      { image: 'https://x.test/s.png' },
    ],
    [
      'a head card ignores body metadata entirely',
      page(
        '<meta property="og:title" content="Head">',
        '<title>Body</title><meta property="og:title" content="Body OG">' +
          '<meta property="og:image" content="b.png">' +
          '<meta property="og:image:width" content="50">',
      ),
      { title: 'Head', image: null, imageWidth: null },
    ],
    [
      'a head <title> alone keeps body metadata out',
      page(
        '<title>Head title</title>',
        '<title>Body title</title><meta property="og:title" content="Injected">' +
          '<meta property="og:image" content="https://evil.test/x.png">',
      ),
      { title: 'Head title', image: null },
    ],
    [
      'a page without </head> keeps its head title and drops body meta',
      '<html><title>T</title><body><meta property="og:image" content="b.png">',
      { title: 'T', image: null },
    ],
    [
      'a head with an empty <title> falls back to the body',
      page(
        '<title> </title><meta name="viewport" content="width=device-width">',
        '<div hidden><title>Body</title>' +
          '<meta property="og:image" content="b.png"></div>',
      ),
      { title: 'Body', image: 'b.png' },
    ],
    [
      // Next.js App Router streams metadata into <body> for user agents
      // outside its `htmlLimitedBots` allowlist, after the page content.
      'Next.js streaming metadata after </head>',
      page(
        '<meta charSet="utf-8"/><link rel="stylesheet" href="/a.css"/>' +
          '<script src="/main.js" async=""></script>',
        '<main><h1>Farm</h1></main><div hidden=""><!--$-->' +
          '<title>Farm | Clip</title>' +
          '<meta name="description" content="Leave a wish"/>' +
          '<meta property="og:title" content="Farm OG"/>' +
          '<meta property="og:site_name" content="Clip"/>' +
          '<meta property="og:image" content="https://x.test/og.jpg"/>' +
          '<meta property="og:image:width" content="1200"/>' +
          '<meta property="og:image:height" content="630"/>' +
          '<!--/$--></div>',
      ),
      {
        title: 'Farm OG',
        description: 'Leave a wish',
        siteName: 'Clip',
        image: 'https://x.test/og.jpg',
        imageWidth: 1200,
        imageHeight: 630,
      },
    ],
    [
      // A page that renders user-written HTML (a profile, a comment) puts it
      // inside its layout, ahead of the streamed card.
      'user markup in the page layout cannot outrank the streamed card',
      page(
        '<meta charSet="utf-8"/>',
        '<main><div class="bio"><title>Pwned</title>' +
          '<meta property="og:title" content="Injected">' +
          '<meta property="og:image" content="https://evil.test/x.png">' +
          '</div></main><script>self.__next_f.push([1,""])</script>' +
          '<title>Real</title><meta property="og:title" content="Real OG">' +
          '<meta property="og:image" content="https://site.test/og.jpg">',
      ),
      { title: 'Real OG', image: 'https://site.test/og.jpg' },
    ],
    [
      'nested body metadata alone makes no card',
      page(
        '',
        '<div><meta property="og:title" content="Injected"></div>' +
          '<div hidden><p><title>Deep</title></p></div>',
      ),
      { title: null, image: null },
    ],
    [
      // In <head> only the foreign-content guard keeps these out.
      '<math> and <template> in <head> supply no metadata',
      page(
        '<math><meta property="og:image" content="m.png"></math>' +
          '<template><title>Tpl</title>' +
          '<meta property="og:image" content="t.png"></template>' +
          '<meta property="og:title" content="Real">',
      ),
      { title: 'Real', image: null },
    ],
    [
      'an <svg> <title> is not the page title',
      page('<svg><title>icon</title></svg><title>Real</title>'),
      { title: 'Real' },
    ],
    [
      'an <svg> <title> in the body is not the page title',
      page(
        '',
        '<svg><title>icon</title></svg><div hidden><title>Real</title></div>',
      ),
      { title: 'Real' },
    ],
    [
      '<meta> inside <svg> or <math> is not page metadata',
      page(
        '',
        '<svg><meta property="og:image" content="s.png"></svg>' +
          '<math><meta property="og:title" content="M"></math>' +
          '<div hidden><title>Real</title></div>',
      ),
      { title: 'Real', image: null },
    ],
    [
      'inert <template> content is not the page metadata',
      page(
        '',
        '<template><title>Tpl</title><meta property="og:image" content="t.png">' +
          '</template><title>Real</title>',
      ),
      { title: 'Real', image: null },
    ],
    [
      'invalid dimensions are dropped',
      page(
        '<meta property="og:image" content="a.png">' +
          '<meta property="og:image:width" content="12px">' +
          '<meta property="og:image:height" content="0">',
      ),
      { imageWidth: null, imageHeight: null },
    ],
    [
      'nothing at all',
      page(''),
      { title: null, description: null, image: null },
    ],
  ])('%s', (_name, html, expected) => {
    expect(parseHtmlMeta(html)).toMatchObject(expected);
  });

  it('clamps title, description and site name', () => {
    const meta = parseHtmlMeta(
      page(
        `<meta property="og:title" content="${'t'.repeat(500)}">` +
          `<meta property="og:description" content="${'d'.repeat(500)}">` +
          `<meta property="og:site_name" content="${'s'.repeat(500)}">`,
      ),
    );
    expect(Array.from(meta.title!)).toHaveLength(200);
    expect(meta.title!.endsWith('…')).toBe(true);
    expect(Array.from(meta.description!)).toHaveLength(300);
    expect(Array.from(meta.siteName!)).toHaveLength(100);
  });
});

describe('cleanText', () => {
  it('does not split a surrogate pair at the clamp', () => {
    expect(cleanText('😀😀😀', 2)).toBe('😀…');
  });
  it('treats blank as null', () => {
    expect(cleanText(' \n\t ', 10)).toBeNull();
  });
});

describe('decodeHtml', () => {
  it('uses the Content-Type charset', () => {
    const bytes = Buffer.from([0x63, 0x61, 0x66, 0xe9]); // "café" in latin1
    expect(decodeHtml(bytes, 'text/html; charset=ISO-8859-1')).toBe('café');
  });
  it('falls back to a <meta charset> declaration', () => {
    const bytes = Buffer.concat([
      Buffer.from('<meta charset="windows-1252"><title>'),
      Buffer.from([0x93, 0x68, 0x69, 0x94]),
    ]);
    expect(decodeHtml(bytes, 'text/html')).toContain('“hi”');
  });
  it('defaults to UTF-8 and survives an unknown label', () => {
    expect(decodeHtml(Buffer.from('é'), 'text/html; charset=bogus')).toBe('é');
  });
});
