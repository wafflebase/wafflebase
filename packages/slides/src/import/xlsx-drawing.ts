import type { Element, Frame } from '../model/element';
import { resolveColor, type ColorScheme, type Theme, type ThemeColor } from '../model/theme';
import type { EmuScale } from './pptx/geometry';
import { parseXfrm } from './pptx/geometry';
import type { PptxRel } from './pptx/rels';
import { ImportReport } from './pptx/report';
import { frameCornerEndpoint, parseSpTree, type SlideParseContext } from './pptx/shape';
import { parseColorScheme, parseLineStyleWidths } from './pptx/theme';
import { child, descendant, parseXml } from './pptx/xml';

/**
 * One anchored DrawingML object from an `.xlsx` drawing part
 * (`xl/drawings/drawingN.xml`). Structurally identical to
 * `XlsxDrawingObjectInput` in `@wafflebase/sheets` — slides must not depend
 * on sheets, so the shape is mirrored here and the frontend glues the two.
 */
export interface XlsxDrawingObjectInput {
  /** Serialized `<xdr:sp>` / `<xdr:cxnSp>` / `<xdr:grpSp>`, ns on itself. */
  objectXml: string;
  /** Zip path of the drawing part, e.g. `xl/drawings/drawing1.xml`. */
  drawingPartPath: string;
  /** Drawing part relationships keyed by rId (targets as written). */
  rels: Map<string, { type: string; target: string; external: boolean }>;
  /** `xl/theme/theme1.xml`, when present. */
  themeXml?: string;
  readBytes(path: string): Promise<Uint8Array | undefined>;
  /** Anchor box in CSS px; authoritative over the object's `<a:xfrm>`. */
  width: number;
  height: number;
}

/** Sheets lay out in CSS px: 1 px = 9525 EMU. */
const EMU_SCALE: EmuScale = { sx: 1 / 9525, sy: 1 / 9525 };

/**
 * Objects with a slides equivalent. `<xdr:pic>` is left to the sheets image
 * path and `<xdr:graphicFrame>` (charts, SmartArt) to the chart path, so
 * neither turns into a placeholder here.
 */
const SUPPORTED = new Set(['sp', 'cxnSp', 'grpSp']);

/**
 * Excel's default ("Office") palette, used when the workbook has no theme
 * part or its `<a:clrScheme>` leaves a slot unresolved. The slides PPTX
 * fallback is the Butter & Maple palette instead, which would recolor every
 * themed shape in a theme-less workbook.
 */
const OFFICE_COLORS: ColorScheme = {
  text: '#000000',
  background: '#FFFFFF',
  textSecondary: '#44546A',
  backgroundAlt: '#E7E6E6',
  accent1: '#4472C4',
  accent2: '#ED7D31',
  accent3: '#A5A5A5',
  accent4: '#FFC000',
  accent5: '#5B9BD5',
  accent6: '#70AD47',
  hyperlink: '#0563C1',
  visitedHyperlink: '#954F72',
};

/**
 * Parse one spreadsheet DrawingML object into a slides {@link Element} whose
 * frame is `(0, 0, width, height)`, reusing the PPTX DrawingML parser
 * (it matches on local names, so `xdr:` parses like `p:`). Returns `null`
 * for objects with no slides equivalent.
 *
 * Every theme color in the result is resolved to literal sRGB against the
 * workbook theme, since a sheet has no slides theme to resolve roles at
 * paint time.
 */
export async function parseXlsxDrawingObject(
  input: XlsxDrawingObjectInput,
): Promise<Element | null> {
  const doc = parseXml(input.objectXml);
  const object = doc.documentElement;
  if (!SUPPORTED.has(object.localName)) return null;

  // `parseSpTree` walks a container's children; re-parent the object under
  // a synthetic `<spTree>` so it parses exactly like a slide's shape.
  const tree = doc.createElement('spTree');
  doc.replaceChild(tree, object);
  tree.appendChild(object);

  const { theme, lineStyleWidths } = readTheme(input.themeXml);
  const ctx: SlideParseContext = {
    archive: {
      readBytes: (path) => input.readBytes(path),
      readText: async (path) => {
        const bytes = await input.readBytes(path);
        return bytes ? new TextDecoder().decode(bytes) : undefined;
      },
      list: () => [],
    },
    slidePartPath: input.drawingPartPath,
    rels: toPptxRels(input.rels),
    scale: EMU_SCALE,
    report: new ImportReport(),
    idMap: new Map(),
    shapeKindByPptxId: new Map(),
    placeholderSizes: new Map(),
    // A spreadsheet drawing has no `<p:clrMap>`: identity.
    clrMap: new Map(),
    lineStyleWidths,
  };

  const [parsed] = await parseSpTree(tree, ctx);
  if (!parsed) return null;
  const box = { w: input.width, h: input.height };
  return resolveThemeColors(normalize(parsed, object, box), theme);
}

/**
 * The PPTX parser keys rels by the short type (`image`, `hyperlink`); the
 * sheets side hands over the full `Type` URI as written.
 */
function toPptxRels(rels: XlsxDrawingObjectInput['rels']): Map<string, PptxRel> {
  const out = new Map<string, PptxRel>();
  for (const [id, rel] of rels) {
    out.set(id, { type: rel.type.split('/').pop() ?? '', target: rel.target, external: rel.external });
  }
  return out;
}

type ParsedTheme = {
  theme: Theme;
  lineStyleWidths: Array<number | undefined>;
};

// Every object of a workbook carries the same theme part; parse it once.
let lastTheme: { xml: string | undefined; parsed: ParsedTheme } | undefined;

function readTheme(themeXml: string | undefined): ParsedTheme {
  if (lastTheme && lastTheme.xml === themeXml) return lastTheme.parsed;
  const parsed = parseTheme(themeXml);
  lastTheme = { xml: themeXml, parsed };
  return parsed;
}

function parseTheme(themeXml: string | undefined): ParsedTheme {
  let colors = OFFICE_COLORS;
  let lineStyleWidths: Array<number | undefined> = [];
  if (themeXml) {
    try {
      const scheme = descendant(parseXml(themeXml), 'clrScheme');
      if (scheme) colors = parseColorScheme(scheme, OFFICE_COLORS);
      lineStyleWidths = parseLineStyleWidths(themeXml);
    } catch {
      // A malformed theme part shouldn't sink the shape: keep the defaults.
    }
  }
  // Fonts are unused — only colors are resolved here.
  const theme: Theme = { id: 'xlsx', name: 'xlsx', colors, fonts: { heading: '', body: '' } };
  return { theme, lineStyleWidths };
}

/**
 * Map the parsed element onto the anchor box. The cell anchor, not
 * `<a:xfrm>`, positions a spreadsheet object (Excel leaves stale `xfrm`s
 * behind after moving cells), so the top-level frame becomes
 * `(0, 0, box)`, keeping rotation and flips.
 */
function normalize(el: Element, object: globalThis.Element, box: { w: number; h: number }): Element {
  const frame: Frame = { ...el.frame, x: 0, y: 0, w: box.w, h: box.h };
  if (el.type === 'connector') {
    // Its endpoints can only attach to shapes in *other* anchors, which
    // this object can't see, so they resolve free — redraw them from the
    // corners of the anchor box.
    const flipH = frame.flipH === true;
    const flipV = frame.flipV === true;
    return {
      ...el,
      frame,
      start: frameCornerEndpoint(frame, 'start', flipH, flipV),
      end: frameCornerEndpoint(frame, 'end', flipH, flipV),
    };
  }
  if (el.type === 'group') {
    // `parseGrpSp` frames a group by its children's bounding box. Re-base
    // the children on the group's own `<a:xfrm>` box instead, which is what
    // the anchor covers; the renderer then scales them by frame / refSize.
    const grpSpPr = child(object, 'grpSpPr');
    const xfrm = grpSpPr ? child(grpSpPr, 'xfrm') : undefined;
    const own = parseXfrm(xfrm, EMU_SCALE);
    if (own.w <= 0 || own.h <= 0) return { ...el, frame };
    const dx = el.frame.x - own.x;
    const dy = el.frame.y - own.y;
    return {
      ...el,
      frame: { ...frame, rotation: 0 },
      data: {
        ...el.data,
        refSize: { w: own.w, h: own.h },
        children: el.data.children.map((c) => translate(c, dx, dy)),
      },
    };
  }
  return { ...el, frame };
}

function translate(el: Element, dx: number, dy: number): Element {
  const frame = { ...el.frame, x: el.frame.x + dx, y: el.frame.y + dy };
  if (el.type !== 'connector') return { ...el, frame };
  const move = (p: typeof el.start) =>
    p.kind === 'free' ? { kind: 'free' as const, x: p.x + dx, y: p.y + dy } : p;
  return { ...el, frame, start: move(el.start), end: move(el.end) };
}

/**
 * Replace every role `ThemeColor` in the element tree — fills, gradient
 * stops, strokes, text runs, markers, group children — with the sRGB the
 * slides renderer would paint for it under `theme`. A generic walk rather
 * than a per-field list so no color-bearing field can be missed.
 */
function resolveThemeColors<T>(value: T, theme: Theme): T {
  if (Array.isArray(value)) {
    return value.map((v) => resolveThemeColors(v, theme)) as T;
  }
  if (value === null || typeof value !== 'object') return value;
  const obj = value as Record<string, unknown>;
  if (
    obj.kind === 'role' &&
    typeof obj.role === 'string' &&
    Object.prototype.hasOwnProperty.call(theme.colors, obj.role)
  ) {
    // Resolve opaque, then carry alpha over: `resolveColor` would fold it
    // into an `rgba()` string, which is not an sRGB hex.
    const { alpha, ...opaque } = obj as ThemeColor & { alpha?: number };
    const hex = resolveColor(opaque as ThemeColor, theme);
    return (alpha != null ? { kind: 'srgb', value: hex, alpha } : { kind: 'srgb', value: hex }) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(obj)) out[key] = resolveThemeColors(v, theme);
  return out as T;
}
