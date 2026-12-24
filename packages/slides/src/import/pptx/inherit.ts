import type { CustomShow } from '../../model/links';
import { parseXfrm, type EmuScale } from './geometry';
import { SCHEME_TO_ROLE, type ClrMap } from './color';
import type { Frame } from '../../model/element';
import type { ColorScheme, FontScheme } from '../../model/theme';
import type { ThemeScriptFonts } from './font';
import type { TextParseContext } from './text';
import { attr, child, children, NS } from './xml';

/**
 * PPTX property inheritance.
 *
 * A placeholder on a slide takes whatever it leaves unsaid from the matching
 * placeholder on its layout, then from the one on the master, then (for text)
 * from the master's `<p:txStyles>` and the presentation's defaults. Every
 * level spells its properties with the same elements, so the cascade is
 * resolved on the XML: {@link mergeProps} overlays the levels into one
 * element, and the ordinary property parsers read that.
 */

/** Children that replace each other: setting one drops the inherited other. */
const EXCLUSIVE_CHILDREN: readonly (readonly string[])[] = [
  ['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill'],
  ['buNone', 'buAutoNum', 'buChar', 'buBlip'],
  ['buClr', 'buClrTx'],
  ['buSzPct', 'buSzPts', 'buSzTx'],
  ['buFont', 'buFontTx'],
  ['noAutofit', 'normAutofit', 'spAutoFit'],
  ['effectLst', 'effectDag'],
  ['uFill', 'uFillTx'],
  ['uLn', 'uLnTx'],
];

/** Children merged property by property instead of being replaced whole. */
const DEEP_CHILDREN = new Set(['defRPr', 'ln']);

/**
 * Overlay property elements, nearest first, into one element: each attribute
 * and child comes from the nearest level that has it. The inputs are left
 * untouched. Returns `undefined` when no level is present.
 */
export function mergeProps(
  levels: ReadonlyArray<Element | undefined>,
): Element | undefined {
  const present = levels.filter((l): l is Element => l !== undefined);
  if (present.length <= 1) return present[0];
  const out = present[present.length - 1].cloneNode(true) as Element;
  for (let i = present.length - 2; i >= 0; i--) overlay(out, present[i]);
  return out;
}

function overlay(base: Element, over: Element): void {
  for (let i = 0; i < over.attributes.length; i++) {
    const a = over.attributes[i];
    if (a.name.startsWith('xmlns')) continue;
    if (a.namespaceURI) base.setAttributeNS(a.namespaceURI, a.name, a.value);
    else base.setAttribute(a.name, a.value);
  }
  for (let i = 0; i < over.childNodes.length; i++) {
    const n = over.childNodes[i];
    if (n.nodeType !== 1) continue;
    const el = n as Element;
    const inherited = child(base, el.localName);
    if (inherited && DEEP_CHILDREN.has(el.localName)) {
      overlay(inherited, el);
      continue;
    }
    const group = EXCLUSIVE_CHILDREN.find((g) => g.includes(el.localName)) ?? [el.localName];
    for (const name of group) {
      for (const old of children(base, name)) base.removeChild(old);
    }
    base.appendChild(base.ownerDocument.importNode(el, true));
  }
}

/** One `<p:sp>` placeholder of a layout or master. */
export interface PlaceholderDef {
  /** Normalized type; an absent `type` attribute is `obj`, as in OOXML. */
  type: string;
  idx: string;
  spPr?: Element;
  txBody?: Element;
}

/** What a layout inherits from its slide master. */
export interface MasterInheritance {
  placeholders: PlaceholderDef[];
  clrMap: ClrMap;
  titleStyle?: Element;
  bodyStyle?: Element;
  otherStyle?: Element;
}

/** Everything a slide's shapes can inherit from. */
export interface Inheritance {
  layout?: PlaceholderDef[];
  master?: MasterInheritance;
  /** `<p:presentation><p:defaultTextStyle>`. */
  defaultTextStyle?: Element;
}

/** The `<p:ph>` of a `<p:sp>` / `<p:pic>` / `<p:graphicFrame>` / `<p:cxnSp>`. */
export function placeholderOf(el: Element): Element | undefined {
  for (let i = 0; i < el.childNodes.length; i++) {
    const n = el.childNodes[i];
    if (n.nodeType !== 1 || !(n as Element).localName.startsWith('nv')) continue;
    const nvPr = child(n as Element, 'nvPr');
    if (nvPr) return child(nvPr, 'ph');
  }
  return undefined;
}

/** Collect the placeholders of a layout's or master's `<p:cSld>`. */
export function collectPlaceholders(root: Element): PlaceholderDef[] {
  const cSld = child(root, 'cSld');
  const spTree = cSld ? child(cSld, 'spTree') : undefined;
  if (!spTree) return [];
  const out: PlaceholderDef[] = [];
  for (const sp of children(spTree, 'sp')) {
    const ph = placeholderOf(sp);
    if (!ph) continue;
    out.push({
      type: attr(ph, 'type') ?? 'obj',
      idx: attr(ph, 'idx') ?? '0',
      spPr: child(sp, 'spPr'),
      txBody: child(sp, 'txBody'),
    });
  }
  return out;
}

/** The master has five placeholders; every other type draws on one of them. */
function masterType(type: string): string {
  switch (type) {
    case 'title':
    case 'ctrTitle':
      return 'title';
    case 'dt':
    case 'ftr':
    case 'sldNum':
    case 'hdr':
      return type;
    default:
      return 'body';
  }
}

/**
 * The layout placeholder a slide placeholder stands for. `idx` names it;
 * producers also leave `idx` off or renumber it, so the type (with
 * `ctrTitle` = `title`, and an untyped placeholder = `body`) is the fallback.
 */
function matchLayout(
  defs: readonly PlaceholderDef[],
  type: string | undefined,
  idx: string,
): PlaceholderDef | undefined {
  const own = type ?? 'obj';
  const kind = masterType(own);
  const sameKind = defs.filter((d) => masterType(d.type) === kind);
  if (kind === 'title') return sameKind[0];
  return (
    sameKind.find((d) => d.idx === idx) ??
    sameKind.find((d) => d.type === own) ??
    (own === 'obj' || own === 'body'
      ? sameKind.find((d) => d.type === 'obj' || d.type === 'body')
      : undefined)
  );
}

/** A slide placeholder with the definitions it inherits from. */
export interface ResolvedPlaceholder {
  /** The slide's own type, else the layout's, else `obj`. */
  type: string;
  idx: string;
  /** Layout, then master: nearest first. */
  sources: PlaceholderDef[];
}

export function resolvePlaceholder(
  ph: Element,
  inherit: Inheritance | undefined,
): ResolvedPlaceholder {
  const ownType = attr(ph, 'type');
  const idx = attr(ph, 'idx') ?? '0';
  const layout = inherit?.layout && matchLayout(inherit.layout, ownType, idx);
  const type = ownType ?? layout?.type ?? 'obj';
  const master = inherit?.master?.placeholders.find((d) => d.type === masterType(type));
  return {
    type,
    idx,
    sources: [layout, master].filter((d): d is PlaceholderDef => d !== undefined),
  };
}

/**
 * A placeholder's frame. The nearest `<a:xfrm>` wins, and an `<a:off>` or
 * `<a:ext>` it leaves out comes from the next one.
 */
export function resolveFrame(
  xfrm: Element | undefined,
  placeholder: ResolvedPlaceholder | undefined,
  scale: EmuScale,
): Frame {
  const chain = [
    xfrm,
    ...(placeholder?.sources ?? []).map((d) => d.spPr && child(d.spPr, 'xfrm')),
  ].filter((x): x is Element => x !== undefined);
  const frame = parseXfrm(chain[0], scale);
  const off = chain.find((x) => child(x, 'off'));
  if (off && off !== chain[0]) {
    const f = parseXfrm(off, scale);
    frame.x = f.x;
    frame.y = f.y;
  }
  const ext = chain.find((x) => child(x, 'ext'));
  if (ext && ext !== chain[0]) {
    const f = parseXfrm(ext, scale);
    frame.w = f.w;
    frame.h = f.h;
  }
  return frame;
}

/**
 * The `<a:lvlNpPr>` containers a text body draws on after its own
 * `<a:lstStyle>`, nearest first. Placeholders use the master's `<p:txStyles>`
 * slot for their type; everything else uses the presentation defaults.
 */
export function inheritedListStyles(
  placeholder: ResolvedPlaceholder | undefined,
  inherit: Inheritance | undefined,
): Element[] {
  const master = inherit?.master;
  const out: Array<Element | undefined> = [];
  if (placeholder) {
    for (const d of placeholder.sources) out.push(d.txBody && child(d.txBody, 'lstStyle'));
    const kind = masterType(placeholder.type);
    out.push(
      kind === 'title'
        ? master?.titleStyle
        : kind === 'body'
          ? master?.bodyStyle
          : master?.otherStyle,
    );
    out.push(inherit?.defaultTextStyle);
  } else {
    out.push(inherit?.defaultTextStyle, master?.otherStyle);
  }
  return out.filter((e): e is Element => e !== undefined);
}

/**
 * A stand-in for `txBody` that holds only its effective `<a:bodyPr>`, for the
 * `detect*` helpers that read body properties off a text body.
 */
export function effectiveBody(
  txBody: Element,
  placeholder: ResolvedPlaceholder | undefined,
): Element {
  const own = child(txBody, 'bodyPr');
  const inherited = (placeholder?.sources ?? []).map(
    (d) => d.txBody && child(d.txBody, 'bodyPr'),
  );
  const merged = mergeProps([own, ...inherited]);
  if (!merged || merged === own) return txBody;
  const shell = txBody.cloneNode(false) as Element;
  shell.appendChild(shell.ownerDocument.importNode(merged, true));
  return shell;
}

/**
 * `<p:style><a:fontRef>` as a list style, so its color and theme font take
 * their place in the cascade: above the inherited defaults, below the
 * shape's own `<a:lstStyle>`.
 */
export function fontRefListStyle(host: Element): Element | undefined {
  const style = child(host, 'style');
  const fontRef = style ? child(style, 'fontRef') : undefined;
  if (!fontRef) return undefined;
  const doc = host.ownerDocument;
  const make = (name: string): Element => doc.createElementNS(NS.A, `a:${name}`);
  const defRPr = make('defRPr');
  const fill = make('solidFill');
  for (let i = 0; i < fontRef.childNodes.length; i++) {
    fill.appendChild(fontRef.childNodes[i].cloneNode(true));
  }
  if (fill.childNodes.length > 0) defRPr.appendChild(fill);
  const idx = attr(fontRef, 'idx');
  if (idx === 'major' || idx === 'minor') {
    for (const [name, slot] of [['latin', 'lt'], ['ea', 'ea'], ['cs', 'cs']]) {
      const face = make(name);
      face.setAttribute('typeface', `${idx === 'major' ? '+mj' : '+mn'}-${slot}`);
      defRPr.appendChild(face);
    }
  }
  if (defRPr.childNodes.length === 0) return undefined;
  const list = make('lstStyle');
  for (let level = 1; level <= 9; level++) {
    const pPr = make(`lvl${level}pPr`);
    pPr.appendChild(defRPr.cloneNode(true));
    list.appendChild(pPr);
  }
  return list;
}

/**
 * The paragraph properties a paragraph at `level` (0-based) starts from: the
 * matching `<a:lvlNpPr>` of every list style, nearest first, each backed by
 * its container's `<a:defPPr>`.
 */
export function levelProps(
  listStyles: ReadonlyArray<Element | undefined>,
  level: number,
): Element | undefined {
  const levels: Array<Element | undefined> = [];
  for (const s of listStyles) {
    if (!s) continue;
    levels.push(child(s, `lvl${level + 1}pPr`), child(s, 'defPPr'));
  }
  return mergeProps(levels);
}

/** OOXML's default run size when no level of the cascade sets `sz`. */
const OOXML_DEFAULT_FONT_SIZE = 18;

/**
 * The inherited half of a {@link TextParseContext}: list styles, theme fonts
 * and the last-resort size and color. Shared by shapes and table cells.
 */
export function textInheritance(
  ctx: {
    inherit?: Inheritance;
    themeFonts?: FontScheme;
    scriptFonts?: ThemeScriptFonts;
    themeColors?: ColorScheme;
    slidePartPath?: string;
    customShows?: readonly CustomShow[];
    clrMap?: ClrMap;
  },
  placeholder?: ResolvedPlaceholder,
): Pick<
  TextParseContext,
  'defaultFontSize' | 'defaultColor' | 'themeFonts' | 'scriptFonts' | 'themeColors' | 'partPath' | 'customShows'
> & {
  listStyles: Element[];
} {
  const tx1 = ctx.clrMap?.get('tx1');
  const role = tx1 !== undefined ? SCHEME_TO_ROLE[tx1] : undefined;
  return {
    listStyles: inheritedListStyles(placeholder, ctx.inherit),
    ...(ctx.themeFonts ? { themeFonts: ctx.themeFonts } : {}),
    scriptFonts: ctx.scriptFonts,
    themeColors: ctx.themeColors,
    partPath: ctx.slidePartPath,
    customShows: ctx.customShows,
    ...(ctx.inherit ? { defaultFontSize: OOXML_DEFAULT_FONT_SIZE } : {}),
    ...(role ? { defaultColor: { kind: 'role', role } } : {}),
  };
}
