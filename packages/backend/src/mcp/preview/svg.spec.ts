import { createRequire } from 'node:module';
import type { Block } from '@wafflebase/docs';
import type { SlidesDocument } from '@wafflebase/slides';
import { defaultLight } from '@wafflebase/slides';
import { Resvg } from '@resvg/resvg-js';
import { pictureEffects } from './paint';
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
    bidi?: boolean,
    color: string | undefined = undefined,
  ) =>
    paintLine(
      { height: 20, baseline: 15, runs, bidi } as unknown as Parameters<
        typeof paintLine
      >[0],
      100,
      50,
      {
        color: () => color,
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

  it('draws a boxed number as a square with smaller digits', () => {
    const boxed = {
      ...run('a3\u20DE', 0, 0),
      charOffsets: [34, 50, 50],
    };
    const svg = paint([boxed]);
    expect(svg).not.toContain('\u20DE');
    // One em from 134 on: the square is 0.78 of it, the digit in its middle.
    expect(svg).toMatch(/<rect x="135.76" y="53" width="12.48" height="12.48"/);
    expect(svg).toMatch(/<text x="142"[^>]*><tspan font-size="11.2"[^>]*>3</);
    const turned = paint([{ ...boxed, vertical: 'mixed' } as typeof boxed]);
    expect(turned).not.toContain('\u20DE');
    expect(turned).toContain('<rect x="135.76"');
  });

  it('draws a circled number as a circle', () => {
    const circled = {
      ...run('a51\u20DD', 0, 0),
      charOffsets: [34, 50, 50, 50],
    };
    const svg = paint([circled]);
    expect(svg).not.toContain('\u20DD');
    expect(svg).not.toContain('<rect x="135.76"');
    expect(svg).toMatch(/<ellipse cx="142" cy="59.24" rx="7.2" ry="7.2"/);
  });

  it('keeps a fixed-width space at the end of a line, unlike others', () => {
    expect(paint([run('a \u2007', 0, 0)], 'right')).toContain('a \u2007<');
    expect(paint([run('a  ', 0, 0)], 'right')).toContain('a<');
  });

  it('does not join a run in a face of its own to the one before it', () => {
    const base = run('\u318D', 50, 0);
    const style = { ...base.inline.style, eaFontFamily: 'Noto Serif KR' };
    const dot = { ...base, inline: { ...base.inline, style } };
    expect(paint([run('a', 0, 0), dot])).toMatch(
      /font-family="[^"]*Noto Serif KR[^"]*"[^>]*>[^<]*\u318D</,
    );
  });

  it('keeps the square of a boxed number with its digits, and square', () => {
    const style = { ...run('3\u20DE', 0, 0).inline.style };
    const of = (extra: object, width = 16, bidi = false) => {
      const base = run('3\u20DE', 0, 0);
      const boxed = {
        ...base,
        width,
        charOffsets: [0, width],
        inline: { ...base.inline, style: { ...style, ...extra } },
      };
      const svg = paint([boxed], undefined, bidi);
      const [, x, y, w, h] =
        /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/
          .exec(svg)!
          .map(Number);
      const [, tx, ty] = /<text x="([\d.]+)" y="([\d.]+)"/
        .exec(svg)!
        .map(Number);
      return { svg, x, y, w, h, tx, ty };
    };
    // Letter spacing comes after the square.
    const spaced = of({ letterSpacing: 3 }, 20);
    expect(spaced.w).toBeCloseTo(12.48);
    expect(spaced.tx - spaced.x).toBeCloseTo(12.48 / 2);
    // A superscript moves both, once: 0.4 em of 16 px.
    const [plain, raised] = [of({}), of({ superscript: true }, 9.6)];
    expect(raised.svg).not.toMatch(/baseline-shift="(?!0")/);
    expect(plain.y + plain.h - (raised.y + raised.h)).toBeCloseTo(6.4, 0);
    expect(raised.ty).toBeGreaterThan(raised.y);
    expect(raised.ty).toBeLessThan(raised.y + raised.h);
    // Also on a line with right-to-left text.
    expect(of({}, 16, true).svg).not.toContain('\u20DE');
  });

  it('narrows the digits of a boxed number without lowering them', () => {
    const base = run('12\u20DE', 0, 0, 0.5);
    const svg = paint([base]);
    const [, height] = /<rect [^>]*height="([\d.]+)"/.exec(svg)!;
    expect(Number(height)).toBeCloseTo(12.48);
    expect(svg).toMatch(/<text [^>]*transform="[^"]*scale\(0?\.5 1\)"/);
    // 0.55 em of 16 px, as at full width.
    expect(svg).toMatch(/font-size="8\.8\d*"[^>]*>12</);
  });

  it('casts the square of a boxed number with its shadow', () => {
    const base = run('3\u20DE', 0, 0);
    const color = { kind: 'srgb', value: '#ff0000' };
    const style = {
      ...base.inline.style,
      textEffects: { shadow: { color, blur: 0, dx: 2, dy: 2 } },
    } as typeof base.inline.style;
    const svg = paint(
      [{ ...base, inline: { ...base.inline, style } }],
      undefined,
      false,
      '#ff0000',
    );
    expect(svg).toMatch(
      /<g transform="translate[^>]*><rect [^>]*stroke="#ff0000"/,
    );
  });

  it('names the face of a Hangul middle dot without its fallbacks', () => {
    const dot = run('\u318D', 0, 0);
    const style = {
      ...dot.inline.style,
      eaFontFamily: "'Noto Serif KR', serif",
    };
    const svg = paint([{ ...dot, inline: { text: dot.text, style } }]);
    expect(svg).toContain(`font-family="'Noto Serif KR', `);
  });

  it('draws the letter and word spacing each word was laid out with', () => {
    const spaced = (text: string, x: number, style: object, scale?: number) => {
      const plain = run(text, x, 0, scale);
      return {
        ...plain,
        inline: { text, style: { ...plain.inline.style, ...style } },
      };
    };
    const tight = { letterSpacing: 0.75, wordSpacing: -1.5 };
    // Of one inline: the layout gave the second word spacing of its own.
    const svg = paint([spaced('ab ', 0, {}), spaced('cd e', 50, tight)]);
    expect(svg.match(/<text /g)).toHaveLength(1);
    expect(svg).toMatch(/<tspan font-size="16" font-family[^>]*>ab /);
    expect(svg).toMatch(
      /<tspan font-size="16" letter-spacing="1" word-spacing="-2"[^>]*>cd e/,
    );
    const same = paint([spaced('ab ', 0, tight), spaced('cd e', 50, tight)]);
    expect(same.match(/<tspan /g)).toHaveLength(1);
    // The transform of a narrowed line narrows its spacing as well.
    expect(paint([spaced('ab c', 0, tight, 0.5)])).toContain(
      'letter-spacing="2" word-spacing="-4"',
    );
  });
});

describe('paints, clips and outlines', () => {
  const solid = (value: string) => ({ kind: 'srgb', value });
  const gradient = {
    ...solid('#800080'),
    paint: {
      kind: 'gradient',
      type: 'linear',
      angle: 0,
      stops: [
        { pos: 0, color: solid('#FF0000') },
        { pos: 1, color: { ...solid('#0000FF'), alpha: 0.5 } },
      ],
    },
  };
  const pattern = {
    ...solid('#808080'),
    paint: {
      kind: 'pattern',
      preset: 'dkHorz',
      fg: solid('#112233'),
      bg: solid('#EEDDCC'),
    },
  };
  const frame = { x: 100, y: 50, w: 200, h: 100, rotation: 0 };
  const draw = (...elements: object[]): string => {
    const svg = renderPreviewSvg(
      'slides',
      {
        meta: { title: 'Deck', themeId: defaultLight.id },
        themes: [defaultLight],
        masters: [],
        layouts: [],
        slides: [
          { id: 's', layoutId: 'none', background: {}, elements, notes: [] },
        ],
      } as unknown as SlidesDocument,
      { format: 'svg' },
      {
        images: {
          href: (src) =>
            src === 'ok' ? 'data:image/png;base64,AA' : undefined,
        },
      },
    ).svg!;
    assertWellFormed(svg);
    const parsed = resvgParses(svg);
    if (parsed !== undefined) expect(parsed).toBe(true);
    return svg;
  };
  const shape = (data: object) => ({
    id: 'x',
    type: 'shape',
    frame,
    data: { kind: 'rect', ...data },
  });
  const image = (data: object, over: object = {}) => ({
    id: 'i',
    type: 'image',
    frame: { ...frame, ...over },
    data: { src: 'ok', ...data },
  });

  it('draws every piece of a stored curve preset', () => {
    const svg = draw({
      id: 'c',
      type: 'connector',
      routing: 'curved',
      frame,
      start: { kind: 'free', x: 0, y: 0 },
      end: { kind: 'free', x: 200, y: 100 },
      arrowheads: {},
      preset: { bends: 3, adj: [25000], span: { x: 200, y: 100 } },
    });
    expect(svg).toContain('d="M0 0C25 0 50 25 50 50C50 75 125 100 200 100"');
  });

  it('strokes with a gradient over the shape box', () => {
    const svg = draw(shape({ stroke: { width: 4, color: gradient } }));
    const id = /stroke="url\(#(\w+)\)"/.exec(svg)?.[1];
    expect(svg).toContain(
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="50" x2="200" y2="50">` +
        '<stop offset="0%" stop-color="#ff0000" stop-opacity="1"/>' +
        '<stop offset="100%" stop-color="#0000ff" stop-opacity="0.5"/>',
    );
  });

  it("paints a shape's own gradient and shares equal definitions", () => {
    const svg = draw(
      shape({ fill: gradient.paint }),
      shape({ fill: gradient.paint }),
    );
    expect(svg.match(/fill="url\(#/g)).toHaveLength(2);
    expect(svg.match(/<linearGradient/g)).toHaveLength(1);
  });

  it('blends an imported two-color gradient as the canvas does', () => {
    const stops = [
      { pos: 0, color: solid('#C00000') },
      { pos: 1, color: solid('#0070C0') },
    ];
    const paint = { ...gradient.paint, stops, blend: 'bell' };
    const svg = draw(shape({ fill: paint }));
    expect(svg.match(/<stop /g)).toHaveLength(25);
  });

  it('keeps an imported line around a picture off it', () => {
    const stroke = { width: 6, color: solid('#112233'), align: 'outside' };
    expect(draw(image({ stroke }))).toContain('d="M-3 -3h206v106h-206Z"');
  });

  it('draws nothing for a picture without area', () => {
    expect(draw(image({ src: 'missing' }, { w: 0, h: 0 }))).toBe(draw());
  });

  it('tiles a pattern', () => {
    const svg = draw(shape({ fill: pattern }));
    expect(svg).toMatch(/fill="url\(#\w+\)"/);
    expect(svg).toMatch(/<pattern [^>]*patternTransform="scale\(1.5\)"/);
    expect(svg).toContain('fill="#112233"');
    expect(svg).toContain('fill="#eeddcc"');
  });

  it('falls back to the solid colour of a paint it cannot read', () => {
    const bad = {
      ...solid('#123456'),
      paint: { kind: 'pattern', preset: '"/><script>' },
    };
    const svg = draw(shape({ fill: bad, stroke: { width: 2, color: bad } }));
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain('stroke="#123456"');
  });

  it('spans a connector gradient over the line', () => {
    const svg = draw({
      id: 'c',
      type: 'connector',
      routing: 'straight',
      arrowheads: {},
      frame,
      start: { kind: 'free', x: 400, y: 90 },
      end: { kind: 'free', x: 300, y: 90 },
      stroke: { width: 3, color: gradient },
    });
    expect(svg).toContain('x1="300" y1="90" x2="400" y2="90"');
  });

  it('cuts a picture to its clip and outlines it', () => {
    const svg = draw(
      image({
        clip: { kind: 'ellipse' },
        stroke: { width: 5, color: '#00ff00' },
      }),
    );
    const id = /<g clip-path="url\(#(\w+)\)"><image/.exec(svg)?.[1];
    expect(id).toMatch(/^d/);
    expect(svg).toMatch(
      new RegExp(`<clipPath id="${id}"><path d="M[^"]*A[^"]*"/></clipPath>`),
    );
    expect(svg).toMatch(
      /<path d="M[^"]*A[^"]*" fill="none" stroke="#00ff00" stroke-width="5" stroke-linejoin="round"\/>/,
    );
  });

  it('stretches a picture that names no fit, as the canvas does', () => {
    expect(draw(image({}))).toMatch(/<image [^>]*preserveAspectRatio="none"/);
    expect(draw(image({ fit: 'contain' }))).toContain('xMidYMid meet');
  });

  it('paints the fill behind a picture along its clip', () => {
    const fill = solid('#00deb9');
    expect(draw(image({ fill }))).toMatch(
      /<path d="M0 0H200V100H0Z" fill="#00deb9"\/><image /,
    );
    expect(draw(image({ fill, clip: { kind: 'ellipse' } }))).toMatch(
      /<path d="M[^"]*A[^"]*" fill="#00deb9"\/><g clip-path/,
    );
    // Fading the picture leaves the fill.
    expect(draw(image({ fill, opacity: 0 }))).toContain('fill="#00deb9"');
  });

  it('shows the cropped part, mirrored with its frame', () => {
    const svg = draw(
      image({ crop: { x: 0.5, y: 0, w: 0.5, h: 1 } }, { flipH: true }),
    );
    expect(svg).toContain('<image x="-200" y="0" width="400" height="100"');
    expect(svg).toMatch(
      /<g transform="translate\(200 0\) scale\(-1 1\)"><g clip-path/,
    );
  });

  const duotone = {
    kind: 'duotone',
    dark: solid('#000080'),
    light: solid('#FFFF00'),
  };
  const picture = (more: object = {}) => ({
    ...solid('#A6A6A6'),
    paint: { kind: 'picture', src: 'ok', ...more },
  });

  it('fills a shape, a text box and a cell with a picture', () => {
    const table = {
      id: 't',
      type: 'table',
      frame,
      data: {
        columnWidths: [100, 100],
        rows: [
          {
            height: 100,
            cells: [
              { body: { blocks: [] }, style: { fill: picture() } },
              { body: { blocks: [] }, style: { fill: picture() } },
            ],
          },
        ],
      },
    };
    const text = {
      id: 'b',
      type: 'text',
      frame,
      data: { blocks: [], fill: picture() },
    };
    const svg = draw(shape({ kind: 'ellipse', fill: picture() }), text, table);
    expect(svg).toMatch(/<path d="M[^"]*A[^"]*" fill="url\(#\w+\)"/);
    expect(svg).toMatch(/<rect [^>]*width="200" height="100" fill="url/);
    expect(svg).toMatch(/<rect x="100" y="0" [^>]*fill="url/);
    // The bytes are in the drawing once.
    expect(svg.match(/data:image/g)).toHaveLength(1);
    expect(svg).toMatch(
      /<pattern id="\w+" patternUnits="userSpaceOnUse" x="100" y="0" width="100" height="100">/,
    );
  });

  it('paints the base colour of a picture fill it cannot fetch, and says so', () => {
    expect(draw(shape({ fill: picture({ src: 'missing' }) }))).toContain(
      'fill="#a6a6a6"',
    );
  });

  it('tiles a picture from its origin, mirroring every second one', () => {
    const tile = { w: 40, h: 20, x: 5, y: 0, align: 'ctr', flip: 'x' };
    const svg = draw(image({ tile }));
    expect(svg).toContain('x="85" y="40" width="80" height="20">');
    expect(svg.match(/<use /g)).toHaveLength(2);
    expect(svg).toMatch(/translate\(80 0\) scale\(-1 1\)/);
  });

  it('fades and recolors a picture', () => {
    const svg = draw(image({ opacity: 0.4, recolor: duotone }));
    expect(svg).toMatch(/<image [^>]*opacity="0.4" filter="url\(#\w+\)"/);
    // Red goes from 0 to 255 with the luminance, blue from 128 to 0.
    expect(svg).toContain(
      'values="0.2126 0.7152 0.0722 0 0 0.2126 0.7152 0.0722 0 0 ' +
        '-0.1067 -0.3590 -0.0362 0 0.5020 0 0 0 1 0"',
    );
  });

  const shown = {
    w: 3,
    h: 1,
    unit: { x: 1, y: 1 },
    href: () => undefined,
  };

  it('changes one color of a picture and cuts it to black and white', () => {
    // White, a near white and dark blue, a pixel each.
    const draw3 = (more: object) => {
      const defs = new Map<string, string>();
      const { filter } = pictureEffects(more, defaultLight, defs, shown);
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="3" height="1"><defs>${[...defs.values()].join('')}</defs>` +
        `<g filter="${filter}"><path fill="#fff" d="M0 0h1v1H0Z"/><path fill="#fffffe" d="M1 0h1v1H1Z"/>` +
        '<path fill="#000080" d="M2 0h1v1H2Z"/></g></svg>';
      const px = new Resvg(svg, { shapeRendering: 0 }).render().pixels;
      return [0, 4, 8].map((i) => [...px.subarray(i, i + 4)]);
    };
    const white = solid('#FFFFFF');
    expect(
      draw3({ colorChange: { from: white, to: { ...white, alpha: 0 } } }),
    ).toEqual([
      [0, 0, 0, 0],
      [255, 255, 254, 255],
      [0, 0, 128, 255],
    ]);
    expect(
      draw3({ colorChange: { from: white, to: solid('#FF0000') } })[0],
    ).toEqual([255, 0, 0, 255]);
    expect(draw3({ recolor: { kind: 'biLevel', threshold: 0.5 } })).toEqual([
      [255, 255, 255, 255],
      [255, 255, 255, 255],
      [0, 0, 0, 255],
    ]);
  });

  it('recolors a picture step by step', () => {
    const defs = new Map<string, string>();
    const { filter } = pictureEffects(
      {
        filters: [
          { kind: 'replace', color: solid('#FF8000') },
          { kind: 'overlay', color: solid('#808080'), blend: 'mult' },
          { kind: 'alpha', op: 'cut', value: 0.5 },
          { kind: 'nonsense' },
        ],
      } as never,
      defaultLight,
      defs,
      shown,
    );
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1"><defs>${[...defs.values()].join('')}</defs>` +
      `<g filter="${filter}"><path fill="#fff" d="M0 0h1v1H0Z"/>` +
      '<path fill="#000" fill-opacity=".2" d="M1 0h1v1H1Z"/></g></svg>';
    const px = [
      ...new Resvg(svg, { shapeRendering: 0 }).render().pixels.subarray(0, 8),
    ];
    expect(px[0]).toBeCloseTo(128, -1);
    expect(px[1]).toBeCloseTo(64, -1);
    expect(px.slice(2, 4)).toEqual([0, 255]);
    expect(px[7]).toBe(0);
  });

  it('lays paints over a picture, masks it by one and blurs it', () => {
    const stop = (pos: number, value: string, alpha = 1) => ({
      pos,
      color: { ...solid(value), alpha },
    });
    const gradient = (...stops: object[]) => ({
      ...solid('#808080'),
      paint: { kind: 'gradient', type: 'linear', angle: 0, stops },
    });
    /** A gray box of 40 by 10, moved and enlarged; pixels along its middle. */
    const row = (filter: object) => {
      const defs = new Map<string, string>();
      const box = { ...shown, w: 80, h: 5, unit: { x: 0.5, y: 2 } };
      const effects = pictureEffects(
        { filters: [filter] } as never,
        defaultLight,
        defs,
        box,
      );
      const rects =
        '<rect width="40" height="5" fill="#808080"/><rect x="40" width="40" height="5" fill="#fff"/>';
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><defs>${[...defs.values()].join('')}</defs>` +
        `<g transform="translate(10 10) scale(.5 2)"><g filter="${effects.filter}">${rects}</g></g></svg>`;
      const px = new Resvg(svg).render().pixels;
      return (x: number) => {
        const i = 4 * (15 * 60 + x);
        return [...px.subarray(i, i + 4)];
      };
    };
    const over = row({
      kind: 'overlay',
      blend: 'mult',
      color: gradient(stop(0, '#FF0000'), stop(1, '#0000FF')),
    });
    expect(over(11)[0]).toBeGreaterThan(115);
    expect(over(11)[2]).toBeLessThan(12);
    expect(over(48)[2]).toBeGreaterThan(235);
    expect(over(5)).toEqual([0, 0, 0, 0]);
    const mask = row({
      kind: 'alphaMod',
      by: [
        {
          kind: 'fill',
          color: gradient(stop(0, '#000000'), stop(1, '#000000', 0)),
        },
      ],
    });
    expect(mask(11)[3]).toBeGreaterThan(240);
    expect(mask(30)[3]).toBeCloseTo(125, -1);
    expect(mask(48)[3]).toBeLessThan(15);
    const soft = row({ kind: 'blur', radius: 4 });
    // Between the two at the seam, and opaque up to the edge.
    expect(soft(28)[0]).toBeGreaterThan(140);
    expect(soft(28)[0]).toBeLessThan(180);
    expect(soft(31)[0]).toBeGreaterThan(205);
    expect([soft(11), soft(48)].map((p) => p[3])).toEqual([255, 255]);
    expect(soft(48)[0]).toBeGreaterThan(245);
  });

  describe('3-D settings', () => {
    const scene = {
      camera: { preset: 'orthographicFront' },
      light: { rig: 'threePt', dir: 't' },
    };
    const bevel = { bevelTop: { w: 12, h: 12, preset: 'circle' } };
    const solidShape = (threeD: object) =>
      shape({ fill: solid('#4F81BD'), effects: { threeD } });

    it('lights a bevel and leaves a flat shape as it was', () => {
      const plain = draw(shape({ fill: solid('#4F81BD') }));
      expect(draw(solidShape({ scene }))).toBe(plain);
      const lit = draw(solidShape({ scene, shape: bevel }));
      expect(lit).toContain('mix-blend-mode');
      expect(lit).toContain('data:image/png;base64,');
    });

    it('turns a shape with its sides', () => {
      const turned = draw(
        solidShape({
          scene: { ...scene, camera: { preset: 'isometricLeftDown' } },
          shape: { depth: 30 },
        }),
      );
      expect(turned).toContain('matrix(');
      expect(turned).toContain('data:image/png;base64,');
    });

    it('draws the edges of a wireframe', () => {
      const wire = draw(
        solidShape({
          scene: { ...scene, camera: { preset: 'obliqueTopRight' } },
          shape: { material: 'legacyWireframe', depth: 30 },
        }),
      );
      expect(wire).toMatch(/fill="none" stroke="#000000" stroke-width="1"/);
      expect(wire).not.toContain('#4F81BD');
    });

    it('lights lines, and the cells of a table together', () => {
      const line = {
        id: 'c',
        type: 'connector',
        routing: 'straight',
        arrowheads: { end: { kind: 'triangle', size: 'lg' } },
        frame,
        start: { kind: 'free', x: 100, y: 90 },
        end: { kind: 'free', x: 400, y: 90 },
        stroke: { width: 10, color: solid('#ff0000') },
        effects: { threeD: { scene, shape: bevel } },
      };
      expect(draw(line)).toContain('mix-blend-mode:multiply');
      const cell = {
        body: { blocks: [] },
        style: { fill: solid('#4F81BD'), threeD: { scene, shape: bevel } },
      };
      const table = draw({
        id: 't',
        type: 'table',
        frame,
        data: {
          columnWidths: [100, 100],
          rows: [{ height: 100, cells: [cell, cell] }],
        },
      });
      expect(table.match(/mix-blend-mode:multiply/g)).toHaveLength(1);
    });

    it('lets text face the viewer in a turned group', () => {
      const group = (threeD?: object) =>
        draw({
          id: 'g',
          type: 'group',
          frame,
          data: {
            children: [
              {
                ...shape({
                  text: {
                    threeD,
                    blocks: [
                      {
                        id: 'b',
                        type: 'paragraph',
                        style: {},
                        inlines: [{ text: 'Hi', style: {} }],
                      },
                    ],
                  },
                }),
                id: 'x',
                frame: { x: 0, y: 0, w: 200, h: 100, rotation: 0 },
              },
            ],
            effects: {
              threeD: {
                scene: { ...scene, camera: { preset: 'isometricLeftDown' } },
              },
            },
          },
        });
      const own = /<g transform="translate\(0 0\)"><g transform/;
      expect(group()).not.toMatch(own);
      expect(group({ flat: { z: 0 } })).toMatch(own);
    });

    it('survives settings no file has', () => {
      const wild = { w: 1e300, h: NaN, preset: '__proto__' };
      for (const threeD of [
        7,
        { scene: 'x', shape: [] },
        { scene, shape: { bevelTop: wild, depth: 1e300, contour: -1 } },
        {
          scene: { ...scene, camera: { preset: 'constructor', fov: 1e9 } },
          shape: { depth: 1e9 },
        },
      ]) {
        expect(draw(solidShape(threeD as object))).not.toMatch(/NaN|Infinity/);
      }
    });

    it('works through a slide full of them, up to a bound', () => {
      const many = Array.from({ length: 200 }, (_, i) =>
        solidShape({
          scene,
          shape: { bevelTop: { w: 5 + i / 50, h: 9, preset: 'circle' } },
        }),
      );
      const maps = draw(...many).match(/data:image\/png/g) ?? [];
      expect(maps.length).toBeGreaterThan(0);
      expect(maps.length).toBeLessThan(200);
    });
  });

  it('reflects a shape, straight down or slanted', () => {
    const reflection = { opacity: 0.5, distance: 4, size: 0.5 };
    const fill = solid('#4F81BD');
    const down = draw(shape({ fill, effects: { reflection } }));
    expect(down).toMatch(/<mask /);
    const slanted = draw(
      shape({ fill, effects: { reflection: { ...reflection, skewX: 0.4 } } }),
    );
    expect(slanted).toMatch(/<mask /);
    expect(slanted).not.toBe(down);
  });

  it('draws the several lines of a cell border', () => {
    const line = { width: 9, color: '#ff0000', compound: 'double' };
    const cell = { body: { blocks: [] }, style: { border: { top: line } } };
    const svg = draw({
      id: 't',
      type: 'table',
      frame,
      data: { columnWidths: [200], rows: [{ height: 100, cells: [cell] }] },
    });
    expect(
      svg.match(/<line [^>]*stroke="#ff0000" stroke-width="3"/g),
    ).toHaveLength(2);
  });

  it('draws a background picture with its crop, tile and opacity', () => {
    const withImage = (img: object) =>
      renderPreviewSvg(
        'slides',
        {
          meta: { title: 'Deck', themeId: defaultLight.id },
          themes: [defaultLight],
          masters: [],
          layouts: [],
          slides: [
            {
              id: 's',
              layoutId: 'none',
              background: { image: { src: 'ok', ...img } },
              elements: [],
              notes: [],
            },
          ],
        } as unknown as SlidesDocument,
        { format: 'svg' },
        { images: { href: () => 'data:image/png;base64,AA' } },
      ).svg!;
    expect(withImage({ opacity: 0.5 })).toMatch(/<use [^>]*opacity="0.5"/);
    expect(withImage({ tile: { w: 64, h: 32, x: 0, y: 0 } })).toContain(
      'width="64" height="32">',
    );
    assertWellFormed(withImage({ crop: { x: 0.5, y: 0, w: 0.5, h: 1 } }));
  });

  it('outlines a placeholder without cutting its label', () => {
    const svg = draw(
      image({
        src: 'missing',
        clip: { kind: 'ellipse' },
        stroke: { width: 5, color: '#00ff00' },
      }),
    );
    expect(svg).not.toContain('<g clip-path="url(#d');
    expect(svg).toContain('stroke="#00ff00"');
  });

  it('draws cell paints and diagonals', () => {
    const cell = {
      body: { blocks: [] },
      style: {
        fill: gradient,
        border: {
          tlToBr: { width: 2, color: '#ff0000' },
          blToTr: { width: 3, color: pattern },
        },
      },
    };
    const svg = draw({
      id: 't',
      type: 'table',
      frame,
      data: { columnWidths: [200], rows: [{ height: 100, cells: [cell] }] },
    });
    expect(svg).toMatch(/<rect x="0" y="0" width="200" height="100" fill="url/);
    expect(svg).toContain(
      '<line x1="0" y1="0" x2="200" y2="100" stroke="#ff0000" stroke-width="2"/>',
    );
    expect(svg).toMatch(
      /<line x1="0" y1="100" x2="200" y2="0" stroke="url\(#\w+\)" stroke-width="3"\/>/,
    );
  });

  const path = (type: string, extra: object = {}) => ({
    ...gradient,
    paint: {
      ...gradient.paint,
      type,
      center: { x: 0.5, y: 0.5 },
      stops: gradient.paint.stops.map((s) => ({
        ...s,
        color: solid('#112233'),
      })),
      ...extra,
    },
  });

  it('paints a radial gradient out to the corners', () => {
    const svg = draw(
      shape({
        fill: path('radial'),
        stroke: { width: 2, color: path('radial') },
      }),
    );
    expect(svg).toMatch(
      /<radialGradient id="\w+" gradientUnits="userSpaceOnUse" cx="100" cy="50" r="111.8\d*">/,
    );
    expect(svg).toMatch(/fill="url[^>]*stroke="url/);
  });

  it('paints a rectangular gradient from four sides', () => {
    const svg = draw(shape({ fill: path('rect') }));
    const pattern = /<pattern (?:(?!<\/pattern>).)*<\/pattern>/.exec(svg)![0];
    expect(pattern.match(/fill="url\(#/g)).toHaveLength(4);
    // With the focus in a corner two sides have nothing to paint.
    const corner = draw(
      shape({ fill: path('rect', { center: { x: 1, y: 1 } }) }),
    );
    const cut = /<pattern (?:(?!<\/pattern>).)*<\/pattern>/.exec(corner)![0];
    expect(cut.match(/fill="url\(#/g)).toHaveLength(2);
  });

  it('follows the outline of a shape, and stays rectangular on a rectangle', () => {
    const ellipse = draw(shape({ kind: 'ellipse', fill: path('shape') }));
    // One copy per step on a common outline, coloured by a filter.
    expect(ellipse.match(/<use href="#d\w+"/g)).toHaveLength(64);
    expect(ellipse).toMatch(/<pattern [^>]*><g filter="url\(#d\w+\)">/);
    expect(ellipse).not.toMatch(/NaN|undefined/);
    const box = draw(shape({ fill: path('shape') }));
    expect(box).toBe(draw(shape({ fill: path('rect') })));
  });

  it('draws the notch of a stealth head', () => {
    const svg = draw({
      id: 'c',
      type: 'connector',
      routing: 'straight',
      arrowheads: {
        end: { kind: 'triangle', stealth: true, size: 'lg', width: 'lg' },
      },
      frame,
      start: { kind: 'free', x: 100, y: 90 },
      end: { kind: 'free', x: 400, y: 90 },
      stroke: { width: 10, color: solid('#ff0000') },
    });
    expect(svg).toContain('d="M400 90L350 115L370 90L350 65Z"');
  });

  it('dashes table borders', () => {
    const cell = {
      body: { blocks: [] },
      style: {
        border: { top: { width: 2, color: '#ff0000', dash: 'sysDash' } },
      },
    };
    const svg = draw({
      id: 't',
      type: 'table',
      frame,
      data: { columnWidths: [200], rows: [{ height: 100, cells: [cell] }] },
    });
    expect(svg).toMatch(
      /stroke="#ff0000" stroke-width="2" stroke-dasharray="6 2"/,
    );
  });

  it('sizes imported line ends by the line and cuts the line under them', () => {
    const svg = draw({
      id: 'c',
      type: 'connector',
      routing: 'straight',
      arrowheads: { end: { kind: 'triangle', size: 'lg', width: 'sm' } },
      frame,
      start: { kind: 'free', x: 100, y: 90 },
      end: { kind: 'free', x: 400, y: 90 },
      stroke: { width: 10, color: solid('#ff0000') },
    });
    expect(svg).toContain('d="M400 90L350 100L350 80Z"');
    expect(svg).toMatch(/<g clip-path="url\(#d\w+\)"><path d="M100 90L400 90"/);
    expect(svg).toContain('clip-rule="evenodd"');
  });

  const black = { color: solid('#000000'), opacity: 0.5, angle: 0 };
  const imported = { ...black, distance: 10, blur: 8, rotWithShape: true };

  it('draws imported effects as filters and leaves the others out', () => {
    const fill = solid('#ff0000');
    const app = { shadow: { ...black, distance: 10, blur: 8 } };
    expect(draw(shape({ kind: 'rect', fill, effects: app }))).not.toContain(
      '<filter',
    );
    const effects = {
      shadow: { ...imported, scaleY: -0.5, skewX: 0.3 },
      glow: { ...black, radius: 6 },
      innerShadow: { ...black, distance: 3, blur: 3 },
      softEdge: { radius: 5 },
    };
    const svg = draw(shape({ kind: 'rect', fill, effects }));
    assertWellFormed(svg);
    expect(resvgParses(svg)).not.toBe(false);
    expect(svg.match(/<filter /g)).toHaveLength(3);
    // Painted once, referred to by each effect.
    expect(svg.match(/fill="#ff0000"/g)).toHaveLength(1);
  });

  it('survives junk effects, lines and freeform parts', () => {
    const junk = { shadow: 1, glow: { color: 'x"><script>', radius: '9' } };
    const effects = { ...junk, softEdge: { radius: 1e99 }, innerShadow: [] };
    const stroke = {
      width: 4,
      color: solid('#00ff00'),
      dash: 'custom',
      dashes: 'x',
      compound: '"/>',
      align: 7,
    };
    const path = { commands: [], parts: [{ count: 1e9 }], textRect: 'x' };
    const svg = draw(shape({ kind: 'freeform', path, stroke, effects }));
    assertWellFormed(svg);
    expect(svg).not.toContain('script');
  });

  it('draws the effects of the outermost of nested groups', () => {
    let el: Record<string, unknown> = shape({
      kind: 'rect',
      fill: solid('#ff0000'),
    });
    for (let i = 0; i < 30; i++) {
      el = {
        id: `g${i}`,
        type: 'group',
        frame,
        data: { children: [el], refSize: frame, effects: { shadow: imported } },
      };
    }
    const svg = draw(el);
    expect(svg.length).toBeLessThan(10_000);
    expect(svg.match(/<filter /g)).toHaveLength(1);
  });

  it('cuts the gaps of a compound line with a mask', () => {
    const stroke = { width: 9, color: solid('#00ff00'), compound: 'double' };
    const svg = draw(shape({ kind: 'rect', stroke }));
    expect(svg).toMatch(/<mask [^>]*maskUnits="userSpaceOnUse"/);
    expect(svg).toMatch(/stroke="#000000" stroke-width="3"/);
    expect(resvgParses(svg)).not.toBe(false);
  });

  it('stops at what the rasterizer can take', () => {
    const large = { x: 0, y: 0, w: 1900, h: 1000, rotation: 0 };
    const all = (data: object) =>
      Array.from({ length: 300 }, (_, i) => ({
        ...shape({ kind: 'rect', fill: solid('#ff0000'), ...data }),
        id: `s${i}`,
        frame: large,
      }));
    const effects = {
      glow: { ...black, radius: 300 },
      softEdge: { radius: 100 },
    };
    const glowing = draw(...all({ effects }));
    expect(glowing.match(/<filter /g)!.length).toBeLessThanOrEqual(6);
    expect(glowing.match(/fill="#ff0000"/g)).toHaveLength(300);
    const stroke = { width: 9, color: solid('#00ff00'), compound: 'double' };
    const lined = draw(...all({ stroke }));
    expect(lined.match(/<mask /g)!.length).toBeLessThanOrEqual(43);
    expect(lined.match(/stroke="#00ff00"/g)).toHaveLength(300);
  });

  const connector = (extra: Record<string, unknown>) => ({
    id: 'c',
    type: 'connector',
    routing: 'straight',
    arrowheads: { end: { kind: 'triangle', size: 'md', width: 'md' } },
    frame,
    start: { kind: 'free', x: 100, y: 90 },
    end: { kind: 'free', x: 400, y: 90 },
    stroke: { width: 10, color: solid('#ff0000') },
    ...extra,
  });

  it('cuts the gaps of a compound connector, not of its head', () => {
    const stroke = {
      width: 10,
      color: solid('#ff0000'),
      compound: 'thickThin',
    };
    const svg = draw(connector({ stroke }));
    // The gap lies below the middle of a line that runs to the right.
    expect(svg).toMatch(/d="M90 92L410 92"[^>]*stroke="#000000"/);
    expect(svg).toMatch(/d="M100 90L400 90"[^>]*mask="url/);
    expect(svg).toMatch(/<path d="M400 90L[^>]*fill="#ff0000"\/>/);
    expect(resvgParses(svg)).not.toBe(false);
  });

  it('draws the effects of a level connector, whatever else is stored', () => {
    const svg = draw(connector({ effects: { shadow: imported } }));
    expect(svg.match(/<filter /g)).toHaveLength(1);
    // Head and half the line's width included: a box of no height has no filter.
    expect(svg).toMatch(/<filter [^>]*height="[1-9]/);
    expect(resvgParses(svg)).not.toBe(false);
    for (const effects of [1, 'x', [], { shadow: 1, glow: { radius: '9' } }]) {
      const junk = draw(connector({ effects }));
      expect(junk).toContain('M100 90L400 90');
      expect(junk).not.toContain('<filter');
    }
  });

  it('dashes a line by its custom lengths', () => {
    const line = { width: 2, color: solid('#00ff00') };
    const stroke = { ...line, dash: 'custom', dashes: [8, 3] };
    expect(draw(shape({ kind: 'rect', stroke }))).toContain(
      'stroke-dasharray="16 6"',
    );
  });

  it('draws the parts of a freeform, and the ends of an arc', () => {
    const line = [
      { c: 'M', x: 0, y: 0 },
      { c: 'L', x: 1, y: 1 },
    ];
    const stroke = { width: 4, color: solid('#00ff00') };
    const path = {
      commands: [...line, ...line],
      rule: 'evenodd',
      parts: [
        { count: 2, stroke: false },
        { count: 2, fill: 'none' },
      ],
    };
    const fill = solid('#ff0000');
    const svg = draw(shape({ kind: 'freeform', path, fill, stroke }));
    expect(svg).toMatch(/fill="#ff0000" fill-rule="evenodd" stroke="none"/);
    expect(svg).toMatch(/fill="none" stroke="#00ff00"/);
    const arrowheads = { end: { kind: 'triangle', size: 'md' } };
    const arc = draw(shape({ kind: 'arc', stroke, arrowheads }));
    expect(arc).toMatch(/Z" fill="#00ff00"/);
  });

  it('draws the line ends of a freeform', () => {
    const svg = draw(
      shape({
        kind: 'freeform',
        path: {
          commands: [
            { c: 'M', x: 0, y: 0.5 },
            { c: 'L', x: 1, y: 0.5 },
          ],
        },
        arrowheads: { end: { kind: 'circle', size: 'md', width: 'md' } },
        stroke: { width: 10, color: solid('#ff0000') },
      }),
    );
    expect(svg).toMatch(/<path d="M215 50L[^"]*Z" fill="#ff0000"\/>/);
  });
});
