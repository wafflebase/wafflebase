import { imageNaturalSize } from '@wafflebase/core/image-size';
import type { SlideParseContext } from './shape';
import { buildGroup, imageContext, parseGradientFill, parseShapeFill, parseShapeStroke, parseSpTree, toPictureColor } from './shape';
import { attr, attrBool, attrInt, child, children, descendant, NS, parseXml } from './xml';
import { parseColorFromContainer } from './color';
import { EMU_PER_INCH, emuToStrokePx, parseXfrm } from './geometry';
import { embedPath, parseBlipFill, type ImageParseContext } from './image';
import { parseRels, relsPathFor, resolveRelsTarget } from './rels';
import { CHARTEX_URI, parseChartExXml } from './chart-ex';
import { readAltText } from './effects';
import { generateId } from '../../model/element';
import {
  autoChartColor,
  BAR_SHAPES,
  compact,
  DISPLAY_UNITS,
  displayUnitName,
  ERROR_AMOUNTS,
  hasAxes,
  LABEL_POSITIONS,
  MARKER_SYMBOLS,
  MAX_CHART_POINTS,
  MAX_LEVELS,
  pictureRef,
  SPLIT_TYPES,
  TICK_MARKS,
  TREND_TYPES,
  writeChartFormat,
  type ChartAxes,
  type ChartAxis,
  type ChartErrorBars,
  type ChartFormat,
  type ChartLabels,
  type ChartLegend,
  type ChartLevel,
  type ChartMarker,
  type ChartPaint,
  type ChartPicture,
  type ChartPlot,
  type ChartPlotType,
  type ChartPoint,
  type ChartRect,
  type ChartSecondPie,
  type ChartSeriesFormat,
  type ChartText,
  type ChartTitle,
  type ChartTrendline,
} from '../../model/chart';
import { formatNumber, isDateFormat } from '../../model/chart-number-format';
import { imageDpi } from '../../model/image-dpi';
import type { Picture } from '../../model/picture';
import { reducesDepth } from '../../view/canvas/chart-deep';
import type {
  ChartElement,
  ChartKind,
  ChartSeries,
  Element as SlideElement,
  Stroke,
} from '../../model/element';
import { representativeColor, type ThemeColor } from '../../model/theme';

export const CHART_URI =
  'http://schemas.openxmlformats.org/drawingml/2006/chart';

/** What one `chartN.xml` is read with. */
export interface ChartContext {
  ctx: SlideParseContext;
  /** Something in the chart is left out or drawn as something simpler. */
  simplified: boolean;
  /** What each `<a:blipFill>` of the part shows, uploaded before it is read. */
  blips?: ChartBlips;
  /** Those that are used, as `data.pictures`. */
  pictures: Picture[];
}

export type ChartBlips = Map<Element, { picture: Picture; w?: number; h?: number }>;

export const chartContext = (ctx: SlideParseContext, blips?: ChartBlips): ChartContext =>
  ({ ctx, blips, simplified: false, pictures: [] });

/** `val` of a child element, the form nearly every chart property has. */
const val = (parent: Element | undefined, name: string): string | undefined => {
  const el = parent && child(parent, name);
  return el ? attr(el, 'val') : undefined;
};

/** The same as a number; some percentages may be written with their sign. */
function numVal(parent: Element | undefined, name: string): number | undefined {
  const raw = val(parent, name)?.trim().replace(/%$/, '');
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** `CT_Boolean`: a present element without `val` is true. */
function boolVal(parent: Element | undefined, name: string): boolean | undefined {
  const el = parent && child(parent, name);
  return el ? (attrBool(el, 'val') ?? true) : undefined;
}

export const oneOf = <T extends string>(v: string | undefined, values: readonly T[]): T | undefined =>
  values.find((x) => x === v);

// -------------------------------------------------------------- cached data

interface Cache {
  values: string[];
  /** `<c:formatCode>`: present for numbers alone. */
  code?: string;
  isNumber: boolean;
}

/**
 * The cached points of a `<c:cat>`, `<c:val>`, `<c:tx>`, …: whichever of
 * `strCache`, `numCache`, `strLit`, `numLit` or a multi-level cache it holds,
 * as a dense array indexed by `<c:pt idx>`.
 *
 * `idx` comes straight from untrusted deck XML. A malformed/adversarial
 * `<c:pt idx="999999999">` must not become a raw array index — that would
 * allocate (and then hole-fill) an array with ~1e9 slots and hang the
 * tab. Any point whose idx is negative or exceeds a sane cap relative to
 * the number of points actually present is dropped instead of trusted;
 * the cap is `max(pts.length, 4096)`, generous headroom for legitimately
 * sparse caches while still bounding the allocation for hostile input.
 */
function readCache(ref: Element | undefined): Cache {
  let cache: Element | undefined;
  for (const name of ['strCache', 'numCache', 'strLit', 'numLit', 'multiLvlStrCache']) {
    cache ??= ref && descendant(ref, name);
  }
  if (!cache) return { values: [], isNumber: false };
  const isNumber = cache.localName.startsWith('num');
  // The innermost level of a multi-level axis comes first.
  const points = children(child(cache, 'lvl') ?? cache, 'pt');
  const max = Math.min(MAX_CHART_POINTS, Math.max(points.length, 4096));
  const values: string[] = [];
  const grow = (length: number) => {
    while (values.length < length) values.push('');
  };
  points.forEach((pt, i) => {
    const raw = attr(pt, 'idx');
    const idx = raw === undefined ? i : Number(raw);
    if (!Number.isInteger(idx) || idx < 0 || idx >= max) return;
    grow(idx + 1);
    values[idx] = child(pt, 'v')?.textContent ?? '';
  });
  const count = numVal(cache, 'ptCount') ?? 0;
  if (count <= max) grow(count);
  const code = child(cache, 'formatCode')?.textContent ?? undefined;
  return { values, isNumber, ...(code ? { code } : {}) };
}

const toNumbers = ({ values }: Cache): (number | null)[] =>
  values.map((s) => {
    const n = s.trim() === '' ? NaN : Number(s);
    return Number.isFinite(n) ? n : null;
  });

/**
 * Series name from `<c:tx>`. Usually a `<c:strRef>`/`<c:strCache>` (or
 * `<c:numCache>`) wrapper, but a series title can also be a literal
 * `<c:tx><c:v>Revenue</c:v></c:tx>` with no cache wrapper at all — fall
 * back to that direct `<c:v>` text so the legend doesn't show "Series 1".
 */
function seriesName(tx: Element | undefined): string | undefined {
  if (!tx) return undefined;
  return readCache(tx).values[0] || child(tx, 'v')?.textContent?.trim() || undefined;
}

// --------------------------------------------------------- paint and text

const AXIS_COLOR: ThemeColor = { kind: 'role', role: 'text', mods: 'tint 75000' };
/** EMU: 0.75 pt, and the 2.25 pt of a line series. */
export const LINE_WIDTH = 9525;
const SERIES_LINE_WIDTH = 28575;

/** `<c:spPr>`: absent keys are automatic, `null` is none. */
export function parsePaint(
  parent: Element | undefined,
  c: ChartContext,
  color: ThemeColor = AXIS_COLOR,
  widthEmu = LINE_WIDTH,
): ChartPaint {
  const spPr = parent && child(parent, 'spPr');
  if (!spPr) return {};
  const ln = child(spPr, 'ln');
  const blip = c.blips?.get(child(spPr, 'blipFill')!);
  const stroke =
    ln && (child(ln, 'noFill') ? null : parseShapeStroke(spPr, c.ctx, { line: { color, widthEmu } }));
  if (stroke && ln && attr(ln, 'w') === undefined) stroke.width = emuToStrokePx(widthEmu, c.ctx.scale);
  return compact<ChartPaint>({
    fill: child(spPr, 'noFill') ? null
      : blip ? pictureRef(color === AXIS_COLOR ? representativeColor(toPictureColor(blip.picture)) : color, listed(blip.picture, c))
      : parseShapeFill(spPr, c.ctx),
    line: stroke,
    picture: blip && parsePictureOptions(child(parent, 'pictureOptions'), blip, parent.localName === 'marker'),
  });
}

/** Index of `picture` among those of the chart. */
function listed(picture: Picture, c: ChartContext): number {
  const known = c.pictures.indexOf(picture);
  return known >= 0 ? known : c.pictures.push(picture) - 1;
}

/** Its own size matters to a picture that is repeated, or a marker. */
function parsePictureOptions(el: Element | undefined, { w, h }: { w?: number; h?: number }, sized: boolean): ChartPicture | undefined {
  const format = val(el, 'pictureFormat');
  const stack = format === 'stack' ? 'stack' : format === 'stackScale' ? 'scale' : undefined;
  const off = (name: string) => (boolVal(el, name) === false ? false : undefined);
  const out = compact<ChartPicture>({
    stack,
    unit: stack === 'scale' ? numVal(el, 'pictureStackUnit') : undefined,
    ...((stack || sized) && { w, h }),
    front: off('applyToFront'), sides: off('applyToSides'), end: off('applyToEnd'),
  });
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Uploads the pictures the fills of a chart part show; those of one bitmap shown alike are one. */
async function readBlips(doc: Document, images: ImageParseContext, frame: { w: number; h: number }): Promise<ChartBlips> {
  const blips: ChartBlips = new Map();
  const known = new Map<string, Picture>();
  const all = doc.getElementsByTagNameNS(NS.A, 'blipFill');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if ((el.parentNode as Element | null)?.localName !== 'spPr') continue;
    const read = await parseBlipFill(el, images, frame);
    if (!read) continue;
    const key = JSON.stringify(read);
    const picture = known.get(key) ?? read;
    known.set(key, picture);
    const path = embedPath(child(el, 'blip'), images);
    const bytes = path ? await images.archive.readBytes(path) : undefined;
    const size = bytes && imageNaturalSize(bytes);
    const dpi = bytes && imageDpi(bytes);
    blips.set(el, {
      picture,
      ...(size && dpi && {
        w: (size.w * (read.crop?.w ?? 1) * EMU_PER_INCH * images.scale.sx) / dpi.x,
        h: (size.h * (read.crop?.h ?? 1) * EMU_PER_INCH * images.scale.sy) / dpi.y,
      }),
    });
  }
  return blips;
}

/** The line of `<c:dropLines>`, gridlines and the like: automatic unless stated. */
export function parseLines(el: Element | undefined, c: ChartContext): Stroke | undefined {
  const line = el && parsePaint(el, c).line;
  if (!el || line === null) return undefined;
  return line ?? autoLine(c);
}

const autoLine = (c: ChartContext): Stroke => ({ color: AXIS_COLOR, width: emuToStrokePx(LINE_WIDTH, c.ctx.scale) });

/** Chart text is of one color: of a gradient or a pattern, its first. */
function textColor(fill: Element, { ctx }: ChartContext): ThemeColor | undefined {
  const color = fill.localName === 'pattFill' ? child(fill, 'fgClr') : fill;
  if (color && fill.localName !== 'gradFill') return parseColorFromContainer(color, ctx.clrMap);
  const gradient = parseGradientFill(fill, ctx.clrMap);
  return gradient && representativeColor(gradient);
}

/** Text properties of a `<c:txPr>` or `<c:rich>` body. */
export function parseText(body: Element | undefined, c: ChartContext): ChartText | undefined {
  if (!body) return undefined;
  const bodyPr = child(body, 'bodyPr');
  const paragraph = child(body, 'p');
  const pPr = paragraph && child(paragraph, 'pPr');
  const run = paragraph && (child(paragraph, 'r') ?? child(paragraph, 'fld'));
  const rot = Number((bodyPr && attr(bodyPr, 'rot')) ?? NaN) / 60_000;
  const vert = bodyPr && attr(bodyPr, 'vert');
  const text: ChartText = {
    // Past a right angle it is Office's marker for "automatic" (-1000 degrees).
    rotation: vert === 'vert270' ? -90 : vert === 'vert' ? 90 : Math.abs(rot) <= 90 ? rot : undefined,
  };
  for (const rPr of [pPr && child(pPr, 'defRPr'), run && child(run, 'rPr')]) {
    if (!rPr) continue;
    const size = Number(attr(rPr, 'sz') ?? NaN) / 100;
    const fill = children(rPr).find((el) => /^(solid|grad|patt|blip)Fill$/.test(el.localName));
    if (fill && fill.localName !== 'solidFill') c.ctx.report.textApproximated += 1;
    const latin = child(rPr, 'latin');
    const face = latin && attr(latin, 'typeface')?.trim();
    Object.assign(text, compact<ChartText>({
      size: size > 0 ? size : undefined,
      bold: attrBool(rPr, 'b'),
      italic: attrBool(rPr, 'i'),
      color: fill && textColor(fill, c),
      font: face
        ? face.startsWith('+')
          ? { kind: 'role', role: face.startsWith('+mj') ? 'heading' : 'body' }
          : { kind: 'family', family: face }
        : undefined,
    }));
  }
  compact(text);
  return Object.keys(text).length > 0 ? text : undefined;
}

/**
 * The words of a `<c:rich>` body, one line per paragraph. `field` resolves the
 * `<a:fld>`s of data labels, whose stored text is only `[VALUE]` and the like.
 */
export function richText(rich: Element, field?: (type: string) => string | undefined): string {
  return children(rich, 'p')
    .map((p) =>
      children(p)
        .map((r) => {
          if (r.localName === 'br') return '\n';
          const text = child(r, 't')?.textContent ?? '';
          return r.localName === 'fld' ? (field?.(attr(r, 'type') ?? '') ?? text) : text;
        })
        .join(''),
    )
    .join('\n')
    .trim();
}

/**
 * `<c:manualLayout>` as shares of the chart. `x` and `y` only when they are
 * positions (`edge`): the other mode moves the thing from an automatic place,
 * which is what data labels alone do (`offset`).
 */
function parseManualLayout(parent: Element | undefined, offset = false): ChartRect | undefined {
  const layout = parent && child(parent, 'layout');
  const manual = layout && child(layout, 'manualLayout');
  if (!manual) return undefined;
  const at = (name: 'x' | 'y') =>
    offset || val(manual, `${name}Mode`) === 'edge' ? numVal(manual, name) : undefined;
  const side = (name: 'w' | 'h', from: number | undefined) => {
    const v = numVal(manual, name);
    // `edge`: the far side rather than the size.
    return v !== undefined && val(manual, `${name}Mode`) === 'edge' ? v - (from ?? 0) : v;
  };
  const [x, y] = [at('x'), at('y')];
  const rect = compact<ChartRect>({ x, y, w: side('w', x), h: side('h', y) });
  return Object.keys(rect).length > 0 ? rect : undefined;
}

function parseTitle(title: Element, c: ChartContext): { content: string; title: ChartTitle } {
  const tx = child(title, 'tx');
  const rich = tx && child(tx, 'rich');
  return {
    content: rich ? richText(rich) : (readCache(tx).values[0] ?? '').trim(),
    title: compact<ChartTitle>({
      ...parsePaint(title, c),
      text: parseText(rich ?? child(title, 'txPr'), c),
      overlay: boolVal(title, 'overlay') || undefined,
      at: parseManualLayout(title),
    }),
  };
}

// ----------------------------------------------------------------- series

interface SeriesNames {
  series: string;
  /** Text of the fields a typed label may hold, for point `i`. */
  field: (type: string, i: number, code: string | undefined) => string | undefined;
}

function parseLabels(
  el: Element | undefined,
  c: ChartContext,
  names?: SeriesNames,
): ChartLabels | undefined {
  if (!el) return undefined;
  if (boolVal(el, 'delete')) return { hidden: true };
  const numFmt = child(el, 'numFmt');
  const numberFormat =
    numFmt && attrBool(numFmt, 'sourceLinked') !== true ? attr(numFmt, 'formatCode') : undefined;
  const tx = child(el, 'tx');
  const rich = tx && child(tx, 'rich');
  const index = numVal(el, 'idx') ?? 0;
  const leaders = child(el, 'leaderLines');
  return compact<ChartLabels>({
    ...parsePaint(el, c),
    value: boolVal(el, 'showVal'),
    category: boolVal(el, 'showCatName'),
    series: boolVal(el, 'showSerName'),
    percent: boolVal(el, 'showPercent'),
    size: boolVal(el, 'showBubbleSize'),
    separator: child(el, 'separator')?.textContent ?? undefined,
    position: oneOf(val(el, 'dLblPos'), LABEL_POSITIONS),
    numberFormat,
    text: parseText(rich ?? child(el, 'txPr'), c),
    custom: rich && richText(rich, (type) => names?.field(type, index, numberFormat)),
    offset: parseManualLayout(el, true),
    leaderLines: boolVal(el, 'showLeaderLines') ? (leaders ? parseLines(leaders, c) : autoLine(c)) : undefined,
  });
}

function parseMarker(el: Element | undefined, c: ChartContext, color: ThemeColor): ChartMarker | undefined {
  if (!el) return undefined;
  const symbol = oneOf(val(el, 'symbol'), MARKER_SYMBOLS) ?? 'auto';
  const paint = parsePaint(el, c, color);
  return compact<ChartMarker>({
    symbol: symbol === 'picture' && !paint.fill ? 'auto' : symbol,
    size: numVal(el, 'size'),
    ...paint,
  });
}

interface ParsedSeries {
  data: ChartSeries;
  format: Omit<ChartSeriesFormat, 'index'>;
  idx: number;
}

function parseSeries(ser: Element, type: ChartPlotType, c: ChartContext, categories: string[]): ParsedSeries {
  const idx = numVal(ser, 'idx') ?? 0;
  const auto = autoChartColor(idx);
  const lined = type === 'line' || type === 'scatter' || type === 'radar';
  const xy = type === 'scatter' || type === 'bubble';
  const name = seriesName(child(ser, 'tx'));
  const cache = readCache((xy ? child(ser, 'yVal') : undefined) ?? child(ser, 'val'));
  const values = toNumbers(cache);
  const paint = parsePaint(ser, c, auto, lined ? SERIES_LINE_WIDTH : LINE_WIDTH);
  const marker = parseMarker(child(ser, 'marker'), c, auto);

  // The one color older clients paint the series in.
  const main = lined ? (paint.line === null ? marker?.fill : paint.line?.color) : paint.fill;
  const color = main && typeof main !== 'string' ? representativeColor(main) : undefined;
  // A plain fill is that color already.
  if (paint.fill && paint.fill.kind !== 'gradient' && !paint.fill.paint) delete paint.fill;

  const total = values.reduce<number>((sum, v) => sum + Math.abs(v ?? 0), 0);
  const range = descendant(ser, 'datalabelsRange');
  const cells = range && readRangeCache(range);
  const names: SeriesNames = {
    series: name ?? '',
    field: (type, i, code) => {
      const v = values[i];
      switch (type) {
        case 'VALUE':
        case 'YVALUE':
          return v == null ? '' : formatNumber(v, code ?? cache.code);
        case 'PERCENTAGE':
          return v == null || !total ? '' : formatNumber(Math.abs(v) / total, code?.includes('%') ? code : '0%');
        case 'CATEGORYNAME':
          return categories[i] ?? '';
        case 'SERIESNAME':
          return name ?? '';
        case 'CELLRANGE':
          return cells?.[i] ?? '';
        default:
          return undefined;
      }
    },
  };

  const points = new Map<number, ChartPoint>();
  const point = (el: Element): ChartPoint | undefined => {
    const index = numVal(el, 'idx');
    if (index === undefined || !Number.isInteger(index) || index < 0 || index >= MAX_CHART_POINTS) return undefined;
    const found = points.get(index) ?? { index };
    points.set(index, found);
    return found;
  };
  for (const dPt of children(ser, 'dPt')) {
    const p = point(dPt);
    if (!p) continue;
    Object.assign(p, compact<Omit<ChartPoint, 'index'>>({
      ...parsePaint(dPt, c, color ?? auto, lined ? SERIES_LINE_WIDTH : LINE_WIDTH),
      explosion: numVal(dPt, 'explosion'),
      marker: parseMarker(child(dPt, 'marker'), c, color ?? auto),
    }));
  }
  const dLbls = child(ser, 'dLbls');
  for (const dLbl of dLbls ? children(dLbls, 'dLbl') : []) {
    const p = point(dLbl);
    if (p) p.labels = parseLabels(dLbl, c, names);
  }

  return {
    idx,
    data: compact<ChartSeries>({ name, values, color }),
    format: compact<Omit<ChartSeriesFormat, 'index'>>({
      ...paint,
      x: xy ? xNumbers(child(ser, 'xVal')) : undefined,
      sizes: type === 'bubble' ? toNumbers(readCache(child(ser, 'bubbleSize'))) : undefined,
      smooth: boolVal(ser, 'smooth') || undefined,
      invertNegative: boolVal(ser, 'invertIfNegative') || undefined,
      explosion: numVal(ser, 'explosion'),
      marker,
      labels: parseLabels(dLbls, c),
      points: points.size > 0 ? [...points.values()] : undefined,
      numberFormat: cache.code,
      trendlines: some(children(ser, 'trendline').flatMap((t) => parseTrendline(t, auto, c) ?? [])),
      errorBars: some(children(ser, 'errBars').flatMap((e) => parseErrorBars(e, c) ?? [])),
      shape: oneOf(val(ser, 'shape'), BAR_SHAPES),
    }),
  };
}

const some = <T>(list: T[]): T[] | undefined => (list.length > 0 ? list : undefined);

function parseTrendline(el: Element, auto: ThemeColor, c: ChartContext): ChartTrendline | undefined {
  const type = oneOf(val(el, 'trendlineType') ?? 'linear', TREND_TYPES);
  if (!type) return undefined;
  const label = child(el, 'trendlineLbl');
  return compact<ChartTrendline>({
    type,
    name: child(el, 'name')?.textContent || undefined,
    line: parsePaint(el, c, auto).line,
    order: type === 'poly' ? numVal(el, 'order') : undefined,
    period: type === 'movingAvg' ? numVal(el, 'period') : undefined,
    forward: numVal(el, 'forward') || undefined,
    backward: numVal(el, 'backward') || undefined,
    intercept: numVal(el, 'intercept'),
    equation: boolVal(el, 'dispEq') || undefined,
    rSquared: boolVal(el, 'dispRSqr') || undefined,
    label: parseLabels(label, c),
  });
}

function parseErrorBars(el: Element, c: ChartContext): ChartErrorBars | undefined {
  const amount = oneOf(val(el, 'errValType') ?? 'fixedVal', ERROR_AMOUNTS);
  if (!amount) return undefined;
  const lengths = (name: string) => (amount === 'cust' && child(el, name) ? toNumbers(readCache(child(el, name))) : undefined);
  return compact<ChartErrorBars>({
    direction: oneOf(val(el, 'errDir'), ['x', 'y']),
    sides: oneOf(val(el, 'errBarType'), ['plus', 'minus']),
    amount,
    value: numVal(el, 'val'),
    plus: lengths('plus'),
    minus: lengths('minus'),
    noEndCap: boolVal(el, 'noEndCap') || undefined,
    line: parsePaint(el, c).line,
  });
}

/** Horizontal values, unless the file gives words there: then 1, 2, 3, … */
function xNumbers(xVal: Element | undefined): (number | null)[] | undefined {
  const cache = readCache(xVal);
  return cache.isNumber ? toNumbers(cache) : undefined;
}

/** `<c15:dlblRangeCache>`: the cells whose text labels show. */
function readRangeCache(range: Element): string[] {
  const out: string[] = [];
  const cache = descendant(range, 'dlblRangeCache');
  for (const pt of cache ? children(cache, 'pt') : []) {
    const idx = Number(attr(pt, 'idx') ?? NaN);
    if (Number.isInteger(idx) && idx >= 0 && idx < MAX_CHART_POINTS) out[idx] = child(pt, 'v')?.textContent ?? '';
  }
  return out;
}

// ------------------------------------------------------------------- axes

/** `<c:dispUnits>` */
function parseUnits(units: Element | undefined, c: ChartContext): Pick<ChartAxis, 'displayUnit' | 'unitLabel'> {
  if (!units) return {};
  const custom = numVal(units, 'custUnit');
  const displayUnit = custom ?? DISPLAY_UNITS.get(child(units, 'builtInUnit') && (val(units, 'builtInUnit') ?? 'thousands'));
  const label = child(units, 'dispUnitsLbl');
  if (!label) return { displayUnit };
  const { content, title } = parseTitle(label, c);
  // A number has no name, not even one that is a built-in unit.
  const factor = custom !== undefined && displayUnitName(custom) ? `x ${custom}` : undefined;
  return { displayUnit, unitLabel: compact({ ...title, content: content || factor }) };
}

function parseAxis(el: Element | undefined, type: ChartAxis['type'], c: ChartContext): ChartAxis {
  if (!el) return { type };
  const scaling = child(el, 'scaling');
  const title = child(el, 'title');
  const parsedTitle = title && parseTitle(title, c);
  const numFmt = child(el, 'numFmt');
  const crosses = val(el, 'crosses');
  const between = val(el, 'crossBetween');
  const minorTicks = oneOf(val(el, 'minorTickMark'), TICK_MARKS);
  return compact<ChartAxis>({
    type,
    hidden: boolVal(el, 'delete') || undefined,
    min: numVal(scaling, 'min'),
    max: numVal(scaling, 'max'),
    majorUnit: type === 'value' ? numVal(el, 'majorUnit') : undefined,
    minorUnit: type === 'value' ? numVal(el, 'minorUnit') : undefined,
    logBase: numVal(scaling, 'logBase'),
    reversed: val(scaling, 'orientation') === 'maxMin' || undefined,
    crosses: crosses === 'min' || crosses === 'max' ? crosses : numVal(el, 'crossesAt'),
    between: between === undefined ? undefined : between !== 'midCat',
    tickMarks: oneOf(val(el, 'majorTickMark'), TICK_MARKS),
    minorTickMarks: minorTicks === 'none' ? undefined : minorTicks,
    tickLabels: oneOf(val(el, 'tickLblPos'), ['low', 'high', 'none']),
    labelInterval: numVal(el, 'tickLblSkip'),
    dateUnit: oneOf(val(el, 'baseTimeUnit'), ['days', 'months', 'years']),
    ...parseUnits(child(el, 'dispUnits'), c),
    numberFormat: numFmt && attrBool(numFmt, 'sourceLinked') !== true ? attr(numFmt, 'formatCode') : undefined,
    text: parseText(child(el, 'txPr'), c),
    line: parsePaint(el, c).line,
    flatLevels: boolVal(el, 'noMultiLvlLbl') || undefined,
    gridlines: parseLines(child(el, 'majorGridlines'), c),
    minorGridlines: parseLines(child(el, 'minorGridlines'), c),
    title: parsedTitle && { ...parsedTitle.title, content: parsedTitle.content || 'Axis Title' },
  });
}

/** Excel counts from 1900 or, in `date1904` files, 1462 days later. */
const DATE_1904_OFFSET = 1462;

/** Category labels as the axis shows them, and their dates if they are ones. */
function parseCategories(
  plots: { el: Element; type: ChartPlotType }[],
  axis: ChartAxis,
  date1904: boolean,
): { labels: string[]; dates?: number[]; code?: string; levels?: ChartLevel[] } {
  const sources = plots.flatMap(({ el, type }) =>
    children(el, 'ser').map((ser) => child(ser, type === 'scatter' || type === 'bubble' ? 'xVal' : 'cat')),
  );
  const source = sources.find((s) => s !== undefined);
  const cache = readCache(source);
  if (!cache.isNumber) {
    const nested = source && descendant(source, 'multiLvlStrCache');
    // A group starts at each point an outer level names.
    const levels = (nested ? children(nested, 'lvl') : []).slice(1, 1 + MAX_LEVELS).map((lvl): ChartLevel =>
      children(lvl, 'pt')
        .map((pt) => ({ index: Number(attr(pt, 'idx') ?? NaN), label: child(pt, 'v')?.textContent ?? '' }))
        .filter(({ index }) => Number.isInteger(index) && index >= 0 && index < cache.values.length)
        .sort((a, b) => a.index - b.index),
    );
    return { labels: cache.values, ...(levels.length > 0 && { levels }) };
  }
  const code = axis.numberFormat ?? cache.code ?? (axis.type === 'date' ? 'm/d/yyyy' : undefined);
  const shift = date1904 && isDateFormat(code) ? DATE_1904_OFFSET : 0;
  const numbers = toNumbers(cache).map((n) => n && n + shift);
  return {
    labels: numbers.map((n, i) => (n === null ? cache.values[i] : formatNumber(n, code))),
    ...(axis.type === 'date' && numbers.every((n) => n !== null) ? { dates: numbers, code } : {}),
  };
}

// ------------------------------------------------------------------ plots

/** Plot elements we draw. */
const PLOTS = new Map<string, ChartPlotType>([
  ['barChart', 'bar'], ['bar3DChart', 'bar'],
  ['lineChart', 'line'], ['line3DChart', 'line'],
  ['areaChart', 'area'], ['area3DChart', 'area'],
  ['pieChart', 'pie'], ['pie3DChart', 'pie'], ['ofPieChart', 'pie'],
  ['doughnutChart', 'doughnut'],
  ['scatterChart', 'scatter'],
  ['bubbleChart', 'bubble'],
  ['radarChart', 'radar'],
  ['stockChart', 'line'],
  ['surfaceChart', 'surface'], ['surface3DChart', 'surface'],
]);

/** The closest kind older clients know. */
export const KINDS: Record<ChartPlotType, ChartKind> = {
  bar: 'column', line: 'line', area: 'area', pie: 'pie',
  doughnut: 'pie', scatter: 'line', bubble: 'line', radar: 'line', surface: 'line',
  waterfall: 'column', funnel: 'bar', treemap: 'pie', sunburst: 'pie', boxWhisker: 'column', histogram: 'column',
};

function parsePlot(el: Element, type: ChartPlotType, c: ChartContext): Omit<ChartPlot, 'series'> {
  const split = el.localName === 'ofPieChart';
  const custom = split ? child(el, 'custSplit') : undefined;
  const upDown = child(el, 'upDownBars');
  const upDownPaint = (name: string) => {
    const bars = upDown && child(upDown, name);
    return bars && parsePaint(bars, c);
  };
  const bandFmts = child(el, 'bandFmts');
  const grouping = oneOf(val(el, 'grouping'), ['clustered', 'stacked', 'percentStacked', 'standard']);
  const scatter = type === 'scatter' ? (val(el, 'scatterStyle') ?? 'marker') : undefined;
  const radar = type === 'radar' ? val(el, 'radarStyle') : undefined;
  const round = type === 'pie' || type === 'doughnut';
  return compact<Omit<ChartPlot, 'series'>>({
    type,
    horizontal: (type === 'bar' && val(el, 'barDir') === 'bar') || undefined,
    grouping,
    varyColors: (boolVal(el, 'varyColors') ?? round) || undefined,
    gapWidth: type === 'bar' || split ? numVal(el, 'gapWidth') : undefined,
    // The bars of a 3-D stack stand on each other without being told to.
    overlap: type !== 'bar' ? undefined
      : el.localName === 'bar3DChart' && grouping?.toLowerCase().includes('stacked') ? 100 : numVal(el, 'overlap'),
    holeSize: type === 'doughnut' ? numVal(el, 'holeSize') : undefined,
    firstAngle: round ? numVal(el, 'firstSliceAng') : undefined,
    markers:
      (type === 'line' ? boolVal(el, 'marker')
        : type === 'radar' ? radar === 'marker'
          : scatter !== undefined ? !['none', 'line', 'smooth'].includes(scatter) : undefined) || undefined,
    filled: radar === 'filled' || undefined,
    bubbleScale: type === 'bubble' ? numVal(el, 'bubbleScale') : undefined,
    sizeIsWidth: (type === 'bubble' && val(el, 'sizeRepresents') === 'w') || undefined,
    showNegativeBubbles: (type === 'bubble' && boolVal(el, 'showNegBubbles')) || undefined,
    stock: el.localName === 'stockChart' || undefined,
    dropLines: parseLines(child(el, 'dropLines'), c),
    highLowLines: parseLines(child(el, 'hiLowLines'), c),
    upDownBars: upDown && compact({ gapWidth: numVal(upDown, 'gapWidth'), up: upDownPaint('upBars'), down: upDownPaint('downBars') }),
    seriesLines: parseLines(child(el, 'serLines'), c),
    second: split
      ? compact<ChartSecondPie>({
          kind: val(el, 'ofPieType') === 'bar' ? 'bar' : 'pie',
          split: oneOf(val(el, 'splitType'), SPLIT_TYPES),
          at: numVal(el, 'splitPos'),
          points: some((custom ? children(custom, 'secondPiePt') : []).flatMap((p) => Number(attr(p, 'val') ?? NaN)).filter(Number.isInteger)),
          size: numVal(el, 'secondPieSize'),
        })
      : undefined,
    solid: el.localName.endsWith('3DChart') || undefined,
    gapDepth: numVal(el, 'gapDepth'),
    shape: oneOf(val(el, 'shape'), BAR_SHAPES),
    wireframe: boolVal(el, 'wireframe') || undefined,
    bands: some((bandFmts ? children(bandFmts, 'bandFmt') : []).flatMap((b) => {
      const index = numVal(b, 'idx');
      return index === undefined ? [] : [{ index, ...parsePaint(b, c) }];
    })),
    labels: parseLabels(child(el, 'dLbls'), c),
  });
}

const LEGEND_POS = new Map<string | undefined, ChartElement['data']['legend']>([
  ['t', 'top'], ['b', 'bottom'], ['l', 'left'], ['r', 'right'], ['tr', 'right'],
]);

function parseLegend(legend: Element, c: ChartContext): ChartLegend {
  const hidden = children(legend, 'legendEntry')
    .filter((e) => boolVal(e, 'delete'))
    .flatMap((e) => numVal(e, 'idx') ?? []);
  return compact<ChartLegend>({
    ...parsePaint(legend, c),
    text: parseText(child(legend, 'txPr'), c),
    overlay: boolVal(legend, 'overlay') || undefined,
    at: parseManualLayout(legend),
    corner: val(legend, 'legendPos') === 'tr' || undefined,
    hidden: hidden.length > 0 ? hidden : undefined,
  });
}

/**
 * Map a parsed `chartN.xml` Document to `ChartElement['data']`, or
 * `undefined` when it has a plot we do not draw (the caller then inserts a
 * placeholder + bumps the report): leaving one plot of a chart out would show
 * a wrong chart. Frame/position is owned by the host `<p:graphicFrame>`.
 */
export function parseChartXml(
  chartDoc: Document,
  ctx: SlideParseContext,
  blips?: ChartBlips,
  /** The chart comes with a palette (its colors part). */
  palette = false,
): ChartElement['data'] | undefined {
  const c = chartContext(ctx, blips);
  const chart = descendant(chartDoc, 'chart');
  const plotArea = chart ? child(chart, 'plotArea') : undefined;
  if (!chart || !plotArea) return undefined;
  const space = child(chartDoc, 'chartSpace');

  const plotEls = children(plotArea).filter((el) => /Chart$/.test(el.localName));
  const plots = plotEls.flatMap((el) => {
    const type = PLOTS.get(el.localName);
    return type ? [{ el, type }] : [];
  });
  if (plots.length === 0 || plots.length < plotEls.length) return undefined;

  // Plots on the same axes make a group: the primary one, then the secondary.
  const axisEls = new Map<string | undefined, Element>();
  for (const el of children(plotArea)) if (/Ax$/.test(el.localName)) axisEls.set(val(el, 'axId'), el);
  const groups: { key: string; axes: ChartAxes }[] = [];
  const groupOf = (el: Element, type: ChartPlotType): number => {
    const own = children(el, 'axId').flatMap((id) => axisEls.get(attr(id, 'val')) ?? []);
    const depth = own.find((a) => a.localName === 'serAx');
    const isX = (a: Element) =>
      type === 'scatter' || type === 'bubble' ? /^[bt]$/.test(val(a, 'axPos') ?? '') : a.localName !== 'valAx' && a !== depth;
    const category = own.find(isX) ?? (type === 'scatter' || type === 'bubble' ? own[0] : undefined);
    // Files without `axId`s still have axes to take.
    const loose = (name: RegExp) => (own.length > 0 ? undefined : [...axisEls.values()].find((a) => name.test(a.localName)));
    const x = category ?? loose(/^(cat|date)Ax$/);
    const y = own.find((a) => a !== category && a.localName === 'valAx') ?? loose(/^valAx$/);
    const key = `${x ? val(x, 'axId') : ''}|${y ? val(y, 'axId') : ''}`;
    const known = groups.findIndex((g) => g.key === key);
    if (known >= 0) return known;
    if (groups.length === 2) {
      // The schema lets a file have more, but a chart has one or two ([MS-XLS] 2.2.3.5).
      c.simplified = true;
      return 1;
    }
    const xType = type === 'scatter' || type === 'bubble' ? 'value' : x?.localName === 'dateAx' ? 'date' : 'category';
    return groups.push({
      key,
      axes: compact<ChartAxes>({
        category: parseAxis(x, xType, c),
        value: parseAxis(y, 'value', c),
        depth: depth && parseAxis(depth, 'series', c),
      }),
    }) - 1;
  };
  const groupIndex = plots.map(({ el, type }) => (hasAxes(type) ? groupOf(el, type) : undefined));

  const firstAxis = groups[0]?.axes.category ?? { type: 'category' };
  const { labels: categories, dates, code: dateCode, levels } = parseCategories(plots, firstAxis, boolVal(space, 'date1904') ?? false);
  for (const { axes } of groups) {
    if (axes.category.type === 'date' && dates) Object.assign(axes.category, { dates, numberFormat: dateCode });
    if (axes.category.type === 'category' && levels) axes.category.levels = levels;
  }

  const series: ChartSeries[] = [];
  const formatted = plots.map(({ el, type }, i): ChartPlot => {
    const parsed = children(el, 'ser')
      .map((ser) => ({ order: numVal(ser, 'order') ?? 0, ...parseSeries(ser, type, c, categories) }))
      .sort((a, b) => a.order - b.order);
    return {
      ...parsePlot(el, type, c),
      ...(groupIndex[i] ? { axes: groupIndex[i] } : {}),
      series: parsed.map(({ data, format, idx }) => {
        const index = series.push(data) - 1;
        return { index, ...(idx !== index && idx >= 0 ? { autoColor: idx } : {}), ...format };
      }),
    };
  });
  // An axis with no format of its own shows numbers as its first series does.
  groups.forEach(({ axes }, g) => {
    const mine = formatted.filter((p) => (p.axes ?? 0) === g);
    if (axes.value.numberFormat || mine.some((p) => p.grouping === 'percentStacked')) return;
    const code = mine.flatMap((p) => p.series).find((s) => s.numberFormat)?.numberFormat;
    if (code) axes.value.numberFormat = code;
  });

  const old = formatted.find((p) => p.type === 'bar') ?? formatted[0];
  const data: ChartElement['data'] = compact<ChartElement['data']>({
    kind: old.horizontal ? 'bar' : KINDS[old.type],
    grouping: old.grouping,
    categories,
    series,
  });

  const titleEl = child(chart, 'title');
  const title = titleEl && parseTitle(titleEl, c);
  // One series gives the chart its name, unless the title was deleted.
  const single = series.length === 1 ? series[0].name : undefined;
  const content = title
    ? title.content || single || 'Chart Title'
    : boolVal(chart, 'autoTitleDeleted') === false ? single : undefined;
  if (content) data.title = content;

  const legendEl = child(chart, 'legend');
  // `none` rather than nothing, for which older clients draw one.
  data.legend = legendEl ? (LEGEND_POS.get(val(legendEl, 'legendPos') ?? 'r') ?? 'right') : 'none';
  if (groups[0]?.axes.value.gridlines) data.showGridlines = true;

  const area = parsePaint(space, c);
  const at = parseManualLayout(plotArea);
  const layout = child(plotArea, 'layout');
  const manual = layout && child(layout, 'manualLayout');
  const plotPaint = compact({
    ...parsePaint(plotArea, c),
    at,
    inner: (at && val(manual, 'layoutTarget') === 'inner') || undefined,
  });
  const blanks = val(chart, 'dispBlanksAs');
  const view = child(chart, 'view3D');
  const deep = plots.some(({ el, type }) => type === 'surface' || el.localName.endsWith('3DChart'));
  const wall = (name: string) => {
    const paint = deep ? parsePaint(child(chart, name), c) : {};
    return Object.keys(paint).length > 0 ? paint : undefined;
  };
  const table = child(plotArea, 'dTable');
  const format = compact<ChartFormat>({
    plots: formatted,
    axes: groups.map((g) => g.axes),
    view3d: deep && view
      ? compact({
          rotX: numVal(view, 'rotX'),
          rotY: numVal(view, 'rotY'),
          rightAngles: boolVal(view, 'rAngAx') || undefined,
          perspective: numVal(view, 'perspective'),
          height: numVal(view, 'hPercent'),
          depth: numVal(view, 'depthPercent'),
        })
      : undefined,
    floor: wall('floor'),
    sideWall: wall('sideWall'),
    backWall: wall('backWall'),
    table: table && compact({
      ...parsePaint(table, c),
      text: parseText(child(table, 'txPr'), c),
      horizontal: boolVal(table, 'showHorzBorder') || undefined,
      vertical: boolVal(table, 'showVertBorder') || undefined,
      outline: boolVal(table, 'showOutline') || undefined,
      keys: boolVal(table, 'showKeys') || undefined,
    }),
    text: space && parseText(child(space, 'txPr'), c),
    title: title && Object.keys(title.title).length > 0 ? title.title : undefined,
    legend: legendEl && parseLegend(legendEl, c),
    area: Object.keys(area).length > 0 ? area : undefined,
    plotArea: Object.keys(plotPaint).length > 0 ? plotPaint : undefined,
    blanks: blanks === 'zero' || blanks === 'span' ? blanks : undefined,
    shades: (!palette && hasStyle2(space) && takesRounds(formatted, series)) || undefined,
  });
  data.format = writeChartFormat(format);
  if (c.pictures.length > 0) data.pictures = c.pictures;
  if (c.simplified || reducesDepth(data, format)) ctx.report.chartsSimplified++;
  return data;
}

/** Chart style 2, the default; newer files name it 102 as well. */
function hasStyle2(space: Element | undefined): boolean {
  const style = space && descendant(space, 'style');
  return !style || [2, 102].includes(Number(attr(style, 'val')));
}

/** Whether there are more automatic colors than one round through the accents before the last. */
function takesRounds(plots: ChartPlot[], series: ChartSeries[]): boolean {
  return plots.some((p) =>
    p.series.some((s) => (s.autoColor ?? s.index) >= 5 || (p.varyColors && series[s.index].values.length >= 6)),
  );
}

/**
 * Grey placeholder rect for a `<p:graphicFrame>` this importer can't
 * paint natively — an unsupported chart plot family, a missing/malformed
 * chart part, or (via `shape.ts`'s dispatcher) a non-chart, non-table
 * graphicData kind such as a diagram/SmartArt or an OLE object.
 * Exported so `shape.ts` can reuse the exact same rect rather than
 * duplicating the literal.
 */
export function graphicFramePlaceholder(
  graphicFrame: Element,
  ctx: SlideParseContext,
): SlideElement {
  const xfrm = parseXfrm(child(graphicFrame, 'xfrm'), ctx.scale);
  return {
    id: generateId(),
    type: 'shape',
    frame: xfrm,
    data: {
      kind: 'rect',
      fill: { kind: 'srgb', value: '#E6E6E6' },
      stroke: { color: { kind: 'srgb', value: '#B0B0B0' }, width: 1 },
    },
  };
}

/**
 * Parse a `<p:graphicFrame>` whose `graphicData@uri` is a chart URI, the
 * classic or the 2014 one. Resolves `<c:chart r:id>` → `ppt/charts/chartN.xml`, maps it, and
 * positions the resulting ChartElement with the frame's xfrm. Falls back
 * to the picture the file has for it (`fallback`), or else a placeholder, when
 * the part is missing or the plot family is unsupported; both are reported.
 */
export async function parseChartFrame(
  graphicFrame: Element,
  ctx: SlideParseContext,
  fallback?: () => Promise<SlideElement[]>,
): Promise<SlideElement[]> {
  const unsupported = async (): Promise<SlideElement[]> => {
    ctx.report.unsupportedCharts++;
    const picture = (await fallback?.()) ?? [];
    return picture.length > 0 ? picture : [graphicFramePlaceholder(graphicFrame, ctx)];
  };
  const graphicData = descendant(graphicFrame, 'graphicData');
  const chartRef = descendant(graphicFrame, 'chart');
  // Match image.ts's `parseBlipFill` technique: try the namespace-aware
  // lookup first so a deck that binds the relationships namespace to a
  // prefix other than the conventional `r:` still resolves, then fall
  // back to the literal `r:id` (and bare `id`) attribute names.
  const rid = chartRef
    ? chartRef.getAttributeNS(NS.R, 'id') ||
      attr(chartRef, 'r:id') ||
      attr(chartRef, 'id') ||
      undefined
    : undefined;
  const rel = rid ? ctx.rels.get(rid) : undefined;
  if (!rel) return unsupported();
  const partPath = resolveRelsTarget(ctx.slidePartPath, rel.target);
  // A missing part, malformed XML (parseXml throws on `<parsererror>`),
  // or any other unexpected failure while reading/mapping the chart part
  // must not abort the whole import — fall back to the same placeholder
  // path used for a missing/unsupported part.
  let data: ChartElement['data'] | undefined;
  const xfrm = parseXfrm(child(graphicFrame, 'xfrm'), ctx.scale);
  let doc: Document | undefined;
  let own: SlideParseContext = ctx;
  try {
    const xml = await ctx.archive.readText(partPath);
    doc = xml ? parseXml(xml) : undefined;
    own = await partContext(partPath, ctx);
    const parse = graphicData?.getAttribute('uri') === CHARTEX_URI ? parseChartExXml : parseChartXml;
    const palette = [...own.rels.values()].some((r) => r.type === 'chartColorStyle');
    data = doc && parse(doc, ctx, await readBlips(doc, imageContext(own), xfrm), palette);
  } catch {
    data = undefined;
  }
  if (!doc || !data) return unsupported();
  const alt = readAltText(graphicFrame);
  if (alt) data.alt = alt;
  ctx.report.importedCharts++;
  const chart: ChartElement = { id: generateId(), type: 'chart', frame: xfrm, data };
  const space = child(doc, 'chartSpace');
  const ref = space && child(space, 'userShapes');
  const shapes = ref ? await parseUserShapes(ref, xfrm, own) : [];
  // What is drawn on a chart moves and scales with it, which is what a group is.
  return [shapes.length > 0 ? buildGroup([chart, ...shapes], xfrm) : chart];
}

/** `ctx` for what a part other than the slide refers to. */
async function partContext(path: string, ctx: SlideParseContext): Promise<SlideParseContext> {
  const rels = await ctx.archive.readText(relsPathFor(path));
  return { ...ctx, slidePartPath: path, rels: rels ? parseRels(rels) : new Map(), animTargets: undefined, groupFill: undefined };
}

/** The shapes of the `<c:userShapes>` part, in slide px; `ctx` is that of the chart part. */
async function parseUserShapes(
  ref: Element,
  frame: { x: number; y: number; w: number; h: number },
  ctx: SlideParseContext,
): Promise<SlideElement[]> {
  const rel = ctx.rels.get(ref.getAttributeNS(NS.R, 'id') || attr(ref, 'r:id') || '');
  try {
    if (!rel) throw new Error('no such relationship');
    const path = resolveRelsTarget(ctx.slidePartPath, rel.target);
    const xml = await ctx.archive.readText(path);
    if (!xml) throw new Error(`no ${path}`);
    const root = parseXml(xml).documentElement;
    const tree = root.ownerDocument.createElement('spTree');
    for (const anchor of children(root)) {
      const shape = children(anchor).find((el) => SHAPES.has(el.localName));
      const from = child(anchor, 'from');
      const to = child(anchor, 'to');
      const ext = child(anchor, 'ext');
      const at = (el: Element | undefined, name: string) => Number((el && child(el, name)?.textContent) || NaN);
      const [x, y] = [at(from, 'x') * frame.w, at(from, 'y') * frame.h];
      const [w, h] = to
        ? [at(to, 'x') * frame.w - x, at(to, 'y') * frame.h - y]
        : [(attrInt(ext!, 'cx') ?? NaN) * ctx.scale.sx, (attrInt(ext!, 'cy') ?? NaN) * ctx.scale.sy];
      // A frame in it could name this very chart; Office puts none there.
      if (!shape || ![x, y, w, h].every(Number.isFinite)) {
        ctx.report.chartsSimplified++;
        continue;
      }
      anchorTo(shape, { x: (frame.x + x) / ctx.scale.sx, y: (frame.y + y) / ctx.scale.sy, w: w / ctx.scale.sx, h: h / ctx.scale.sy });
      tree.appendChild(shape);
    }
    for (const el of Array.from(tree.getElementsByTagName('*'))) if (el.localName === 'graphicFrame') el.parentNode?.removeChild(el);
    return await parseSpTree(tree, await partContext(path, ctx));
  } catch (err) {
    console.warn('pptx import: could not read the shapes over a chart:', err);
    ctx.report.chartsSimplified++;
    return [];
  }
}

const SHAPES = new Set(['sp', 'grpSp', 'cxnSp', 'pic']);

/** Its anchor says where a shape is; its own `<a:xfrm>` is of the last time it was edited. */
function anchorTo(shape: Element, box: { x: number; y: number; w: number; h: number }): void {
  const doc = shape.ownerDocument;
  const make = (parent: Element, name: string, first = false): Element => {
    const known = child(parent, name);
    if (known) return known;
    const el = doc.createElementNS(NS.A, `a:${name}`);
    return parent.insertBefore(el, first ? parent.firstChild : null);
  };
  const pr = child(shape, shape.localName === 'grpSp' ? 'grpSpPr' : 'spPr') ?? shape.appendChild(doc.createElement('spPr'));
  const xfrm = make(pr, 'xfrm', true);
  const [off, ext] = [make(xfrm, 'off'), make(xfrm, 'ext')];
  off.setAttribute('x', String(Math.round(box.x)));
  off.setAttribute('y', String(Math.round(box.y)));
  ext.setAttribute('cx', String(Math.round(box.w)));
  ext.setAttribute('cy', String(Math.round(box.h)));
}
