// Generates `src/view/canvas/shapes/preset-shapes.generated.ts`: every preset
// of `presetShapeDefinitions.xml` as one compact string, which
// `src/view/canvas/shapes/preset.ts` parses on first use. Nothing is evaluated
// here, so size and adjustments stay free. The text warps (WordArt) of
// `presetTextWarpDefinitions.xml` go to `preset-text-warps.generated.ts` alike.
//
// A string has six `|` separated sections. Items end in `,`, words in a space:
//
//   adjustments   name default
//   guides        name op a b c
//   handles       x|p ref1 min max ref2 min max posX posY    (`-`: no such ref)
//                 `x`: ref1 follows x, ref2 y. `p`: ref1 the angle, ref2 the radius
//   sites         angle x y
//   text box      l t r b
//   paths         `;` separated: fill stroke w h, then M/L/Q/C points,
//                 A wR hR stAng swAng, Z.    (`w h` 0: the shape's own size)
//
// Run: `pnpm slides gen:shapes`. `--check` verifies the committed output, as
// `test/view/canvas/shapes/preset-definitions.test.ts` does through `generate`.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const XML = new URL('./presetShapeDefinitions.xml', import.meta.url);
const OUT = new URL('../src/view/canvas/shapes/preset-shapes.generated.ts', import.meta.url);
const WARP_XML = new URL('./presetTextWarpDefinitions.xml', import.meta.url);
const WARP_OUT = new URL('../src/view/canvas/shapes/preset-text-warps.generated.ts', import.meta.url);

/** Our `ShapeKind` for the presets it names differently. */
const KIND_BY_PRESET = { homePlate: 'pentagonArrow' };

/**
 * Presets by name, with the vendored file's defects repaired: `leftArrow`
 * misspells a guide, `star24` and `star32` let their handle go to `ssd2` (a
 * length) where the adjustment is pinned to 50000 as in the other stars, and `upArrow` has the guides, sites and text box of
 * `upDownArrow`. It is `downArrow` turned over.
 */
export function readDefinitions(xml = readFileSync(XML, 'utf8')) {
  const text = xml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace('<gd name="y1" fmla="+- vc 0 dy" />', '<gd name="y1" fmla="+- vc 0 dy1" />')
    .replaceAll('gdRefY="adj" minY="0" maxY="ssd2"', 'gdRefY="adj" minY="0" maxY="50000"');
  const defs = readAll(text);
  defs.set('upArrow', UP_ARROW);
  return defs;
}

function readAll(text) {
  const defs = new Map();
  for (const [, name, body] of text.matchAll(/^ {2}<(\w+)>\s*$([\s\S]*?)^ {2}<\/\1>/gm)) {
    defs.set(name, readDefinition(body));
  }
  return defs;
}

/** `ang` guides a warp's adjustment starts at; ours are numbers. */
const ANGLES = { cd2: '10800000' };

/**
 * Text warps by name. The file differs from the other one only in how it is
 * written: tabs, and end tags where that has empty elements. Handles are left
 * out, as nothing drags them.
 */
export function readWarps(xml = readFileSync(WARP_XML, 'utf8')) {
  const defs = readAll(xml.replaceAll('\t', '  ').replace(/>\s*<\/(?:gd|pt|pos|arcTo)>/g, '/>'));
  for (const def of defs.values()) {
    def.handles = [];
    def.adjustments = def.adjustments.map(([name, value]) => [name, ANGLES[value] ?? value]);
  }
  return defs;
}

const pts = (s) => s.split(',').map((p) => p.trim().split(' '));

/** `upArrow` as `downArrow`'s mirror image. */
const UP_ARROW = {
  adjustments: [['adj1', '50000'], ['adj2', '50000']],
  guides: [
    ['maxAdj2', '*/', '100000', 'h', 'ss'],
    ['a1', 'pin', '0', 'adj1', '100000'],
    ['a2', 'pin', '0', 'adj2', 'maxAdj2'],
    ['dy2', '*/', 'ss', 'a2', '100000'],
    ['y2', '+-', 't', 'dy2', '0'],
    ['dx1', '*/', 'w', 'a1', '200000'],
    ['x1', '+-', 'hc', '0', 'dx1'],
    ['x2', '+-', 'hc', 'dx1', '0'],
    ['dy1', '*/', 'x1', 'dy2', 'wd2'],
    ['y1', '+-', 'y2', '0', 'dy1'],
  ],
  handles: [
    ['x', 'adj1', '0', '100000', '-', '-', '-', 'x1', 'b'],
    ['x', '-', '-', '-', 'adj2', '0', 'maxAdj2', 'l', 'y2'],
  ],
  sites: [['3cd4', 'hc', 't'], ['cd2', 'l', 'y2'], ['cd4', 'hc', 'b'], ['0', 'r', 'y2']],
  rect: ['x1', 'y1', 'x2', 'b'],
  paths: [
    {
      fill: 'norm', stroke: true, w: '0', h: '0',
      commands: pts('M l y2,L hc t,L r y2,L x2 y2,L x2 b,L x1 b,L x1 y2,Z'),
    },
  ],
};

function readDefinition(body) {
  const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w:]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  const section = (tag) => body.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? '';
  const guides = (tag) =>
    [...section(tag).matchAll(/<gd\b([^>]*)\/>/g)].map((m) => {
      const { name, fmla } = attrs(m[1]);
      return [name, ...fmla.trim().split(/\s+/)];
    });
  const pos = (s) => {
    const { x, y } = attrs(s.match(/<pos\b([^>]*)\/>/)[1]);
    return [x, y];
  };
  const points = (s) => [...s.matchAll(/<pt\b([^>]*)\/>/g)].flatMap((m) => Object.values(attrs(m[1])));
  const command = ([, tag, a, inner]) => {
    if (tag === 'close') return ['Z'];
    if (tag === 'arcTo') {
      const { wR, hR, stAng, swAng } = attrs(a);
      return ['A', wR, hR, stAng, swAng];
    }
    return [{ moveTo: 'M', lnTo: 'L', quadBezTo: 'Q', cubicBezTo: 'C' }[tag], ...points(inner)];
  };
  return {
    adjustments: guides('avLst').map(([name, , value]) => [name, value]),
    guides: guides('gdLst'),
    handles: [...section('ahLst').matchAll(/<(ahXY|ahPolar)\b([^>]*)>([\s\S]*?)<\/\1>/g)].map(([, tag, s, inner]) => {
      const a = attrs(s);
      const ref = (key, lim) => (a[`gdRef${key}`] ? [a[`gdRef${key}`], a[`min${lim}`], a[`max${lim}`]] : ['-', '-', '-']);
      return tag === 'ahXY'
        ? ['x', ...ref('X', 'X'), ...ref('Y', 'Y'), ...pos(inner)]
        : ['p', ...ref('Ang', 'Ang'), ...ref('R', 'R'), ...pos(inner)];
    }),
    sites: [...section('cxnLst').matchAll(/<cxn\b([^>]*)>([\s\S]*?)<\/cxn>/g)].map(([, s, inner]) => [attrs(s).ang, ...pos(inner)]),
    rect: ['l', 't', 'r', 'b'].map((k) => attrs(body.match(/<rect\s([^>]*)\/>/)?.[1] ?? 'l="l" t="t" r="r" b="b"')[k]),
    paths: [...section('pathLst').matchAll(/<path\b([^>]*)>([\s\S]*?)<\/path>/g)].map(([, s, inner]) => {
      const { fill = 'norm', stroke, w = '0', h = '0' } = attrs(s);
      return {
        fill,
        stroke: stroke !== 'false' && stroke !== '0',
        w,
        h,
        commands: [...inner.matchAll(/<(moveTo|lnTo|arcTo|quadBezTo|cubicBezTo|close)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g)].map(command),
      };
    }),
  };
}

function encode(def) {
  const list = (items) => items.map((i) => i.join(' ')).join(',');
  return [
    list(def.adjustments),
    list(def.guides),
    list(def.handles),
    list(def.sites),
    def.rect.join(' '),
    def.paths
      .map((p) => [`${p.fill} ${p.stroke ? 1 : 0} ${p.w} ${p.h}`, list(p.commands)].join(','))
      .join(';'),
  ].join('|');
}

export function generate() {
  const defs = [...readDefinitions()]
    .map(([name, def]) => [KIND_BY_PRESET[name] ?? name, def]);
  return table('PRESET_SHAPES', 'shape', defs);
}

export function generateWarps() {
  return table('PRESET_TEXT_WARPS', 'text warp', [...readWarps()]);
}

function table(constant, what, defs) {
  const rows = defs.map(([name, def]) => [name, encode(def)]).sort(([a], [b]) => (a < b ? -1 : 1));
  return `// @generated by scripts/gen-preset-shapes.mjs. Do not edit; run \`pnpm slides gen:shapes\`.
// ECMA-376 preset ${what} definitions; the script documents the format.

export const ${constant} = {
${rows.map(([kind, s]) => `  ${kind}:\n    '${s}',`).join('\n')}
} as const;
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, out] of [[OUT, generate()], [WARP_OUT, generateWarps()]]) {
    if (!process.argv.includes('--check')) {
      writeFileSync(file, out);
    } else if (readFileSync(file, 'utf8') !== out) {
      console.error('[gen:shapes] generated file is stale: run `pnpm slides gen:shapes`.');
      process.exit(1);
    }
  }
}
