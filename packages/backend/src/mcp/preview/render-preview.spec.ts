import type { Block } from '@wafflebase/docs';
import type { Element, SlidesDocument } from '@wafflebase/slides';
import { defaultLight, savedAutofit as fitted } from '@wafflebase/slides';
import {
  imageSources,
  renderPreview,
  renderPreviewSvg,
  PreviewTargetError,
} from './render-preview';
import { MAX_SCENE_ELEMENTS } from './scene';
import { MAX_DOCS_LAYOUT_BLOCKS, MAX_DOCS_LAYOUT_CHARS } from './targets';
import { shapeLayers } from './path';
import type { Rasterizer } from './rasterizer';

function para(text: string, extra: Partial<Block> = {}): Block {
  return {
    id: `b-${text.slice(0, 6)}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'paragraph',
    inlines: [{ text, style: { fontSize: 24 } }],
    style: {} as Block['style'],
    ...extra,
  };
}

function frame(x: number, y: number, w: number, h: number) {
  return { x, y, w, h, rotation: 0 };
}

function deck(elements: Element[][]): SlidesDocument {
  return {
    meta: { title: 'Deck', themeId: defaultLight.id },
    themes: [defaultLight],
    masters: [],
    layouts: [],
    slides: elements.map((els, i) => ({
      id: `s${i + 1}`,
      layoutId: 'none',
      background: { fill: { kind: 'srgb', value: '#FAFAF7' } },
      elements: els,
      notes: [],
    })),
  } as unknown as SlidesDocument;
}

const title: Element = {
  id: 'title',
  type: 'text',
  frame: frame(120, 80, 1680, 160),
  data: { blocks: [para('분기 실적 요약 Q3 results')] },
} as Element;

const card: Element = {
  id: 'card',
  type: 'shape',
  frame: frame(120, 320, 600, 300),
  data: {
    kind: 'roundRect',
    fill: { kind: 'srgb', value: '#1F3A5F' },
    text: { blocks: [para('매출 +12%')] },
  },
} as Element;

const picture: Element = {
  id: 'pic',
  type: 'image',
  frame: frame(900, 320, 800, 450),
  data: { src: '/api/v1/workspaces/ws-1/images/x.png', alt: 'growth chart' },
} as Element;

const grid: Element = {
  id: 'tbl',
  type: 'table',
  frame: frame(120, 700, 1200, 200),
  data: {
    columnWidths: [600, 600],
    rows: [
      {
        height: 60,
        cells: [
          { body: { blocks: [para('Region')] }, style: {} },
          { body: { blocks: [para('Revenue')] }, style: {} },
        ],
      },
      {
        height: 60,
        cells: [
          { body: { blocks: [para('서울')] }, style: {} },
          { body: { blocks: [para('₩1.2B')] }, style: {} },
        ],
      },
    ],
  },
} as unknown as Element;

const svgOnly = { now: new Date('2026-12-22T00:00:00Z') };

describe('render_preview SVG renderer', () => {
  describe('slides', () => {
    const doc = deck([[title, card, picture, grid], []]);

    it('gives a row of empty paragraphs the height of a line, as the canvas does', () => {
      const below = (blocks: Block[]) => {
        const table = {
          ...grid,
          data: {
            columnWidths: [600],
            rows: [
              { height: 1, cells: [{ body: { blocks }, style: {} }] },
              {
                height: 60,
                cells: [{ body: { blocks: [para('Below')] }, style: {} }],
              },
            ],
          },
        } as unknown as Element;
        const { svg } = renderPreviewSvg(
          'slides',
          deck([[table]]),
          { format: 'svg' },
          svgOnly,
        );
        // The cell's own offset; its text is placed within.
        const at = svg!.lastIndexOf(
          '<g transform="translate(',
          svg!.indexOf('Below'),
        );
        return Number(/translate\([\d.]+ ([\d.]+)\)/.exec(svg!.slice(at))![1]);
      };
      expect(below([para('')])).toBeCloseTo(below([para(' ')]), 1);
      expect(below([para('')])).toBeGreaterThan(below([]) + 10);
    });

    it("draws the layout's decoration behind the slide's elements", () => {
      const decorated = deck([[title]]);
      decorated.layouts = [
        {
          id: 'none',
          masterId: 'm',
          name: 'Branded',
          placeholders: [],
          staticElements: [
            {
              ...card,
              data: { kind: 'rect', fill: { kind: 'srgb', value: '#C0FFEE' } },
            } as Element,
          ],
        },
      ];
      const svg = renderPreviewSvg(
        'slides',
        decorated,
        { format: 'svg' },
        svgOnly,
      ).svg!;
      const bar = svg.toUpperCase().indexOf('#C0FFEE');
      expect(bar).toBeGreaterThan(-1);
      expect(svg.indexOf('results')).toBeGreaterThan(bar);
    });

    it('renders a slide at the requested width with real geometry and text', () => {
      const out = renderPreviewSvg(
        'slides',
        doc,
        { format: 'svg', slide: '1' },
        svgOnly,
      );
      expect(out.format).toBe('svg');
      expect(out.width).toBe(1280);
      expect(out.height).toBe(720);
      expect(out.label).toBe('slide 1 of 2 (id s1)');
      const svg = out.svg!;
      expect(svg).toContain('viewBox="0 0 1920 1080"');
      expect(svg).toContain('fill="#fafaf7"'); // background
      expect(svg).toContain('분기 실적 요약');
      expect(svg).toContain('매출 +12%');
      expect(svg).toContain('서울');
      // The round rect comes from the slides path builders (arcs/curves), not a plain rect.
      expect(svg).toMatch(/<path[^>]*fill="#1f3a5f"/);
      // Text on the dark card is light.
      expect(svg).toMatch(/fill="#ffffff"[^>]*>매출/);
      // Image without fetchable bytes is a labelled placeholder.
      expect(svg).toContain('image: growth chart');
      expect(out.notes.join(' ')).toMatch(/placeholder/);
      expect(out.target).toMatchObject({
        kind: 'slide',
        slide: 1,
        slideCount: 2,
      });
    });

    it('selects a slide by id and reports a missing one', () => {
      expect(
        renderPreviewSvg('slides', doc, { format: 'svg', slide: 's2' }, svgOnly)
          .label,
      ).toBe('slide 2 of 2 (id s2)');
      expect(() =>
        renderPreviewSvg('slides', doc, { format: 'svg', slide: '9' }, svgOnly),
      ).toThrow(PreviewTargetError);
    });

    it('wraps long text onto several lines inside its box', () => {
      const long: Element = {
        ...title,
        id: 'long',
        frame: frame(100, 100, 400, 600),
        data: {
          blocks: [
            para(
              'one two three four five six seven eight nine ten eleven twelve',
            ),
          ],
        },
      } as Element;
      const svg = renderPreviewSvg(
        'slides',
        deck([[long]]),
        { format: 'svg' },
        svgOnly,
      ).svg!;
      expect((svg.match(/<text /g) ?? []).length).toBeGreaterThan(1);
    });

    it('turns vertical text and keeps non-wrapping text on one line', () => {
      const side: Element = {
        ...title,
        frame: frame(100, 100, 60, 800),
        data: { blocks: [para('one two three four')], direction: 'vert270' },
      } as Element;
      const nowrap: Element = {
        ...title,
        frame: frame(300, 100, 60, 100),
        data: { blocks: [para('one two three four')], wrap: 'none' },
      } as Element;
      const svg = renderPreviewSvg(
        'slides',
        deck([[side, nowrap]]),
        { format: 'svg' },
        svgOnly,
      ).svg!;
      expect(svg).toContain('rotate(-90 30 400)');
      expect((svg.match(/<text /g) ?? []).length).toBe(2);
    });

    it('stands East-Asian glyphs up and draws capitals', () => {
      const text = (inline: object, extra: object = {}): Element =>
        ({
          ...title,
          frame: frame(100, 100, 60, 800),
          data: { blocks: [{ ...para(''), inlines: [inline] }], ...extra },
        }) as Element;
      const svg = (el: Element) =>
        renderPreviewSvg('slides', deck([[el]]), { format: 'svg' }, svgOnly)
          .svg!;
      const vertical = svg(
        text({ text: '한글ab', style: {} }, { direction: 'eaVert' }),
      );
      expect(
        vertical.match(/rotate\(-90\)[^>]*><tspan [^>]*>[한글]</g),
      ).toHaveLength(2);
      expect(vertical).toContain('>ab<');
      const caps = svg(text({ text: 'Aß', style: { caps: 'small' } }));
      expect(caps).toMatch(/>A<\/tspan><tspan [^>]*>SS</);
    });

    it('paints text effects, gradient text and live slide numbers', () => {
      const run = (text: string, style: object): Element =>
        ({
          ...title,
          frame: frame(100, 100, 600, 100),
          data: { blocks: [{ ...para(''), inlines: [{ text, style }] }] },
        }) as Element;
      const svg = (el: Element) =>
        renderPreviewSvg(
          'slides',
          deck([[], [el]]),
          { format: 'svg', slide: '2' },
          svgOnly,
        ).svg!;
      const red = { kind: 'srgb', value: '#ff0000' };
      const blue = { kind: 'srgb', value: '#0000ff' };
      const outlined = svg(
        run('Hi', {
          textEffects: {
            hollow: true,
            outline: { color: red, width: 3 },
            shadow: { color: blue, blur: 3, dx: 3, dy: 0 },
          },
        }),
      );
      expect(outlined).toMatch(/fill="none" stroke="#ff0000" stroke-width="4"/);
      const imported = {
        ...deck([
          [],
          [run('Hi', { textEffects: { outline: { color: red, width: 3 } } })],
        ]),
        meta: { title: '', pxPerPt: 8 / 3 },
      };
      const scaled = renderPreviewSvg(
        'slides',
        imported as never,
        { format: 'svg', slide: '2' },
        svgOnly,
      );
      expect(scaled.svg).toMatch(/stroke="#ff0000" stroke-width="8"/);
      expect(outlined).toMatch(
        /<g transform="translate\(4 0\)" filter="url\(#/,
      );
      const stops = [red, blue].map((color, pos) => ({ pos, color }));
      const gradient = svg(
        run('Hi', {
          color: {
            ...red,
            paint: { kind: 'gradient', type: 'linear', angle: 0, stops },
          },
        }),
      );
      expect(gradient).toMatch(/<tspan [^>]*fill="url\(#d/);
      expect(svg(run('9', { field: { type: 'slidenum' } }))).toContain('>2<');
    });

    describe('text formatting of a PPTX import', () => {
      const RED = { kind: 'srgb', value: '#ff0000' };
      const box = (inlines: object[], body: object = {}): Element =>
        ({
          ...title,
          frame: frame(100, 100, 1200, 300),
          data: { blocks: [{ ...para(''), inlines }], ...body },
        }) as Element;
      const svg = (...els: Element[]) => draw(els);
      const draw = (els: Element[], images?: { href: () => string }) =>
        renderPreviewSvg(
          'slides',
          deck([els]),
          { format: 'svg', slide: '1' },
          { ...svgOnly, ...(images && { images }) },
        ).svg!;
      const one = (style: object, body?: object) =>
        svg(box([{ text: 'Word gy', style }], body));

      it('mirrors a reflection and shades an inner shadow', () => {
        const mirrored = one({
          textEffects: { reflection: { opacity: 0.5, size: 1, distance: 3 } },
        });
        expect(mirrored).toMatch(
          /<g mask="url\(#d\w+\)"><g transform="matrix\(1 0 0 -1 0 /,
        );
        expect(mirrored.match(/>Word gy</g)).toHaveLength(2);
        const shaded = one({
          textEffects: { innerShadow: { color: RED, blur: 3, dx: 2, dy: 2 } },
        });
        expect(shaded).toContain('operator="atop"');
        expect(shaded.match(/>Word gy</g)).toHaveLength(1);
      });

      it('keeps text PowerPoint fitted at its stored size', () => {
        const long = 'word '.repeat(400);
        const savedAutofit = (text: string) =>
          fitted(
            [{ ...para(''), inlines: [{ text, style: { fontSize: 40 } }] }],
            { w: 1200, h: 300 },
            0.25,
          );
        const size = (body: object) =>
          /font-size="([\d.]+)"/.exec(
            svg(box([{ text: long, style: { fontSize: 40 } }], body)),
          )![1];
        const full = size({ autofit: 'none' });
        const saved = { autofit: 'shrink', autofitSaved: savedAutofit(long) };
        expect(size(saved)).toBe(full);
        expect(size({ autofit: 'shrink' })).not.toBe(full);
      });

      it('fills text with a picture, and asks for it', () => {
        const el = box([
          {
            text: 'Hi',
            style: {
              color: { ...RED, paint: { kind: 'picture', src: '/p.png' } },
            },
          },
        ]);
        expect(
          imageSources('slides', deck([[el]]), { format: 'svg', slide: '1' }),
        ).toEqual(['/p.png']);
        expect(draw([el], { href: () => 'data:image/png;base64,AA' })).toMatch(
          /<tspan [^>]*fill="url\(#d/,
        );
        expect(svg(el)).toMatch(/<tspan [^>]*fill="#ff0000"/);
      });

      it('draws an underline of any kind under text kept to its width', () => {
        const dotted = one({
          underline: true,
          underlineStyle: 'dotted',
          underlineKind: 'dottedHeavy',
          underlineColor: RED,
        });
        expect(dotted).toContain('lengthAdjust="spacingAndGlyphs"');
        expect(dotted).toMatch(
          /<path [^>]*stroke="#ff0000"[^>]*stroke-dasharray=/,
        );
        expect(dotted).not.toContain('text-decoration');
        expect(one({ underline: true })).toContain(
          'text-decoration="underline"',
        );
      });

      it('raises text by the share it states', () => {
        // 0.5 em of 11pt.
        expect(one({ superscript: true, baselineShift: 0.5 })).toContain(
          'baseline-shift="7.33"',
        );
        expect(one({ superscript: true })).toContain('baseline-shift="super"');
      });

      it('bends text over a mesh, or turns its glyphs on a path', () => {
        const wave = one({}, { warp: { preset: 'textWave1' } });
        expect(wave.match(/<use href="#warp0"\/>/g)!.length).toBeGreaterThan(
          50,
        );
        const arch = one({}, { warp: { preset: 'textArchUp' } });
        expect(arch.match(/text-anchor="middle"/g)).toHaveLength(6);
        expect(one({}, { warp: { preset: 'toString' } })).toBe(one({}));
      });

      it('leaves WordArt flat once the scene has had enough', () => {
        const text = 'many words '.repeat(200);
        for (const preset of ['textWave1', 'textArchUp']) {
          const many = svg(
            ...Array.from({ length: 20 }, () =>
              box([{ text, style: {} }], { warp: { preset } }),
            ),
          );
          expect(many.length).toBeLessThan(1_000_000);
          expect(many).toContain('many');
        }
      });

      it('does not draw waves too fine to see', () => {
        const waves = svg(
          box([
            {
              text: 'word '.repeat(300),
              style: {
                fontSize: 6,
                underline: true,
                underlineStyle: 'wavy',
                underlineKind: 'wavyDbl',
                underlineWidth: 0.001,
              },
            },
          ]),
        );
        expect(waves.length).toBeLessThan(1_000_000);
      });

      it('copies a line once per distinct effect', () => {
        const shadow = { color: RED, blur: 1, dx: 1, dy: 1 };
        const same = svg(
          box(
            ['a', 'b', 'c'].map((text) => ({
              text,
              style: { textEffects: { shadow: { ...shadow } } },
            })),
          ),
        );
        expect(same.match(/>b</g)).toHaveLength(2);
      });

      it('stops adding effects where they would pile up', () => {
        const runs = (effects: (i: number) => object) =>
          Array.from({ length: 1000 }, (_, i) => ({
            text: 'x',
            style: { fontSize: 1, textEffects: effects(i) },
          }));
        const cast = (i: number) => ({
          color: RED,
          blur: 1,
          dx: 1 + i / 100,
          dy: 1,
        });
        const plain = svg(
          box(
            runs(() => ({})),
            { autofit: 'none' },
          ),
        ).length;
        const looks: Array<(i: number) => object> = [
          (i) => ({
            shadow: cast(i),
            glow: { color: RED, radius: 1 + i / 100 },
          }),
          (i) => ({ innerShadow: cast(i) }),
          (i) => ({ reflection: { opacity: 0.5, size: 1, distance: i / 100 } }),
        ];
        for (const effects of looks) {
          const all = svg(box(runs(effects)));
          expect(all.length).toBeLessThan(3 * plain + 1_500_000);
          // The text itself is all there.
          expect(all.match(/>x</g)!.length).toBeGreaterThanOrEqual(1000);
          const bent = svg(
            box(runs(effects), { warp: { preset: 'textWave1' } }),
          );
          expect(bent.length).toBeLessThan(3 * plain + 1_500_000);
        }
      });
    });

    it('embeds fetched images and lists the sources it needs', () => {
      expect(
        imageSources('slides', doc, { format: 'svg', slide: '1' }),
      ).toEqual(['/api/v1/workspaces/ws-1/images/x.png']);
      const svg = renderPreviewSvg(
        'slides',
        doc,
        { format: 'svg', slide: '1' },
        {
          ...svgOnly,
          images: { href: () => 'data:image/png;base64,AAAA' },
        },
      ).svg!;
      expect(svg).toContain('href="data:image/png;base64,AAAA"');
      expect(svg).not.toContain('image: growth chart');
    });

    it('asks for the picture behind a picture', () => {
      const el = {
        id: 'i',
        type: 'image',
        frame: frame(0, 0, 200, 100),
        data: {
          src: '/over.png',
          fill: {
            kind: 'srgb',
            value: '#a6a6a6',
            paint: { kind: 'picture', src: '/under.png' },
          },
        },
      } as unknown as Element;
      expect(
        imageSources('slides', deck([[el]]), { format: 'svg', slide: '1' }),
      ).toEqual(['/over.png', '/under.png']);
    });

    describe('charts', () => {
      const chart = (data: object, id = 'ch') =>
        ({
          id,
          type: 'chart',
          frame: frame(100, 100, 800, 500),
          data: {
            kind: 'column',
            categories: ['Q1', 'Q2 & <3'],
            series: [
              {
                name: 'Sales',
                values: [4, -2],
                color: { kind: 'srgb', value: '#C00000' },
              },
            ],
            ...data,
          },
        }) as unknown as Element;
      const format = JSON.stringify({
        plots: [
          { type: 'bar', labels: { value: true }, series: [{ index: 0 }] },
        ],
        axes: [
          {
            category: { type: 'category', text: { rotation: -45 } },
            value: { type: 'value', numberFormat: '"$"0' },
          },
        ],
      });

      it('draws one that says how it looks', () => {
        const { svg, notes } = renderPreviewSvg(
          'slides',
          deck([[chart({ format })]]),
          { format: 'svg' },
          svgOnly,
        );
        expect(svg!.match(/fill="#c00000"/gi)).toHaveLength(2);
        expect(svg).toContain('>$4</text>');
        expect(svg).toContain('Q2 &amp; &lt;3');
        expect(svg).toMatch(/<text [^>]*rotate\(-45/);
        expect(notes.join(' ')).not.toContain('chart');
      });

      it('draws a placeholder for one that does not, and for broken ones', () => {
        const { notes } = renderPreviewSvg(
          'slides',
          deck([[chart({}), chart({ format: '{' }, 'b')]]),
          { format: 'svg' },
          svgOnly,
        );
        expect(notes.join(' ')).toContain('2 chart(s) drawn as placeholders');
      });

      it.each([
        [{ type: 'line', stock: true, highLowLines: {}, upDownBars: {} }],
        [{ type: 'bar', solid: true }],
        [{ type: 'pie', solid: true }],
        [{ type: 'surface', solid: true }],
        [{ type: 'waterfall' }],
        [{ type: 'treemap' }],
        [{ type: 'boxWhisker' }],
        [{ type: 'histogram', pareto: {} }],
      ])('draws %j', (plot) => {
        const own = JSON.stringify({
          plots: [{ ...plot, series: [{ index: 0 }] }],
          axes: [{ category: { type: 'category' }, value: { type: 'value' } }],
        });
        const { svg, notes } = renderPreviewSvg(
          'slides',
          deck([[chart({ format: own })]]),
          { format: 'svg' },
          svgOnly,
        );
        expect(svg).toContain('<path');
        expect(svg).not.toMatch(/NaN|Infinity|undefined/);
        expect(notes.join(' ')).not.toContain('chart');
      });

      it.each([false, true])(
        'shows the picture a chart is filled with, solid: %s',
        (solid) => {
          const own = JSON.stringify({
            plots: [
              {
                type: 'bar',
                solid,
                series: [
                  {
                    index: 0,
                    fill: {
                      kind: 'srgb',
                      value: '#336699',
                      paint: { kind: 'picture', at: 0 },
                    },
                  },
                ],
              },
            ],
            axes: [
              { category: { type: 'category' }, value: { type: 'value' } },
            ],
          });
          const src = '/api/v1/workspaces/ws-1/images/x.png';
          const draw = (href: () => string | undefined) =>
            renderPreviewSvg(
              'slides',
              deck([[chart({ format: own, pictures: [{ src }] })]]),
              { format: 'svg' },
              { ...svgOnly, images: { href } },
            ).svg!;
          const svg = draw(() => 'data:image/png;base64,AAAA');
          expect(svg).toContain('data:image/png;base64,AAAA');
          expect(svg).not.toMatch(/NaN|undefined/);
          expect(/matrix\(/.test(svg)).toBe(solid);
          expect(draw(() => undefined)).toMatch(/#336699/i);
        },
      );

      it('stops drawing charts past a number of marks', () => {
        const values = new Array(15_000).fill(1);
        const big = (id: string) =>
          chart({ format, categories: [], series: [{ values }] }, id);
        const { svg, notes } = renderPreviewSvg(
          'slides',
          deck([[big('a'), big('b')]]),
          { format: 'svg' },
          svgOnly,
        );
        expect(notes.join(' ')).toContain('1 chart(s) drawn as placeholders');
        expect(svg!.length).toBeLessThan(10_000_000);
      });
    });

    it('rasterizes through the injected rasterizer', async () => {
      const raster: Rasterizer = {
        fonts: [],
        toPng: (svg) => Promise.resolve(Buffer.from(`PNG:${svg.length}`)),
      };
      const out = await renderPreview(
        'slides',
        doc,
        { format: 'png', width: 640 },
        {
          rasterizer: raster,
        },
      );
      expect(out.format).toBe('png');
      expect(out.mimeType).toBe('image/png');
      expect(Buffer.from(out.data!, 'base64').toString()).toMatch(/^PNG:\d+$/);
      expect(out.width).toBe(640);
      expect(out.height).toBe(360);
    });

    it('falls back to SVG with a note when no rasterizer is installed', async () => {
      const out = await renderPreview(
        'slides',
        doc,
        { format: 'png' },
        { ...svgOnly, rasterizer: null },
      );
      expect(out.format).toBe('svg');
      expect(out.notes.join(' ')).toMatch(/rasterizer is not installed/);
    });

    it('survives malformed elements', () => {
      const junk = [
        { id: 'x', type: 'shape' },
        null,
        { id: 'y' },
      ] as unknown as Element[];
      const out = renderPreviewSvg(
        'slides',
        deck([[...junk, title]]),
        { format: 'svg' },
        svgOnly,
      );
      expect(out.svg).toContain('분기 실적 요약');
    });
  });

  describe('board', () => {
    const sticky = (id: string, x: number, y: number, text: string): Element =>
      ({
        id,
        type: 'shape',
        frame: frame(x, y, 200, 200),
        data: {
          kind: 'rect',
          fill: { kind: 'srgb', value: '#FFE08A' },
          text: { blocks: [para(text)] },
        },
      }) as Element;
    const board = {
      elements: [
        sticky('a', 0, 0, '아이디어'),
        sticky('b', 400, 0, 'Plan'),
        {
          id: 'c',
          type: 'connector',
          routing: 'straight',
          start: { kind: 'attached', elementId: 'a', siteIndex: 1 },
          end: { kind: 'attached', elementId: 'b', siteIndex: 3 },
          arrowheads: { end: { kind: 'triangle', size: 'md' } },
          frame: frame(0, 0, 0, 0),
        } as unknown as Element,
      ],
    };

    it('frames every element when no region is given', () => {
      const out = renderPreviewSvg('board', board, { format: 'svg' }, svgOnly);
      expect(out.target).toMatchObject({
        kind: 'board',
        region: { x: -48, y: -48, width: 696, height: 296 },
        elementCount: 3,
      });
      expect(out.svg).toContain('아이디어');
      expect(out.svg).toContain('viewBox="-48 -48 696 296"');
      // connector line + arrowhead
      expect((out.svg!.match(/<path /g) ?? []).length).toBeGreaterThanOrEqual(
        4,
      );
    });

    it('zooms into a region', () => {
      const out = renderPreviewSvg(
        'board',
        board,
        {
          format: 'svg',
          region: { x: 350, y: -50, w: 300, h: 300 },
          width: 600,
        },
        svgOnly,
      );
      expect(out.svg).toContain('viewBox="350 -50 300 300"');
      expect(out.width).toBe(600);
      expect(out.height).toBe(600);
    });

    it('renders an empty board', () => {
      const out = renderPreviewSvg(
        'board',
        { elements: [] },
        { format: 'svg' },
        svgOnly,
      );
      expect(out.target).toMatchObject({ elementCount: 0 });
    });
  });

  it('draws at most MAX_SCENE_ELEMENTS elements and says so', () => {
    const many = Array.from(
      { length: MAX_SCENE_ELEMENTS + 5 },
      (_, i) =>
        ({
          id: `r${i}`,
          type: 'shape',
          frame: frame(i, 0, 10, 10),
          data: { kind: 'rect', fill: '#ff0000' },
        }) as unknown as Element,
    );
    const out = renderPreviewSvg(
      'board',
      { elements: many },
      { format: 'svg' },
      svgOnly,
    );
    expect(out.notes.join(' ')).toMatch(/5 element\(s\) not drawn/);
    // A region draws only what it shows, so it reaches the skipped ones.
    const zoomed = renderPreviewSvg(
      'board',
      { elements: many },
      { format: 'svg', region: { x: MAX_SCENE_ELEMENTS, y: 0, w: 20, h: 10 } },
      svgOnly,
    );
    expect(zoomed.notes.join(' ')).not.toMatch(/element\(s\) not drawn/);
    expect(zoomed.svg!.match(/fill="#ff0000"/g)?.length).toBeLessThan(30);
  });

  describe('docs', () => {
    const heading = (text: string): Block =>
      ({ ...para(text), type: 'heading', headingLevel: 1 }) as Block;
    const doc = {
      blocks: [
        heading('제품 계획'),
        para('이 문서는 다음 분기 계획을 설명합니다.'),
        ...Array.from({ length: 3 }, (_, i) => ({
          ...para(`item ${i + 1}`),
          type: 'list-item' as const,
          listKind: 'ordered' as const,
        })),
        ...Array.from({ length: 80 }, (_, i) =>
          para(`Paragraph ${i + 1} with some words.`),
        ),
      ],
    };

    it('breaks pages below a header taller than the margin', () => {
      const pages = (header?: Record<string, unknown>) =>
        (
          renderPreviewSvg(
            'doc',
            { ...doc, header } as typeof doc,
            { format: 'svg' },
            svgOnly,
          ).target as { pageCount: number }
        ).pageCount;
      const lines = (n: number) =>
        Array.from({ length: n }, (_, i) => para(`head ${i}`));
      expect(pages({ marginFromEdge: 48, blocks: lines(1) })).toBe(pages());
      expect(pages({ marginFromEdge: 48, blocks: lines(20) })).toBeGreaterThan(
        pages(),
      );
      // Stored data is not trusted to be well formed.
      expect(pages({ blocks: [null, {}] })).toBe(pages());
      expect(pages({ marginFromEdge: '9'.repeat(300), blocks: lines(1) })).toBe(
        pages(),
      );
    });

    it('breaks only the first page below a tall first-page header', () => {
      const render = (extra: Record<string, unknown>, page = 1) =>
        renderPreviewSvg(
          'doc',
          { ...doc, ...extra } as typeof doc,
          { format: 'svg', page },
          svgOnly,
        );
      const pages = (extra: Record<string, unknown>) =>
        (render(extra).target as { pageCount: number }).pageCount;
      const tall = {
        marginFromEdge: 48,
        blocks: Array.from({ length: 20 }, (_, i) => para(`head ${i}`)),
      };
      const notes = render({ firstHeader: tall }).notes.join();
      expect(notes).toContain('Headers and footers are not drawn.');
      // Page two starts earlier in the text, and holds as much as ever.
      expect(render({ firstHeader: tall }, 2).svg).not.toBe(render({}, 2).svg);
      expect(pages({ header: tall })).toBeGreaterThan(
        pages({ firstHeader: tall }),
      );
    });

    it('draws the footnotes of the page below a line, with their numbers', () => {
      const style = {};
      const words = (id: string, text: string) => ({
        id,
        type: 'paragraph',
        inlines: [{ text, style: {} }],
        style,
      });
      const body = {
        ...words('b', 'Body'),
        inlines: [
          { text: 'Body', style: {} },
          { text: '*', style: { footnote: 'n1', superscript: true } },
        ],
      };
      const footnotes = {
        suffix: ')',
        notes: [{ id: 'n1', blocks: [words('p', 'Explained')] }],
      };
      const { svg } = renderPreviewSvg(
        'doc',
        { blocks: [body], footnotes },
        { format: 'svg' },
      );

      expect(svg).toContain('Explained');
      expect(svg).toContain('>1)<');
      expect(svg).not.toContain('*<');
      expect(svg!.indexOf('Explained')).toBeGreaterThan(svg!.indexOf('Body'));
    });

    it('says when a header or footer was too long to lay out whole', () => {
      const notes = (count: number) =>
        renderPreviewSvg(
          'doc',
          {
            ...doc,
            footer: {
              marginFromEdge: 48,
              blocks: Array.from({ length: count }, () => para('f')),
            },
          } as typeof doc,
          { format: 'svg' },
          svgOnly,
        ).notes.join(' ');
      expect(notes(200)).not.toContain('header, footer or footnote was laid out');
      expect(notes(201)).toContain('header, footer or footnote was laid out');
    });

    it('names every limit that shortened the page count', () => {
      const error = (body: number, footer: number) => {
        try {
          renderPreviewSvg(
            'doc',
            {
              ...doc,
              blocks: Array.from({ length: body }, () => para('b')),
              footer: {
                marginFromEdge: 48,
                blocks: Array.from({ length: footer }, () => para('f')),
              },
            } as typeof doc,
            { format: 'svg', page: 9999 },
            svgOnly,
          );
        } catch (e) {
          return (e as Error).message;
        }
        return '';
      };
      const region = 'without the end of its very long header, footer or footnote';
      expect(error(5000, 1)).toContain('within the preview limit');
      expect(error(5000, 1)).not.toContain(region);
      expect(error(1, 201)).toContain(region);
      expect(error(5000, 201)).toContain('within the preview limit');
      expect(error(5000, 201)).toContain(region);
    });

    it('paginates and renders the requested page on a letter page', () => {
      const first = renderPreviewSvg('doc', doc, { format: 'svg' }, svgOnly);
      expect(first.label).toMatch(/^page 1 of \d+$/);
      const pageCount = (first.target as { pageCount: number }).pageCount;
      expect(pageCount).toBeGreaterThan(1);
      expect(first.svg).toContain('viewBox="0 0 816 1056"');
      expect(first.svg).toContain('제품 계획');
      expect(first.svg).toContain('>1.</text>');
      const last = renderPreviewSvg(
        'doc',
        doc,
        { format: 'svg', page: pageCount },
        svgOnly,
      );
      expect(last.svg).toContain('Paragraph 80');
      expect(last.svg).not.toContain('제품 계획');
      expect(() =>
        renderPreviewSvg(
          'doc',
          doc,
          { format: 'svg', page: pageCount + 1 },
          svgOnly,
        ),
      ).toThrow(PreviewTargetError);
    });

    it('lays out at most MAX_DOCS_LAYOUT_BLOCKS blocks of a huge doc', () => {
      const huge = {
        blocks: Array.from({ length: MAX_DOCS_LAYOUT_BLOCKS + 10 }, (_, i) =>
          para(`Block ${i + 1}`),
        ),
      };
      const first = renderPreviewSvg('doc', huge, { format: 'svg' }, svgOnly);
      expect(first.notes.join(' ')).toMatch(/Only the start/);
      const pageCount = (first.target as { pageCount: number }).pageCount;
      const last = renderPreviewSvg(
        'doc',
        huge,
        { format: 'svg', page: pageCount },
        svgOnly,
      );
      expect(last.svg).toContain(`Block ${MAX_DOCS_LAYOUT_BLOCKS}<`);
      expect(last.svg).not.toContain(`Block ${MAX_DOCS_LAYOUT_BLOCKS + 1}<`);
    });

    it('bounds the text laid out, clipping one giant paragraph', () => {
      const giant = 'word '.repeat(MAX_DOCS_LAYOUT_CHARS);
      const huge = { blocks: [para(giant), para('after')] };
      const first = renderPreviewSvg('doc', huge, { format: 'svg' }, svgOnly);
      expect(first.notes.join(' ')).toMatch(/Only the start/);
      const pageCount = (first.target as { pageCount: number }).pageCount;
      const last = renderPreviewSvg(
        'doc',
        huge,
        { format: 'svg', page: pageCount },
        svgOnly,
      );
      expect(last.svg).not.toContain('after');
      // A short doc is laid out whole, with no such note.
      const small = renderPreviewSvg(
        'doc',
        { blocks: [para('hi')] },
        { format: 'svg' },
        svgOnly,
      );
      expect(small.notes.join(' ')).not.toMatch(/Only the start/);
    });

    it('draws tables with their cell text', () => {
      const table: Block = {
        id: 't1',
        type: 'table',
        inlines: [],
        style: {} as Block['style'],
        tableData: {
          columnWidths: [0.5, 0.5],
          rows: [
            {
              cells: [
                { blocks: [para('Owner')], style: { padding: 4 } },
                { blocks: [para('담당자')], style: { padding: 4 } },
              ],
            },
          ],
        },
      };
      const out = renderPreviewSvg(
        'doc',
        { blocks: [table] },
        { format: 'svg' },
        svgOnly,
      );
      expect(out.svg).toContain('Owner');
      expect(out.svg).toContain('담당자');
      expect(out.svg).toContain('stroke="#9e9e9e"');
    });

    it('draws a floating picture in its place, beside or behind the text', () => {
      const svgOf = (behind?: true) => {
        const holder = para('Body');
        holder.inlines.push({
          text: '\uFFFC',
          style: {
            image: {
              src: 'x',
              width: 123,
              height: 45,
              float: { x: 100, y: 60, ...(behind && { behind }) },
            },
          },
        });
        return renderPreviewSvg(
          'doc',
          { blocks: [holder] },
          { format: 'svg' },
          svgOnly,
        ).svg!;
      };
      const front = svgOf();
      const picture = front.search(/x="196"[^>]*width="123"[^>]*height="45"/);
      expect(picture).toBeGreaterThan(front.indexOf('Body'));
      const back = svgOf(true);
      const under = back.search(/x="196"[^>]*width="123"[^>]*height="45"/);
      expect(under).toBeGreaterThan(0);
      expect(under).toBeLessThan(back.indexOf('Body'));
    });

    it('turns a picture in the box it takes, in the line or floating', () => {
      for (const float of [undefined, { x: 100, y: 60 }]) {
        const holder = para('Body');
        holder.inlines.push({
          text: '\uFFFC',
          style: {
            image: { src: 'x', width: 40, height: 90, rotation: 90, float },
          },
        });
        const { svg } = renderPreviewSvg(
          'doc',
          { blocks: [holder] },
          { format: 'svg' },
          svgOnly,
        );
        expect(svg).toMatch(
          /<g transform="rotate\(90 [^"]*"><g><rect [^>]*width="90"[^>]*height="40"/,
        );
      }
    });

    it('paints text without a color white on a dark fill', () => {
      const shaded = para('Shaded');
      shaded.inlines[0].style = { backgroundColor: '#000000' };
      const pasted = para('Pasted');
      pasted.inlines[0].style = { backgroundColor: 'rgb(0, 0, 0)' };
      const veiled = para('Veiled');
      veiled.inlines[0].style = { backgroundColor: 'rgba(0, 0, 0, 0.25)' };
      const red = para('Red');
      red.inlines[0].style = { color: '#ff0000' };
      const table = {
        id: 't1',
        type: 'table',
        inlines: [],
        style: {},
        tableData: {
          columnWidths: [0.5, 0.5],
          rows: [
            {
              cells: [
                {
                  blocks: [para('Cell'), red],
                  style: { backgroundColor: '#000000' },
                },
                {
                  blocks: [para('Functional')],
                  style: { backgroundColor: 'rgb(0, 0, 0)' },
                },
              ],
            },
          ],
        },
      } as unknown as Block;
      const { svg } = renderPreviewSvg(
        'doc',
        { blocks: [table, shaded, pasted, veiled, para('Plain')] },
        { format: 'svg' },
        svgOnly,
      );
      const fills = Object.fromEntries(
        [...svg!.matchAll(/<tspan [^>]*fill="(#\w+)"[^>]*>(\w+)</g)].map(
          (m) => [m[2], m[1]],
        ),
      );
      expect(fills).toEqual({
        Cell: '#ffffff',
        Functional: '#ffffff',
        Red: '#ff0000',
        Shaded: '#ffffff',
        Pasted: '#ffffff',
        Veiled: '#000000',
        Plain: '#000000',
      });
      // The preview paints a stored #000000 in its ink color.
      expect(
        svg!.match(/<rect [^>]*fill="#(000000|1a1a1a)"[^>]*>/g),
      ).toHaveLength(5);
      expect(svg!.match(/fill-opacity="0.25"/g)).toHaveLength(1);
    });

    it('aligns cell text together with its paragraph spacing', () => {
      const textY = (verticalAlign: string, marginTop: number) => {
        const style = { padding: 4, verticalAlign };
        const block = para('Owner');
        block.style = { ...block.style, marginTop, authoredMarginTop: true };
        const table = {
          id: 't1',
          type: 'table',
          inlines: [],
          style: {},
          tableData: {
            columnWidths: [1],
            rowHeights: [80, 100],
            rows: [
              { cells: [{ blocks: [para('First')], style: { padding: 4 } }] },
              { cells: [{ blocks: [block], style }] },
            ],
          },
        } as unknown as Block;
        const { svg } = renderPreviewSvg(
          'doc',
          { blocks: [table] },
          { format: 'svg' },
          svgOnly,
        );
        const [first, second] = [
          ...svg!.matchAll(/<text [^>]*\by="([\d.]+)"/g),
        ].map((m) => Number(m[1]));
        return second - first;
      };
      // The second row's text sits one row (80) below the first's.
      expect(textY('top', 0)).toBeCloseTo(80, 0);
      expect(textY('top', 12) - textY('top', 0)).toBeCloseTo(12, 0);
      expect(textY('middle', 12) - textY('middle', 0)).toBeCloseTo(6, 0);
      expect(textY('bottom', 12) - textY('bottom', 0)).toBeCloseTo(0, 0);
    });
  });
});

describe('presentation paragraphs', () => {
  const svgOf = (data: object, blocks: Block[]) => {
    const el = {
      id: 't',
      type: 'text',
      frame: frame(0, 0, 400, 200),
      data: { blocks, ...data },
    } as Element;
    return renderPreviewSvg('slides', deck([[el]]), { format: 'svg' }, svgOnly)
      .svg!;
  };
  /** `[text, x]` of every `<text>`. */
  const texts = (svg: string) =>
    [...svg.matchAll(/<text ([^>]*)>(.*?)<\/text>/g)].map(([, a, body]) => ({
      text: body.replace(/<[^>]*>/g, ''),
      x: Number(/(?:^| )x="([^"]*)"/.exec(a)?.[1]),
      anchor: /text-anchor="([^"]*)"/.exec(a)?.[1],
    }));

  it('puts every highlight behind the letters of tight lines', () => {
    const lit = (text: string) =>
      para(text, {
        inlines: [
          { text, style: { fontSize: 20, backgroundColor: '#ffff00' } },
        ],
        style: { lineHeight: 0.84, tightLines: true } as Block['style'],
      });
    const svg = svgOf({}, [lit('gyp'), lit('top')]);
    expect(svg.match(/fill="#ffff00"/g)).toHaveLength(2);
    expect(svg.lastIndexOf('fill="#ffff00"')).toBeLessThan(svg.indexOf('gyp'));
  });

  it('stands imported text on the baselines the editor gives it', () => {
    const block = para('gyp', {
      style: { lineHeight: 1.08 } as Block['style'],
    });
    const y = (data: object) =>
      Number(/<text [^>]*?\by="([^"]*)"/.exec(svgOf(data, [block]))![1]);
    const px = (block.inlines[0].style.fontSize ?? 11) * (96 / 72);
    // Centred: (1.08 + 0.8) / 2 em. By the descent of an ordinary font: 0.84.
    expect(y({}) - y({ fontBaseline: true })).toBeCloseTo(0.1 * px - 0.9, 0);
  });

  it('starts text after a tab at its stop', () => {
    const block = para('a\tb', {
      style: { tabStops: [{ pos: 200, align: 'left' }] } as Block['style'],
    });
    const [a, b] = texts(svgOf({}, [block])).slice(-2);
    expect(a).toMatchObject({ text: 'a', x: 0 });
    expect(b).toMatchObject({ text: 'b', x: 200 });
  });

  it('fills the gap before a stop with its leader', () => {
    const block = para('a\tb', {
      style: {
        wordTabs: true,
        tabStops: [{ pos: 200, align: 'left', leader: 'dot' }],
      } as Block['style'],
    });
    const leader = texts(svgOf({}, [block])).find((t) => /^\.+$/.test(t.text));
    expect(leader!.text.length).toBeGreaterThan(10);
    expect(leader!.x).toBeLessThan(40);
  });

  it('puts the second column beside the first', () => {
    const blocks = Array.from({ length: 10 }, (_, i) => para(`line${i}`));
    const xs = texts(svgOf({ columns: { count: 2, gap: 20 } }, blocks))
      .filter((t) => t.text.startsWith('line'))
      .map((t) => t.x);
    expect([...new Set(xs)]).toEqual([0, 210]);
  });

  it('mirrors a right-to-left list item and numbers it by its scheme', () => {
    const block = para('\u05d0\u05d1', {
      type: 'list-item',
      listKind: 'ordered',
      listLevel: 0,
      marker: { numbering: 'romanUcPeriod', startAt: 4 },
      style: { rtl: true, alignment: 'right' } as Block['style'],
    });
    const drawn = texts(svgOf({}, [block]));
    const marker = drawn.find((t) => t.text === 'IV.')!;
    const word = drawn.find((t) => t.text === '\u05d0\u05d1')!;
    expect(marker.anchor).toBe('end');
    expect(word.anchor).toBe('end');
    expect(marker.x).toBeGreaterThan(word.x);
  });

  it('puts the words of a mixed line in reading order', () => {
    const drawn = texts(svgOf({}, [para('ab \u05d0\u05d1 (\u05d2) cd ef')]));
    const at = (text: string) => drawn.find((t) => t.text.trim() === text)!;
    expect(at('ab').x).toBe(0);
    // The marks make a rasterizer turn the brackets with their letter.
    expect(at('\u200f(\u05d2)\u200f').x).toBeLessThan(at('\u05d0\u05d1').x);
    expect(at('\u05d0\u05d1').anchor).toBe('end');
    // Left-to-right words still flow as one text.
    expect(at('cd ef')).toBeDefined();
  });

  it('keeps both edges of a justified line and spaces its words', () => {
    const block = para('aa bb cc '.repeat(20), {
      style: { alignment: 'justify' } as Block['style'],
    });
    const drawn = texts(svgOf({}, [block]));
    expect(drawn[0]).toMatchObject({ text: 'aa', x: 0, anchor: undefined });
    expect(drawn[1].anchor).toBe('middle');
    const end = drawn.find((t) => t.anchor === 'end')!;
    expect(end.x).toBeCloseTo(400, 3);
    // The last line is not stretched.
    expect(drawn[drawn.length - 1].text.length).toBeGreaterThan(3);
  });

  it('spreads the characters of a distributed line', () => {
    const block = para('ab cd', {
      style: {
        alignment: 'justify',
        justifyKind: 'distribute',
      } as Block['style'],
    });
    const svg = svgOf({}, [block]);
    const drawn = texts(svg);
    expect(drawn.map((t) => t.text.trim())).toEqual(['ab', 'cd']);
    expect(drawn[0].x).toBe(0);
    expect(drawn[1].anchor).toBe('end');
    expect(drawn[1].x).toBeCloseTo(400, 3);
    const spacing = Number(/letter-spacing="([^"]*)"/.exec(svg)![1]);
    expect(spacing).toBeGreaterThan(50);
  });

  it('draws ● as a Latin font has it, and text after a marker too wide', () => {
    const item = (marker: Block['marker'], marginLeft: number) =>
      para('x', {
        type: 'list-item',
        listKind: 'unordered',
        listLevel: 0,
        marker: { fontSize: 30, marginLevel: 0, ...marker },
        style: { marginLeft, textIndent: -marginLeft } as Block['style'],
      });
    const svg = svgOf({}, [item({ char: '●', fontFamily: 'Corbel' }, 10)]);
    const [text, bullet] = texts(svg);
    // The estimate for the bullet is 0.6 em of its 40 px.
    expect(text).toMatchObject({ text: 'x', x: 24 });
    expect(bullet).toMatchObject({ text: '●', x: 0 });
    expect(svg).toMatch(/font-size="24"[^>]*>●/);
    expect(texts(svgOf({}, [item({ char: '●' }, 30)]))[0].x).toBe(30);
  });

  it('draws a PowerPoint number as bold as the text it starts', () => {
    const svg = (marker: Block['marker'], listKind: 'ordered' | 'unordered') =>
      svgOf({}, [
        para('x', {
          type: 'list-item',
          listKind,
          listLevel: 0,
          marker,
          inlines: [{ text: 'x', style: { bold: true } }],
        }),
      ]);
    expect(svg({ numbering: 'arabicPeriod' }, 'ordered')).toMatch(
      /font-weight="700"[^>]*>1\.</,
    );
    expect(svg({ char: '•' }, 'unordered')).not.toMatch(
      /font-weight="700"[^>]*>•</,
    );
  });

  it('asks for the picture of a bullet', () => {
    const block = para('x', {
      type: 'list-item',
      listKind: 'unordered',
      listLevel: 0,
      marker: { image: { src: '/dot.png' } },
    });
    const el = {
      id: 't',
      type: 'text',
      frame: frame(0, 0, 400, 200),
      data: { blocks: [block] },
    } as Element;
    expect(imageSources('slides', deck([[el]]), { format: 'svg' })).toEqual([
      '/dot.png',
    ]);
  });

  it('turns text by its own rotation', () => {
    expect(svgOf({ rotation: Math.PI / 2 }, [para('x')])).toContain(
      'rotate(90 200 100)',
    );
  });
});

describe('text painting', () => {
  const textEl = (blocks: Block[]): Element =>
    ({
      id: 'tx',
      type: 'text',
      frame: frame(0, 0, 1600, 600),
      data: { blocks },
    }) as Element;
  const svgOf = (blocks: Block[]) =>
    renderPreviewSvg(
      'slides',
      deck([[textEl(blocks)]]),
      { format: 'svg' },
      svgOnly,
    ).svg!;

  it("flows a line's style runs as tspans of one text, not per-run x positions", () => {
    const mixed: Block = {
      ...para(''),
      inlines: [
        { text: '사용자 인터뷰 12명 중 ', style: { fontSize: 28 } },
        { text: '2명', style: { fontSize: 28, italic: true } },
        { text: '만 ', style: { fontSize: 28 } },
        { text: '기록', style: { fontSize: 28, bold: true } },
        { text: ' 중심', style: { fontSize: 28, color: '#A93F48' } },
      ],
    };
    const svg = svgOf([mixed]);
    const texts: string[] = svg.match(/<text [^>]*>.*?<\/text>/g) ?? [];
    expect(texts).toHaveLength(1);
    const line = texts[0] ?? '';
    expect(line).toContain('<tspan');
    expect((line.match(/<tspan /g) ?? []).length).toBe(5);
    expect(line).not.toMatch(/<tspan[^>]* x=/);
    expect(line).toMatch(/font-style="italic"[^>]*>2명</);
    expect(line).toMatch(/font-weight="700"[^>]*>기록</);
  });

  it('anchors centred and right-aligned lines instead of trusting estimated widths', () => {
    const centred = para('가운데', {
      style: { alignment: 'center' } as Block['style'],
    });
    const right = para('오른쪽', {
      style: { alignment: 'right' } as Block['style'],
    });
    const svg = svgOf([centred, right]);
    expect(svg).toMatch(/text-anchor="middle"[^>]*><tspan[^>]*>가운데/);
    expect(svg).toMatch(/text-anchor="end"[^>]*><tspan[^>]*>오른쪽/);
  });

  it('numbers an ordered list after a bullet list from 1, like the editor', () => {
    const item = (
      text: string,
      listKind: 'ordered' | 'unordered',
      listLevel = 0,
    ) => para(text, { type: 'list-item', listKind, listLevel });
    const svg = svgOf([
      item('a', 'unordered'),
      item('b', 'unordered', 1),
      item('c', 'unordered'),
      item('가설 폐기', 'ordered'),
      item('세부', 'ordered', 1),
      item('더 세부', 'ordered', 2),
      item('오늘 탭 우선', 'ordered'),
    ]);
    const markers = [...svg.matchAll(/>([0-9a-z]+\.)<\/text>/g)].map(
      (m) => m[1],
    );
    expect(markers).toEqual(['1.', 'a.', 'i.', '2.']);
  });
});

describe('shapeLayers', () => {
  it('records preset shape geometry as SVG path data', () => {
    expect(shapeLayers('rect', 100, 50)).toEqual([
      {
        d: 'M0 0L100 0L100 50L0 50Z',
        fill: true,
        stroke: true,
        shade: 0,
        open: false,
      },
    ]);
    expect(shapeLayers('ellipse', 100, 50)![0].d).toMatch(/A50 25/);
    expect(shapeLayers('no-such-kind', 10, 10)).toBeUndefined();
    expect(shapeLayers('rect', 0, 0)).toBeUndefined();
    // Body, lighter lid, then both outlines.
    expect(
      shapeLayers('can', 100, 50)!.map((l) => [l.fill, l.stroke, l.shade > 0]),
    ).toEqual([
      [true, false, false],
      [true, false, true],
      [false, true, false],
    ]);
    expect((globalThis as Record<string, unknown>).Path2D).toBeUndefined();
  });
});
