// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kindToPrst } from '../../../../src/export/pptx/shape';
import { prstToShapeKind } from '../../../../src/import/pptx/geometry';
import { connectionSitesForKind, presetSiteIndex } from '../../../../src/view/canvas/connection-sites';
import { adjustmentHandles, adjustmentSpecs, PATH_BUILDERS } from '../../../../src/view/canvas/shapes';
import {
  drawTextWarp,
  PRESET_KINDS,
  presetDefinition,
  presetHandlePosition,
  presetLayers,
  presetSites,
  presetTextRect,
  TEXT_WARP_PRESETS,
  textWarpAdjustments,
} from '../../../../src/view/canvas/shapes/preset';

/**
 * Holds what we draw against the vendored ECMA-376 definitions, read and
 * evaluated here on their own: another parser, and arcs by ray instead of by
 * parameter. The generator's repairs of the file are made here again.
 */
const SCRIPTS = join(import.meta.dirname, '../../../../scripts');
const xml = readFileSync(join(SCRIPTS, 'presetShapeDefinitions.xml'), 'utf8')
  .replace(/^\uFEFF/, '')
  .replace('<gd name="y1" fmla="+- vc 0 dy" />', '<gd name="y1" fmla="+- vc 0 dy1" />')
  .replaceAll('minY="0" maxY="ssd2"', 'minY="0" maxY="50000"');
const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement;
const presets = new Map([...root.children].map((el) => [el.localName, el]));
const warpXml = readFileSync(join(SCRIPTS, 'presetTextWarpDefinitions.xml'), 'utf8');
const warps = [...new DOMParser().parseFromString(warpXml, 'application/xml').documentElement.children];
// Mixed up with `upDownArrow` in the file; a test of its own covers it.
presets.delete('upArrow');

const SIZES = [[140, 95], [60, 200], [400, 80]].map(([w, h]) => ({ w, h }));
const RAD = Math.PI / 10_800_000;
type Env = Record<string, number>;
type Pt = [number, number];

const kids = (el: Element | undefined, tag: string) => [...(el?.children ?? [])].filter((c) => c.localName === tag);
const section = (el: Element, tag: string) => kids(el, tag)[0];

function defaults(def: Element): number[] {
  return kids(section(def, 'avLst'), 'gd').map((g) => {
    const value = g.getAttribute('fmla')!.split(' ')[1];
    return value === 'cd2' ? 180 * 6e4 : Number(value);
  });
}

function evaluate(def: Element, { w, h }: { w: number; h: number }, adj: number[]): (name: string) => number {
  const ss = Math.min(w, h);
  const env: Env = {
    w, h, ss, ls: Math.max(w, h), l: 0, t: 0, r: w, b: h, hc: w / 2, vc: h / 2,
    cd2: 180 * 6e4, cd4: 90 * 6e4, cd8: 45 * 6e4, '3cd4': 270 * 6e4, '3cd8': 135 * 6e4, '5cd8': 225 * 6e4, '7cd8': 315 * 6e4,
  };
  const at = (name: string): number => {
    const part = /^(w|h|ss)d(\d+)$/.exec(name);
    const v = env[name] ?? (part ? env[part[1]] / Number(part[2]) : Number(name));
    if (Number.isNaN(v)) throw new Error(`${def.localName}: ${name}`);
    return v;
  };
  kids(section(def, 'avLst'), 'gd').forEach((g, i) => (env[g.getAttribute('name')!] = adj[i]));
  for (const g of kids(section(def, 'gdLst'), 'gd')) {
    const [op, ...rest] = g.getAttribute('fmla')!.trim().split(/\s+/);
    const [x, y, z] = rest.map(at);
    let v: number;
    switch (op) {
      case 'val': v = x; break;
      case '*/': v = (x * y) / z; break;
      case '+-': v = x + y - z; break;
      case '+/': v = (x + y) / z; break;
      case '?:': v = x > 0 ? y : z; break;
      case 'abs': v = Math.abs(x); break;
      case 'sqrt': v = Math.sqrt(x); break;
      case 'max': v = Math.max(x, y); break;
      case 'min': v = Math.min(x, y); break;
      case 'pin': v = y < x ? x : y > z ? z : y; break;
      case 'mod': v = Math.hypot(x, y, z); break;
      case 'sin': v = x * Math.sin(y * RAD); break;
      case 'cos': v = x * Math.cos(y * RAD); break;
      case 'tan': v = x * Math.tan(y * RAD); break;
      case 'at2': v = Math.atan2(y, x) / RAD; break;
      case 'cat2': v = x * Math.cos(Math.atan2(z, y)); break;
      case 'sat2': v = x * Math.sin(Math.atan2(z, y)); break;
      default: throw new Error(op);
    }
    env[g.getAttribute('name')!] = Number.isFinite(v) ? v : 0;
  }
  return at;
}

/** Where every segment ends, with the points a third and two thirds into an arc. */
function expectedPoints(path: Element, size: { w: number; h: number }, at: (n: string) => number, minRadius = 0): Pt[] {
  const scale: Pt = [
    size.w / Number(path.getAttribute('w') ?? size.w),
    size.h / Number(path.getAttribute('h') ?? size.h),
  ];
  const out: Pt[] = [];
  let cur: Pt = [0, 0];
  let start: Pt = cur;
  const visit = (p: Pt) => out.push([p[0] * scale[0], p[1] * scale[1]]);
  for (const c of path.children) {
    if (c.localName === 'close') {
      cur = start;
    } else if (c.localName === 'arcTo') {
      const [wR, hR, st, sw] = ['wR', 'hR', 'stAng', 'swAng'].map((a, i) => at(c.getAttribute(a)!) || (i < 2 ? minRadius : 0));
      if (!(wR > 0 && hR > 0) || !sw) continue;
      const ray = (deg60k: number): Pt => {
        const [cos, sin] = [Math.cos(deg60k * RAD), Math.sin(deg60k * RAD)];
        const r = (wR * hR) / Math.hypot(hR * cos, wR * sin);
        return [r * cos, r * sin];
      };
      const from = ray(st);
      const center: Pt = [cur[0] - from[0], cur[1] - from[1]];
      const p = ray(st + sw);
      cur = [center[0] + p[0], center[1] + p[1]];
      visit(cur);
    } else {
      const pts = kids(c, 'pt').map((p): Pt => [at(p.getAttribute('x')!), at(p.getAttribute('y')!)]);
      pts.forEach(visit);
      cur = pts[pts.length - 1];
      if (c.localName === 'moveTo') start = cur;
    }
  }
  return out;
}

/** Records where each segment of a `Path2D` ends. */
class RecordingPath {
  points: Pt[] = [];
  moveTo(...v: number[]) { this.add(v); }
  lineTo(...v: number[]) { this.add(v); }
  quadraticCurveTo(...v: number[]) { this.add(v); }
  bezierCurveTo(...v: number[]) { this.add(v); }
  closePath() {}
  ellipse(cx: number, cy: number, rx: number, ry: number, _rot: number, _from: number, to: number) {
    if (rx < 0 || ry < 0) throw new RangeError('IndexSizeError');
    this.add([cx + rx * Math.cos(to), cy + ry * Math.sin(to)]);
  }
  private add(v: number[]) {
    for (let i = 0; i < v.length; i += 2) this.points.push([v[i], v[i + 1]]);
  }
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
const expectPoints = (what: string, got: Pt[], want: Pt[]) => {
  const same = got.length === want.length && got.every(([x, y], i) => near(x, want[i][0]) && near(y, want[i][1]));
  if (!same) expect({ what, got }).toEqual({ what, got: want });
};

/** At its defaults, and at 0.6 and 1.4 times those: past some limits, too. */
function* cases(def: Element) {
  const adj = defaults(def);
  for (const size of SIZES) {
    for (const k of adj.length ? [1, 0.6, 1.4] : [1]) yield { size, adj: adj.map((v) => Math.round(v * k)) };
  }
}

const original = globalThis.Path2D;
beforeAll(() => void (globalThis.Path2D = RecordingPath as never));
afterAll(() => void (globalThis.Path2D = original));

describe('preset shape definitions', { timeout: 30_000 }, () => {
  it('survives a negative size', () => {
    for (const kind of PRESET_KINDS) {
      expect(() => presetLayers(kind, { w: -100, h: -50 }, undefined), kind).not.toThrow();
    }
  });

  it('has an up-to-date generated table', () => {
    execFileSync('node', [join(SCRIPTS, 'gen-preset-shapes.mjs'), '--check']);
  });

  it('draws every ST_ShapeType value and exports it under its name', () => {
    // As many as the schema has.
    const names = [...presets.keys(), 'upArrow'];
    expect(names).toHaveLength(187);
    for (const prst of names) {
      const kind = prstToShapeKind(prst);
      expect(kind && PATH_BUILDERS.has(kind), prst).toBe(true);
      expect(kindToPrst(kind!)).toBe(prst);
    }
    expect(PRESET_KINDS).toHaveLength(names.length);
  });

  it('draws upArrow as downArrow turned over', () => {
    const size = { w: 90, h: 160 };
    const ys = (kind: string) => presetLayers(kind, size)!.flatMap((l) => (l.path as never as RecordingPath).points);
    const flipped = ys('downArrow').map(([x, y]) => `${x},${size.h - y}`);
    expect(ys('upArrow').map(([x, y]) => `${x},${y}`).sort()).toEqual(flipped.sort());
  });

  it('follows every outline, face and line', () => {
    for (const [prst, def] of presets) {
      const kind = prstToShapeKind(prst)!;
      const paths = kids(section(def, 'pathLst'), 'path');
      for (const { size, adj } of cases(def)) {
        const at = evaluate(def, size, adj);
        const layers = presetLayers(kind, size, adj)!;
        expect(layers.length, prst).toBe(paths.length);
        paths.forEach((path, i) => {
          const what = `${prst}[${i}] ${size.w}x${size.h} ${adj}`;
          expectPoints(what, (layers[i].path as never as RecordingPath).points, expectedPoints(path, size, at));
          expect(layers[i].fill, what).toBe(path.getAttribute('fill') !== 'none');
          expect(layers[i].stroke, what).toBe(!['false', '0'].includes(path.getAttribute('stroke') ?? ''));
          const fill = path.getAttribute('fill') ?? 'norm';
          const tone = fill.startsWith('lighten') ? 1 : fill.startsWith('darken') ? -1 : 0;
          expect(Math.sign(layers[i].shade), what).toBe(tone);
        });
      }
    }
  });

  it('follows every text rectangle and connection site', () => {
    for (const [prst, def] of presets) {
      const kind = prstToShapeKind(prst)!;
      const rect = section(def, 'rect');
      for (const { size, adj } of cases(def)) {
        const what = `${prst} ${size.w}x${size.h} ${adj}`;
        const at = evaluate(def, size, adj);
        const [l, t, r, b] = ['l', 't', 'r', 'b'].map((k) => at(rect?.getAttribute(k) ?? k));
        const got = presetTextRect(kind, size, adj);
        const want = r > l && b > t ? { l, t, r, b } : { l: 0, t: 0, r: size.w, b: size.h };
        expectPoints(what, [[got.l, got.t], [got.r, got.b]], [[want.l, want.t], [want.r, want.b]]);
        const sites = kids(section(def, 'cxnLst'), 'cxn').map((c): Pt => {
          const pos = section(c, 'pos');
          return [at(pos.getAttribute('x')!), at(pos.getAttribute('y')!)];
        });
        expectPoints(what, presetSites(kind, size, adj).map((s): Pt => [s.x, s.y]), sites);
        // And a connector stored from `idx` ends up there.
        const stored = connectionSitesForKind(kind, size, adj);
        const reached = sites.map((_, i): Pt => {
          const s = stored[presetSiteIndex(i, kind)];
          return [s.x * size.w, s.y * size.h];
        });
        expectPoints(what, reached, sites);
      }
    }
  });

  it('puts every handle where the definition does, and drags it back there', () => {
    for (const [prst, xmlDef] of presets) {
      const kind = prstToShapeKind(prst)!;
      const def = presetDefinition(kind)!;
      const defs = [...(section(xmlDef, 'ahLst')?.children ?? [])];
      const handles = adjustmentHandles(kind);
      expect(handles.length, prst).toBe(defs.length);
      expect(adjustmentSpecs(kind).map((s) => s.defaultValue)).toEqual(defaults(xmlDef));
      for (const { size, adj } of cases(xmlDef)) {
        const at = evaluate(xmlDef, size, adj);
        defs.forEach((el, i) => {
          const what = `${prst}#${i} ${size.w}x${size.h} ${adj}`;
          const pos = section(el, 'pos');
          const want = { x: at(pos.getAttribute('x')!), y: at(pos.getAttribute('y')!) };
          const got = presetHandlePosition(def, def.handles[i], size, adj);
          expectPoints(what, [[got.x, got.y]], [[want.x, want.y]]);
          // From the defaults to that point; the slowest check, so not everywhere.
          if (size === SIZES[0] || adj.every((v, k) => v === defaults(xmlDef)[k])) return;
          const start = defaults(xmlDef);
          const others = adj.map((v, k) => (handles[i].controls.some((c) => c.index === k) ? start[k] : v));
          const next = handles[i].apply(size, others, want);
          const back = presetHandlePosition(def, def.handles[i], size, next);
          expect(Math.hypot(back.x - want.x, back.y - want.y), what).toBeLessThan(1);
        });
      }
    }
  });

  it('follows every path of a text warp', () => {
    // `ST_TextShapeType` has these and `textNoShape`.
    expect(TEXT_WARP_PRESETS).toEqual(warps.map((def) => def.localName));
    expect(warps).toHaveLength(40);
    for (const def of warps) {
      const preset = def.localName;
      expect(textWarpAdjustments(preset)!.map((a) => a.value), preset).toEqual(defaults(def));
      const paths = kids(section(def, 'pathLst'), 'path');
      for (const { size, adj } of cases(def)) {
        const at = evaluate(def, size, adj);
        const pens: RecordingPath[] = [];
        drawTextWarp(preset, size, adj, () => {
          pens.push(new RecordingPath());
          return pens[pens.length - 1];
        });
        expect(pens.length, preset).toBe(paths.length);
        paths.forEach((path, i) => {
          expectPoints(`${preset}[${i}] ${size.w}x${size.h} ${adj}`, pens[i].points, expectedPoints(path, size, at, 1e-6));
        });
      }
    }
  });

  it('survives whatever a peer stored', () => {
    const junk = [
      undefined, [], [NaN, Infinity, -Infinity], ['1', null, {}], { length: 1e9 }, [1e300, -1e300],
    ] as never[];
    for (const kind of PRESET_KINDS) {
      for (const adj of junk) {
        for (const size of [{ w: 0, h: 0 }, { w: 100, h: 0 }, { w: NaN, h: 5 }, { w: -10, h: 20 }]) {
          const layers = presetLayers(kind, size, adj)!;
          const numbers = layers.flatMap((l) => (l.path as never as RecordingPath).points.flat());
          numbers.push(...connectionSitesForKind(kind, size, adj).map((s) => s.x + s.y));
          expect(numbers.every(Number.isFinite), kind).toBe(true);
          if (size.w !== -10) continue;
          for (const handle of adjustmentHandles(kind)) {
            expect(handle.apply(size, adj, { x: 3, y: 4 }).every(Number.isFinite), kind).toBe(true);
          }
        }
      }
    }
    for (const kind of ['nope', 'constructor', '__proto__', '']) {
      expect(presetLayers(kind, { w: 10, h: 10 })).toBeUndefined();
      expect(kindToPrst(kind as never)).toBe('rect');
    }
  });
});
