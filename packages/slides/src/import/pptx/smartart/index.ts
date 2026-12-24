import { presetAdjustmentNames } from '../../../view/canvas/shapes/preset';
import { attr, attrInt, child, children, NS, parseXml } from '../xml';
import { readData } from './data';
import { layOut, type Box } from './layout';
import { adjustmentsOf, bulletLevel, isListed, paragraphsOf, percent } from './text';

const EMU_PER_MM = 36_000;
const EMU_PER_PT = 12_700;

export interface SmartArtParts {
  data: Element;
  layout: Element;
  /** `<dgm:colorsDef>` and `<dgm:styleDef>`. */
  colors?: Element;
  style?: Element;
}

/**
 * The shapes of a SmartArt graphic saved without them, as the shape tree of a
 * slide, for a frame of `cx` by `cy` EMU. Throws when the parts are broken or
 * would take too long. `approximate` when PowerPoint's own may differ: where the
 * size of a text decided something, as here widths are guessed, or where a
 * connector is drawn as a simpler one.
 */
export function layOutSmartArt({ data, layout, colors, style }: SmartArtParts, cx: number, cy: number): { tree: Element; approximate: boolean } {
  if (!(cx > 0 && cy > 0)) throw new RangeError('SmartArt without a size');
  const { boxes, approximate } = layOut(layout, readData(data), cx / EMU_PER_MM, cy / EMU_PER_MM);
  const doc = parseXml(
    `<spTree xmlns:a="${NS.A}"><nvGrpSpPr><cNvPr id="0" name=""/></nvGrpSpPr><grpSpPr/></spTree>`,
  );
  const tree = doc.documentElement;
  const order = (box: Box): number => (box.shape && attrInt(box.shape, 'zOrderOff')) ?? 0;
  const painter = new Painter(labels(colors), labels(style));
  for (const box of [...boxes].sort((a, b) => order(a) - order(b))) {
    const sp = painter.shape(box);
    if (sp) tree.appendChild(doc.importNode(sp, true));
  }
  return { tree, approximate };
}

/** The `<dgm:styleLbl>`s of a definition, by name. */
function labels(definition: Element | undefined): Map<string, Element> {
  return new Map(definition ? children(definition, 'styleLbl').map((el) => [attr(el, 'name') ?? '', el]) : []);
}

const emu = (mm: number): number => {
  const v = Math.round(mm * EMU_PER_MM);
  if (Math.abs(v) > 1e9) throw new RangeError('SmartArt shape too far away');
  return v;
};

class Painter {
  constructor(private readonly colors: Map<string, Element>, private readonly styles: Map<string, Element>) {}

  shape(box: Box): Element | undefined {
    const { shape, path } = box;
    const line = path && !path.closed;
    let type = (shape && attr(shape, 'type')) ?? 'none';
    // A connector that is a shape is an arrow, with a head where one is wanted.
    if (type === 'conn') type = box.params.get('begSty') === 'arr' ? 'leftRightArrow' : 'rightArrow';
    const shown = !box.hidden && !['none', ''].includes(type) && !(shape && ['1', 'true'].includes(attr(shape, 'hideGeom') ?? ''));
    const paragraphs = box.hidden || line ? [] : paragraphsOf(box);
    const hasText = paragraphs.some((p) => p.text.trim());
    if (!shown && !hasText) return undefined;
    // A line may have no width or no height, but a shape has both.
    if (!line && !(box.w > 0 && box.h > 0)) return undefined;

    const turn = box.rotation + (Number(shape && attr(shape, 'rot')) || 0) + (box.pres ? (attrInt(box.pres.prSet, 'custAng') ?? 0) / 60_000 : 0);
    const flip = (name: string, saved: string): string =>
      box.pres && ['1', 'true'].includes(attr(box.pres.prSet, saved) ?? '') ? ` ${name}="1"` : '';
    const xfrm =
      `<a:xfrm rot="${Math.round((((turn % 360) + 360) % 360) * 60_000)}"${flip('flipH', 'custFlipHor')}${flip('flipV', 'custFlipVert')}>` +
      `<a:off x="${emu(box.x)}" y="${emu(box.y)}"/><a:ext cx="${emu(box.w)}" cy="${emu(box.h)}"/></a:xfrm>`;
    const geometry = path ? pathGeometry(box) : shown ? presetGeometry(box, type) : '<a:prstGeom prst="rect"/>';
    const sp = parseXml(
      `<sp xmlns:a="${NS.A}"><nvSpPr><cNvPr id="0" name=""/><cNvSpPr${shown ? '' : ' txBox="1"'}/></nvSpPr>` +
        `<spPr>${xfrm}${geometry}</spPr></sp>`,
    ).documentElement;
    if (shown) this.paint(sp, box, type);
    else append(child(sp, 'spPr')!, '<a:noFill/>');
    if (hasText) sp.appendChild(this.text(sp, box, paragraphs));
    return sp;
  }

  /** The colors and the style of a box, under what a user set on it. */
  private paint(sp: Element, box: Box, type: string): void {
    const spPr = child(sp, 'spPr')!;
    const own = box.pres?.spPr;
    const geometry = own && (child(own, 'prstGeom') ?? child(own, 'custGeom'));
    if (geometry && !box.path) spPr.replaceChild(sp.ownerDocument.importNode(geometry, true), child(spPr, 'prstGeom')!);

    const line = box.path && !box.path.closed;
    const label = box.styleLabel ?? '';
    const look = this.styles.get(label);
    const refs = look && child(look, 'style');
    const color = (list: string): Element | undefined => pick(child(this.colors.get(label) ?? sp, list), box);
    const [fill, stroke, text] = ['fillClrLst', 'linClrLst', 'txFillClrLst'].map(color);
    const custom = (names: string[]): Element | undefined => (own ? children(own).find((el) => names.includes(el.localName)) : undefined);
    const ownFill = custom(['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill']);
    if (line || type === 'line') append(spPr, '<a:noFill/>');
    else if (ownFill) spPr.appendChild(sp.ownerDocument.importNode(ownFill, true));
    const ownLine = custom(['ln']);
    if (ownLine) spPr.appendChild(sp.ownerDocument.importNode(ownLine, true));
    if (line) {
      const ln = ownLine ? child(spPr, 'ln')! : append(spPr, '<a:ln/>');
      if (box.params.get('begSty') === 'arr') append(ln, '<a:headEnd type="arrow"/>');
      if ((box.params.get('endSty') ?? 'arr') === 'arr') append(ln, '<a:tailEnd type="arrow"/>');
    }
    for (const name of ['effectLst', 'scene3d', 'sp3d']) {
      const el = custom([name]) ?? (look && name !== 'effectLst' ? child(look, name) : undefined);
      if (el && children(el).length > 0 && (name !== 'scene3d' || child(look ?? el, 'sp3d')?.firstChild)) {
        spPr.appendChild(sp.ownerDocument.importNode(el, true));
      }
    }

    const style = append(sp, '<style/>');
    const ref = (name: string, absent: string, paint: Element | undefined): void => {
      const known = refs && child(refs, name);
      const el = append(style, `<a:${name} idx="${(known && attr(known, 'idx')) ?? absent}"/>`);
      if (paint) el.appendChild(sp.ownerDocument.importNode(paint, true));
      else for (const c of known ? children(known) : []) el.appendChild(sp.ownerDocument.importNode(c, true));
    };
    ref('lnRef', '2', stroke);
    ref('fillRef', '1', fill);
    ref('effectRef', '0', undefined);
    ref('fontRef', 'minor', text);
  }

  private text(sp: Element, box: Box, paragraphs: ReturnType<typeof paragraphsOf>): Element {
    const { params } = box;
    const nested = paragraphs.some((p) => p.level > 0 || isListed(box, p.level));
    const right = varOf(box, 'dir') === 'rev';
    const align = (nested ? params.get(right ? 'shpTxRTLAlignCh' : 'shpTxLTRAlignCh') ?? (right ? 'r' : 'l') : undefined)
      ?? params.get(right ? 'parTxRTLAlign' : 'parTxLTRAlign') ?? 'ctr';
    const vertical = nested ? params.get('txAnchorVertCh') ?? 't' : params.get('txAnchorVert') ?? 'mid';
    const inset = (side: string): number => Math.round((box.values.get(side) ?? 0) * EMU_PER_PT);
    const body = append(
      sp,
      `<txBody><a:bodyPr wrap="square" lIns="${inset('lMarg')}" tIns="${inset('tMarg')}" rIns="${inset('rMarg')}" bIns="${inset('bMarg')}"` +
        ` anchor="${{ t: 't', b: 'b' }[vertical] ?? 'ctr'}"${params.get('txAnchorHorz') === 'ctr' && align !== 'ctr' ? ' anchorCtr="1"' : ''}` +
        `${box.rotation && params.get('autoTxRot') !== 'none' ? ' upright="1"' : ''}/><a:lstStyle/></txBody>`,
    );
    const custom = box.pres && ['1', 'true'].includes(attr(box.pres.prSet, 'custT') ?? '');
    const bulletFrom = bulletLevel(box);
    paragraphs.forEach(({ el, level }, i) => {
      const size = box.fonts[level === 0 ? 0 : 1];
      const p = body.appendChild(body.ownerDocument.importNode(el, true)) as Element;
      const known = child(p, 'pPr');
      const pPr = known ?? (p.insertBefore(parse('<a:pPr/>', p.ownerDocument), p.firstChild) as Element);
      const bullet = isListed(box, level);
      // Steps of an indent, three quarters of the size and never between two.
      const indent = bullet ? Math.floor((size * EMU_PER_PT * 0.75) / 57_150) * 57_150 : 0;
      const depth = bullet ? level + 2 - bulletFrom : 0;
      const set = (name: string, value: string | number): void => {
        if (!pPr.hasAttribute(name)) pPr.setAttribute(name, String(value));
      };
      pPr.setAttribute('lvl', String(level));
      set('marL', indent * depth);
      set('indent', -indent);
      set('algn', { l: 'l', r: 'r' }[align] ?? 'ctr');
      const [spacing, after] = level === 0 ? [percent(box, 'lnSpPar', 90), percent(box, 'lnSpAfParP', 35)] : [percent(box, 'lnSpCh', 90), percent(box, 'lnSpAfChP', 15)];
      const has = (name: string): boolean => children(pPr).some((c) => c.localName.startsWith(name));
      // In the order of the schema, before what is there.
      const first = pPr.firstChild;
      const add = (xml: string): void => void pPr.insertBefore(parse(xml, pPr.ownerDocument), first);
      if (!has('lnSpc')) add(`<a:lnSpc><a:spcPct val="${Math.round(spacing * 100_000)}"/></a:lnSpc>`);
      if (!has('spcBef')) add('<a:spcBef><a:spcPct val="0"/></a:spcBef>');
      if (!has('spcAft')) add(`<a:spcAft><a:spcPct val="${i < paragraphs.length - 1 ? Math.round(after * 100_000) : 0}"/></a:spcAft>`);
      if (!has('bu')) append(pPr, bullet ? '<a:buChar char="&#8226;"/>' : '<a:buNone/>');
      for (const run of children(p)) {
        if (!['r', 'br', 'fld', 'endParaRPr'].includes(run.localName)) continue;
        const props = run.localName === 'endParaRPr' ? run : child(run, 'rPr') ?? (run.insertBefore(parse('<a:rPr/>', run.ownerDocument), run.firstChild) as Element);
        if (!custom || !props.hasAttribute('sz')) props.setAttribute('sz', String(Math.round(size * 100)));
      }
    });
    return body;
  }
}

function varOf(box: Box, name: string): string | undefined {
  for (let b: Box | undefined = box; b; b = b.parent) if (b.vars.has(name)) return b.vars.get(name);
  return undefined;
}

function parse(xml: string, doc: Document): Element {
  const el = parseXml(xml.replace(/^<([\w:]+)/, `<$1 xmlns:a="${NS.A}"`)).documentElement;
  return doc.importNode(el, true);
}
const append = (parent: Element, xml: string): Element => parent.appendChild(parse(xml, parent.ownerDocument)) as Element;

/** The color of a list a box takes, by its place among those of its style (21.4.4.7). */
function pick(list: Element | undefined, { styleIndex, styleCount }: Box): Element | undefined {
  const colors = list ? children(list) : [];
  if (colors.length < 2) return colors[0];
  const [n, method] = [colors.length, attr(list!, 'meth') ?? 'span'];
  if (method === 'repeat') return colors[styleIndex % n];
  if (method === 'cycle') {
    // There and back again.
    const at = styleIndex % (2 * n - 2);
    return colors[at < n ? at : 2 * n - 2 - at];
  }
  const at = styleCount > 1 ? (styleIndex * (n - 1)) / (styleCount - 1) : 0;
  const [from, to] = [colors[Math.floor(at)], colors[Math.ceil(at)]];
  return between(from, to, at - Math.floor(at)) ?? colors[Math.round(at)];
}

/** A color part of the way between two that differ only in their adjustments. */
function between(from: Element, to: Element, share: number): Element | undefined {
  if (share === 0) return from;
  const [a, b] = [children(from), children(to)];
  const alike =
    from.localName === to.localName && attr(from, 'val') === attr(to, 'val') &&
    a.length === b.length && a.every((el, i) => el.localName === b[i].localName);
  if (!alike) return undefined;
  const out = from.cloneNode(true) as Element;
  children(out).forEach((el, i) => {
    const [v, w] = [attrInt(a[i], 'val'), attrInt(b[i], 'val')];
    if (v !== undefined && w !== undefined) el.setAttribute('val', String(Math.round(v + (w - v) * share)));
  });
  return out;
}

function presetGeometry(box: Box, type: string): string {
  if (!/^\w{1,40}$/.test(type)) throw new Error('unknown SmartArt shape');
  const names = presetAdjustmentNames(type);
  const guides = adjustmentsOf(box, type).map((v, i) =>
    v === undefined ? '' : `<a:gd name="${names[i]}" fmla="val ${Math.round(v)}"/>`,
  );
  return `<a:prstGeom prst="${type}"><a:avLst>${guides.join('')}</a:avLst></a:prstGeom>`;
}

function pathGeometry({ x, y, w, h, path }: Box): string {
  const place = ([px, py]: [number, number]): string => `<a:pt x="${emu(px - x)}" y="${emu(py - y)}"/>`;
  const { start, parts, closed } = path!;
  const drawn = parts.map((part) => {
    const tag = part.length === 3 ? 'cubicBezTo' : 'lnTo';
    return `<a:${tag}>${part.map(place).join('')}</a:${tag}>`;
  });
  return (
    `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>` +
    `<a:path w="${emu(w)}" h="${emu(h)}"${closed ? '' : ' fill="none"'}><a:moveTo>${place(start)}</a:moveTo>` +
    `${drawn.join('')}${closed ? '<a:close/>' : ''}</a:path></a:pathLst></a:custGeom>`
  );
}
