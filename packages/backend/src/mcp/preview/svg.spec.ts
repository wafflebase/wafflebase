import { createRequire } from 'node:module';
import type { Block } from '@wafflebase/docs';
import type { SlidesDocument } from '@wafflebase/slides';
import { defaultLight } from '@wafflebase/slides';
import { renderPreviewSvg } from './render-preview';
import { attrs, esc, FALLBACK_FONTS, fontStack } from './svg';
import { paintLine } from './text';

/**
 * Every preview pipes untrusted document text (run text, font families,
 * alt text, image srcs) through `esc` / `fontStack` / `attrs`. These tests
 * pin that nothing an author types can end a text node or an attribute
 * early, and that the result stays XML resvg will parse.
 */

const ENTITY = /&(?:amp|lt|gt|quot|#\d+|#x[0-9a-f]+);/iy;
const TAG =
  /<(\/?)([A-Za-z][\w:-]*)((?:\s+[A-Za-z_:][\w:.-]*="[^"<]*")*)\s*(\/?)>/y;

/**
 * A minimal XML well-formedness check for the renderer's own output: tags
 * with only double-quoted attributes, balanced nesting, no raw `<`, and
 * every `&` an entity (in text and attribute values alike). Throws with
 * the offset of the first problem; answers the element and attribute names
 * seen, so a caller can check nothing unexpected was injected.
 */
function assertWellFormed(xml: string): {
  elements: Set<string>;
  attributes: Set<string>;
} {
  const elements = new Set<string>();
  const attributes = new Set<string>();
  const stack: string[] = [];
  let i = 0;
  const checkAmps = (s: string, at: number) => {
    for (let j = s.indexOf('&'); j >= 0; j = s.indexOf('&', j + 1)) {
      ENTITY.lastIndex = j;
      if (!ENTITY.test(s)) throw new Error(`bare & at ${at + j}`);
    }
  };
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    const textEnd = lt < 0 ? xml.length : lt;
    const text = xml.slice(i, textEnd);
    if (text.includes('>')) throw new Error(`raw > in text at ${i}`);
    checkAmps(text, i);
    if (lt < 0) break;
    TAG.lastIndex = lt;
    const m = TAG.exec(xml);
    if (!m)
      throw new Error(`malformed tag at ${lt}: ${xml.slice(lt, lt + 80)}`);
    const [whole, close, name, attrText, selfClose] = m;
    checkAmps(attrText, lt);
    elements.add(name);
    for (const a of attrText.matchAll(/([\w:.-]+)="/g)) attributes.add(a[1]);
    if (close) {
      if (stack.pop() !== name)
        throw new Error(`unbalanced </${name}> at ${lt}`);
    } else if (!selfClose) {
      stack.push(name);
    }
    i = lt + whole.length;
  }
  if (stack.length) throw new Error(`unclosed <${stack.join('>, <')}>`);
  return { elements, attributes };
}

/** resvg's own strict XML parse, when the optional rasterizer is installed. */
function resvgParses(svg: string): boolean | undefined {
  let Resvg: new (svg: string) => unknown;
  try {
    Resvg = (
      createRequire(__filename)('@resvg/resvg-js') as {
        Resvg: typeof Resvg;
      }
    ).Resvg;
  } catch {
    return undefined;
  }
  try {
    new Resvg(svg);
    return true;
  } catch {
    return false;
  }
}

const INJECTIONS = [
  '</text><script>alert(1)</script>',
  'Arial"; onload="x',
  "Arial'; font-family: 'Evil",
  'a & b < c > d " e \' f',
  'x" /><image href="javascript:alert(1)',
  ']]><!-- <![CDATA[',
];

describe('esc', () => {
  it('escapes the XML specials and keeps single quotes literal', () => {
    expect(esc(`& < > " '`)).toBe(`&amp; &lt; &gt; &quot; '`);
    // Already-escaped text is escaped again, not passed through.
    expect(esc('&amp;')).toBe('&amp;amp;');
  });

  it('drops control characters XML 1.0 forbids but keeps tab, LF and CR', () => {
    expect(esc('a\u0000b\u0007c\u001bd\u007fe\u0085f')).toBe('abcdef');
    expect(esc('a\tb\nc\rd')).toBe('a\tb\nc\rd');
  });

  it('drops lone surrogates and U+FFFE/U+FFFF but keeps real pairs', () => {
    expect(esc('a\uD800b\uDC00c')).toBe('abc');
    expect(esc('x\uFFFEy\uFFFFz')).toBe('xyz');
    expect(esc('emoji 😀 한글')).toBe('emoji 😀 한글');
    // A truncation that split a pair leaves no half behind.
    expect(esc('😀'.slice(0, 1))).toBe('');
  });

  it.each(INJECTIONS)(
    'cannot break out of a text node or attribute: %s',
    (s) => {
      const out = esc(s);
      expect(out).not.toMatch(/[<>"]/);
      assertWellFormed(`<t a="${out}">${out}</t>`);
    },
  );
});

describe('fontStack', () => {
  it('quotes the authored family ahead of the fallbacks', () => {
    expect(fontStack('Noto Serif')).toBe(`'Noto Serif', ${FALLBACK_FONTS}`);
    expect(fontStack(undefined)).toBe(FALLBACK_FONTS);
    expect(fontStack('  ')).toBe(FALLBACK_FONTS);
  });

  it.each([
    ['Arial"; onload="x', `'Arial onload=x', `],
    ['</text><script>', `'/textscript', `],
    ["Evil', serif; fill: red", `'Evil, serif fill: red', `],
    ['Arial\\', `'Arial', `],
    ['Arial\\27 , x', `'Arial27 , x', `],
    ['url(javascript:alert(1))', `'url(javascript:alert(1))', `],
    ['A\u0000B\nC', `'ABC', `],
  ])('keeps %j inside one quoted CSS string', (family, prefix) => {
    const stack = fontStack(family);
    expect(stack).toBe(prefix + FALLBACK_FONTS);
    // Exactly one quoted name precedes the fallbacks: nothing escaped it.
    const authored = stack.slice(0, stack.length - FALLBACK_FONTS.length);
    expect(authored).toMatch(/^'[^'"\\;<>&]*', $/);
  });

  it('caps a very long family name', () => {
    const stack = fontStack('F'.repeat(10_000));
    expect(stack).toBe(`'${'F'.repeat(100)}', ${FALLBACK_FONTS}`);
  });

  it('survives attrs as one well-formed attribute', () => {
    for (const s of INJECTIONS) {
      const tag = `<tspan ${attrs({ 'font-family': fontStack(s) })}/>`;
      assertWellFormed(tag);
      expect(tag.match(/="/g)).toHaveLength(1);
    }
  });
});

describe('attrs', () => {
  it('escapes every string value and skips empty ones', () => {
    expect(
      attrs({ href: 'data:x" onload="y', fill: undefined, d: '', x: 1.234 }),
    ).toBe('href="data:x&quot; onload=&quot;y" x="1.23"');
  });
});

describe('rendered preview with hostile content', () => {
  function para(text: string, fontFamily: string): Block {
    return {
      id: `b-${Math.random().toString(36).slice(2, 8)}`,
      type: 'paragraph',
      inlines: [{ text, style: { fontSize: 24, fontFamily } }],
      style: {} as Block['style'],
    };
  }
  const hostile = INJECTIONS.join(' \u0001\uD800 ');
  const frame = (x: number, y: number) => ({
    x,
    y,
    w: 800,
    h: 300,
    rotation: 0,
  });
  const doc = {
    meta: { title: 'Deck', themeId: defaultLight.id },
    themes: [
      { ...defaultLight, fonts: { ...defaultLight.fonts, body: 'X"/>' } },
    ],
    masters: [],
    layouts: [],
    slides: [
      {
        id: 's1',
        layoutId: 'none',
        background: { fill: { kind: 'srgb', value: 'red" onload="x' } },
        elements: [
          {
            id: 't',
            type: 'text',
            frame: frame(0, 0),
            data: {
              blocks: INJECTIONS.map((s) => para(`${s} \u0002`, s)),
              fill: { kind: 'srgb', value: '#fff"><script>' },
            },
          },
          {
            id: 'p',
            type: 'image',
            frame: frame(0, 400),
            // A >80-char alt is truncated, splitting the trailing emoji.
            data: {
              src: 'https://x/y.png',
              alt: `${'a'.repeat(78)}😀${hostile}`,
            },
          },
          {
            id: 'i',
            type: 'image',
            frame: frame(900, 400),
            data: { src: '/api/v1/workspaces/ws/images/z.png', alt: hostile },
          },
        ],
        notes: [],
      },
    ],
  } as unknown as SlidesDocument;

  const svg = renderPreviewSvg(
    'slides',
    doc,
    { format: 'svg' },
    {
      images: {
        href: (src) =>
          src.startsWith('/api')
            ? 'data:image/png;base64,AA"/><script>'
            : undefined,
      },
    },
  ).svg!;

  it('renders well-formed XML with no injected markup', () => {
    const { elements, attributes } = assertWellFormed(svg);
    expect([...elements].sort()).toEqual([
      'clipPath',
      'defs',
      'g',
      'image',
      'path',
      'rect',
      'svg',
      'text',
      'tspan',
    ]);
    expect([...attributes].filter((a) => /^on/i.test(a))).toEqual([]);
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/[^\P{Cc}\t\n\r]/u);
    expect(svg).not.toMatch(/[\uD800-\uDFFF]/u);
    // The hostile text is still shown, escaped.
    expect(svg).toContain('&lt;/text&gt;&lt;script&gt;');
    // Invalid colours fall back instead of reaching an attribute.
    expect(svg).not.toContain('red&quot;');
    expect(svg).not.toContain('#fff&quot;');
  });

  it('parses in resvg when the rasterizer is installed', () => {
    const parsed = resvgParses(svg);
    if (parsed === undefined) return;
    expect(parsed).toBe(true);
    // The parse is strict: the same markup with one bare `&` is refused.
    expect(resvgParses(svg.replace('&amp;', '&'))).toBe(false);
  });
});

describe('paintLine charScale', () => {
  const run = (
    text: string,
    x: number,
    inlineIndex: number,
    charScale?: number,
  ) => ({
    text,
    x,
    width: 50,
    inlineIndex,
    inline: { text, style: { fontSize: 12, ...(charScale && { charScale }) } },
  });
  const paint = (
    runs: ReturnType<typeof run>[],
    align?: Parameters<typeof paintLine>[4],
  ) =>
    paintLine(
      { height: 20, baseline: 15, runs } as unknown as Parameters<
        typeof paintLine
      >[0],
      100,
      50,
      {
        color: () => undefined,
        defaultColor: '#000000',
        image: () => '',
      },
      align,
    );

  it('narrows a line of one scale with a transform, and keeps its anchor', () => {
    const svg = paint([run('Title', 0, 0, 0.8), run(' ', 50, 1)], 'center');
    expect(svg).toContain('translate(150 65) scale(0.8 1)');
    expect(svg).toContain('text-anchor="middle"');
    expect(svg).toContain('font-size="16"');
  });

  it('keeps one flowing text when scales mix, so runs cannot overlap', () => {
    const svg = paint([
      run('wide', 0, 0),
      run('slim', 50, 1, 0.8),
      run('broad', 100, 2, 1.5),
    ]);
    expect(svg.match(/<text /g)).toHaveLength(1);
    expect(svg).not.toContain('transform');
    expect(svg).toMatch(/font-size="16"[^>]*>wide/);
    expect(svg).toMatch(/font-size="12.8"[^>]*>slim/);
    expect(svg).toMatch(/font-size="16" letter-spacing="4"[^>]*>broad/);
  });
});
