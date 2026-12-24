import type { Frame } from '../../model/element.js';
import { isStealth } from '../../model/arrowhead.js';
import type { ArrowheadStyle, ConnectorElement, ConnectorRouting } from '../../model/connector.js';
import { pxToEmu, pxToEmuX, pxToEmuY, radToRot60k } from './units.js';
import { fillXml } from './color.js';
import { effectsToXml } from './effects.js';
import { checkedEffects, turnEffects } from '../../model/effects.js';
import { orientPaint } from '../../model/paint.js';
import { avLstXml, escapeXmlAttr } from './xml.js';
import type { Stroke } from '../../model/element.js';
import { isPresetDash, readDashes } from '../../model/stroke-dash.js';

/**
 * `ConnectorElement.routing` → OOXML `<a:prstGeom prst>`.
 *
 * A `Map` (and read with an explicit fallback below) because `routing` is
 * persisted JSON like every other attribute source here: an object lookup
 * would resolve `constructor` through the prototype chain straight into the
 * `prst` attribute, and an unknown own key would emit `prst="undefined"`.
 */
const ROUTING_PRST = new Map<ConnectorRouting, string>([
  ['straight', 'line'],
  ['elbow', 'bentConnector3'],
  ['curved', 'curvedConnector3'],
]);

const PRESET_FAMILY = new Map<ConnectorRouting, string>([
  ['elbow', 'bentConnector'],
  ['curved', 'curvedConnector'],
]);

/** What the bent and curved connector presets call theirs. */
const CONNECTOR_ADJUSTMENTS = ['adj1', 'adj2', 'adj3'];

/** A connector's `<a:xfrm>` box, with the preset drawn in it if it bends. */
export type ConnectorBox = Frame & {
  bends?: number;
  adj?: number[];
  /** How far its groups turn it. Its effects are stored as they show on the slide. */
  groupRotation?: number;
};

/** The element each end is attached to, and the place of the site in its `<a:cxnLst>`. */
export type ConnectorGlueRefs = Partial<Record<'start' | 'end', { elementId: string; idx: number }>>;

/** `id` is still an element id here; `spTreeXml` puts the shape's number in. */
function glueXml(tag: 'stCxn' | 'endCxn', glue: ConnectorGlueRefs['start']): string {
  return glue ? `<a:${tag} id="${escapeXmlAttr(glue.elementId)}" idx="${glue.idx}"/>` : '';
}

/**
 * Map ArrowheadKind to the OOXML `type` attribute for `<a:headEnd>`/`<a:tailEnd>`.
 *
 * Inverse of the importer's `OOXML_ARROW_TO_KIND` in import/pptx/shape.ts:
 *   triangle  → 'triangle'
 *   stealth   → 'triangle' with `stealth`, checked first
 *   arrow     → 'triangle-open'
 *   diamond   → 'diamond'
 *   oval      → 'circle'
 *
 * Kinds without a distinct OOXML type (`diamond-open`, `circle-open`,
 * `square`, `square-open`) fall back to the closest available OOXML value
 * so they round-trip to the nearest-match kind.
 *
 * A `Map`, not an object literal: `arrowheads.start.kind` is persisted JSON
 * that the content PUT API lets a caller set to any string, and an object
 * lookup consults the prototype chain — a kind of `constructor` would resolve
 * to an inherited `Object.prototype` member, survive the `?? 'triangle'`
 * fallback and be stringified into the `type` attribute. `Map.get` only ever
 * returns an own entry.
 */
const KIND_TO_OOXML = new Map<string, string>([
  ['triangle', 'triangle'],
  ['triangle-open', 'arrow'],
  ['diamond', 'diamond'],
  ['diamond-open', 'diamond'],
  ['circle', 'oval'],
  ['circle-open', 'oval'],
  ['square', 'oval'],
  ['square-open', 'oval'],
]);

/**
 * Map ArrowheadStyle size to the OOXML `w`/`len` attribute value. A head
 * drawn in the app has one size for both.
 *
 * A `Map` for the same prototype-chain reason as {@link KIND_TO_OOXML}.
 */
const SIZE_TO_OOXML = new Map<string, string>([
  ['sm', 'sm'],
  ['md', 'med'],
  ['lg', 'lg'],
]);

export function arrowXml(tag: 'headEnd' | 'tailEnd', a: ArrowheadStyle | undefined): string {
  if (!a) return '';
  const type = isStealth(a) ? 'stealth' : (KIND_TO_OOXML.get(a.kind) ?? 'triangle');
  const len = SIZE_TO_OOXML.get(a.size) ?? 'med';
  const w = SIZE_TO_OOXML.get(a.width ?? a.size) ?? 'med';
  return `<a:${tag} type="${type}" w="${w}" len="${len}"/>`;
}

/**
 * `Stroke.dash` → OOXML `<a:prstDash val>` (`ST_PresetLineDashVal`).
 *
 * A `Map` for the same prototype-chain reason as {@link KIND_TO_OOXML}:
 * `stroke.dash` is persisted JSON the content PUT API lets a caller set to any
 * string, and an object lookup would resolve `constructor` through the
 * prototype chain, survive the `?? 'dash'` fallback and be stringified into
 * the attribute.
 *
 * It lives here rather than beside `lineXml` in `shape.ts` because both the
 * shape and the connector exporter need it and `shape.ts` already imports
 * from this module — the other direction would close a cycle. Absent and
 * `'solid'` emit nothing, which re-imports as no `dash`. An OOXML preset
 * name is written as is; the toolbar's two styles take the closest preset.
 */
const DASH_VAL = new Map<string, string>([
  ['dashed', 'dash'],
  ['dotted', 'sysDot'],
]);

/** `<a:prstDash>` or `<a:custDash>` for a stroke's dash, or `''` for solid/absent. */
export function dashXml(dash: string | undefined, dashes?: Stroke['dashes']): string {
  if (!dash || dash === 'solid') return '';
  if (dash === 'custom') {
    const lengths = readDashes(dashes)?.map((v) => Math.round(v * 100_000)) ?? [];
    const pairs = lengths.flatMap((d, i) => (i % 2 ? [] : `<a:ds d="${d}" sp="${lengths[i + 1]}"/>`));
    return pairs.length > 0 ? `<a:custDash>${pairs.join('')}</a:custDash>` : '';
  }
  const val = isPresetDash(dash) ? dash : (DASH_VAL.get(dash) ?? 'dash');
  return `<a:prstDash val="${val}"/>`;
}

const COMPOUND_VAL = new Map<string | undefined, string>([
  ['double', 'dbl'],
  ['thickThin', 'thickThin'],
  ['thinThick', 'thinThick'],
  ['triple', 'tri'],
]);

export function compoundAttr(compound: Stroke['compound']): string {
  const value = COMPOUND_VAL.get(compound);
  return value ? ` cmpd="${value}"` : '';
}

/** The ` cap`, ` cmpd` and ` algn` of `<a:ln>`, each left out for its default. */
export function capAttr(stroke: Stroke | undefined): string {
  const cap = stroke?.cap === 'round' ? ' cap="rnd"' : stroke?.cap === 'square' ? ' cap="sq"' : '';
  return `${cap}${compoundAttr(stroke?.compound)}${stroke?.align === 'inside' ? ' algn="in"' : ''}`;
}

/** `<a:miter>` / `<a:bevel>`, or `''` for the default join. Follows the dash. */
export function joinXml(stroke: Stroke | undefined): string {
  if (stroke?.join === 'miter') return '<a:miter lim="800000"/>';
  return stroke?.join === 'bevel' ? '<a:bevel/>' : '';
}

/**
 * Serialize a {@link ConnectorElement} to an OOXML `<p:cxnSp>` string.
 *
 * The caller (slide orchestrator) computes `frame` via `computeConnectorFrame`
 * and passes it in, with `flipH`/`flipV` set when the start endpoint lies
 * right of / below the end (see {@link connectorExportFrame}); connectors
 * store `start`/`end` endpoints, not a bounding frame directly.
 *
 * Round-trip fidelity:
 * - attached ends → `<a:stCxn>` / `<a:endCxn>`, from `glue`
 * - `routing` → `<a:prstGeom prst>` via ROUTING_PRST
 * - `stroke.color` → its fill element inside `<a:ln>` (importer reads this)
 * - `stroke.width` → `<a:ln w>` in EMU (uniform px→EMU via pxToEmu)
 * - `stroke.dash` → `<a:prstDash val>` via {@link dashXml} (importer reads this)
 * - `effects` → `<a:effectLst>`
 * - `arrowheads.start` → `<a:headEnd>`, `arrowheads.end` → `<a:tailEnd>`
 * - arrowhead `type` inverts `OOXML_ARROW_TO_KIND` from the importer
 */
export function connectorToXml(el: ConnectorElement, frame: ConnectorBox, glue?: ConnectorGlueRefs): string {
  const family = PRESET_FAMILY.get(el.routing);
  const prst = family && frame.bends ? `${family}${frame.bends}` : (ROUTING_PRST.get(el.routing) ?? 'line');
  const name = escapeXmlAttr(el.id);

  // `flipH`/`flipV` carry the drawing direction: OOXML routes a connector
  // from its box's top-left to bottom-right, and the importer mirrors that
  // corner pair by the flips. Without them a connector drawn right-to-left
  // or bottom-to-top re-imports (and opens in PowerPoint) reversed, its
  // arrowhead on the wrong end.
  const rot = frame.rotation ? ` rot="${radToRot60k(frame.rotation)}"` : '';
  const fh = frame.flipH ? ' flipH="1"' : '';
  const fv = frame.flipV ? ' flipV="1"' : '';
  const xfrm =
    `<a:xfrm${rot}${fh}${fv}>` +
    `<a:off x="${pxToEmuX(frame.x)}" y="${pxToEmuY(frame.y)}"/>` +
    `<a:ext cx="${pxToEmuX(frame.w)}" cy="${pxToEmuY(frame.h)}"/>` +
    `</a:xfrm>`;

  // Build <a:ln>: width + optional fill (stroke color) + dash + arrowheads.
  // Importer's parseShapeStroke reads the fill and <a:prstDash> inside <a:ln>
  // — must emit both when present so color and dash round-trip. `<a:prstDash>`
  // follows the fill and precedes the line ends, which is the order
  // `CT_LineProperties` declares them in.
  const stroke = el.stroke;
  const lnW = stroke ? pxToEmu(stroke.width) : pxToEmu(1);
  // The importer mirrors a gradient and then turns it with the box: undo both.
  const color = stroke ? fillXml(orientPaint(orientPaint(stroke.color, { rotation: -frame.rotation }), { flipH: frame.flipH, flipV: frame.flipV })) : '';
  const dash = dashXml(stroke?.dash, stroke?.dashes);
  const headXml = arrowXml('headEnd', el.arrowheads.start);
  const tailXml = arrowXml('tailEnd', el.arrowheads.end);
  const ln = `<a:ln w="${lnW}"${capAttr(stroke)}>${color}${dash}${joinXml(stroke)}${headXml}${tailXml}</a:ln>`;

  const nv =
    `<p:nvCxnSpPr>` +
    `<p:cNvPr id="0" name="${name}"/>` +
    `<p:cNvCxnSpPr>${glueXml('stCxn', glue?.start)}${glueXml('endCxn', glue?.end)}</p:cNvCxnSpPr>` +
    `<p:nvPr/>` +
    `</p:nvCxnSpPr>`;

  const spPr =
    `<p:spPr>` +
    xfrm +
    `<a:prstGeom prst="${prst}">${avLstXml(frame.adj, CONNECTOR_ADJUSTMENTS)}</a:prstGeom>` +
    ln +
    effectsToXml(turnEffects(checkedEffects(el.effects) ?? {}, -frame.rotation - (frame.groupRotation ?? 0))) +
    `</p:spPr>`;

  return `<p:cxnSp>${nv}${spPr}</p:cxnSp>`;
}
