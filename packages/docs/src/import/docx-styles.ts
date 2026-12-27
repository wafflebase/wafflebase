/**
 * Style resolution for the DOCX import.
 *
 * Word keeps most formatting out of the paragraph: it comes from the document
 * defaults, the table style, a `basedOn` chain of paragraph styles and a
 * character style, with direct formatting on top (ECMA-376 §17.7.2). This
 * module merges those layers into one `w:pPr` / `w:rPr`, which the existing
 * property mappers then read as if everything had been direct formatting.
 *
 * The result is written onto the blocks rather than into `Document.styles`:
 * the DOCX exporter, markdown and the content API read blocks only.
 */
import type { HeadingLevel, InlineStyle } from '../model/types.js';
import { EAST_ASIAN } from '../view/drawn-text.js';
import { mapRunProperties } from './docx-style-map.js';
import { overlayTabs } from './docx-tabs.js';
import { W, childElements, childNamed, childVal, intOr, isOn, wAttr } from './docx-xml.js';

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';

/** `themeFontLang/@eastAsia` → the theme's `a:font/@script`. */
const THEME_SCRIPTS: ReadonlyArray<[RegExp, string]> = [
  [/^ko/i, 'Hang'],
  [/^ja/i, 'Jpan'],
  [/^zh-(tw|hk|mo|hant)/i, 'Hant'],
  [/^zh/i, 'Hans'],
];

/** Properties whose attributes merge one by one instead of as a whole. */
const ATTRIBUTE_MERGED = new Set(['spacing', 'ind', 'rFonts']);

/** Attributes that replace a different one set by a lower layer. */
const SUPERSEDES: Record<string, string> = {
  ascii: 'asciiTheme', asciiTheme: 'ascii',
  hAnsi: 'hAnsiTheme', hAnsiTheme: 'hAnsi',
  eastAsia: 'eastAsiaTheme', eastAsiaTheme: 'eastAsia',
  firstLine: 'hanging', hanging: 'firstLine',
  left: 'start', start: 'left',
  right: 'end', end: 'right',
  firstLineChars: 'hangingChars', hangingChars: 'firstLineChars',
  leftChars: 'startChars', startChars: 'leftChars',
  rightChars: 'endChars', endChars: 'rightChars',
};

/** Children that are not formatting of the element they sit in. */
const NOT_FORMATTING = new Set(['rPr', 'sectPr', 'pPrChange', 'rPrChange', 'pStyle', 'rStyle']);

/** Toggle properties: set by both a paragraph and a character style, they cancel. */
const TOGGLES = ['b', 'i', 'strike', 'vanish'];

/** Lay `over`'s properties on top of `base`, in place. */
function overlay(base: Element, over: Element | null): void {
  for (const prop of childElements(over)) {
    if (NOT_FORMATTING.has(prop.localName)) continue;
    const lower = childNamed(base, prop.localName);
    if (lower && ATTRIBUTE_MERGED.has(prop.localName)) {
      const attrs = Array.from({ length: prop.attributes.length }, (_, i) => prop.attributes[i]);
      // All removals first: one element may well carry both of a pair.
      for (const { localName } of attrs) {
        if (SUPERSEDES[localName]) lower.removeAttributeNS(W, SUPERSEDES[localName]);
      }
      for (const { localName, value } of attrs) lower.setAttributeNS(W, `w:${localName}`, value);
      continue;
    }
    const copy = base.ownerDocument!.importNode(prop, true) as Element;
    if (lower && prop.localName === 'tabs') overlayTabs(lower, copy);
    else if (lower) base.replaceChild(copy, lower);
    else base.appendChild(copy);
  }
}

/** Reference from a paragraph (or its style) into `numbering.xml`. */
export interface NumberingRef {
  numId: string;
  /** Absent when only the style names a list: the level is found by style id. */
  level?: number;
  styleId?: string;
  /** Whether the list's indent beats the paragraph style's (§17.9.22). */
  direct: boolean;
}

export interface ResolvedParagraph {
  pPr: Element;
  styleId?: string;
  /** Set when `styles.xml` defines the style, so its name decides the type. */
  kind?: { type: 'paragraph' | 'title' | 'subtitle' | 'heading'; headingLevel?: HeadingLevel };
  numbering?: NumberingRef;
  /** Formatting every run of the paragraph starts from. */
  runBase: Element;
}

function parseXml(xml: string | undefined): Element | null {
  return xml ? new DOMParser().parseFromString(xml, 'text/xml').documentElement : null;
}

export class DocxStyles {
  private readonly styles = new Map<string, Element>();
  private readonly defaultIds = new Map<string, string>();
  private readonly docDefaults: Element | null;
  private readonly fontScheme: Element | null;
  private readonly eastAsianScript?: string;
  private readonly blank: Document;
  private readonly bases = new Map<string, { pPr: Element; rPr: Element }>();
  /** Toggles each run base owes to its paragraph style, not to a lower layer. */
  private readonly styleToggles = new WeakMap<Element, readonly string[]>();
  private readonly plainRuns = new WeakMap<Element, { style: InlineStyle; eastAsian?: string }>();

  constructor(parts: { styles?: string; theme?: string; settings?: string }) {
    this.blank = new DOMParser().parseFromString(`<w:x xmlns:w="${W}"/>`, 'text/xml');
    const root = parseXml(parts.styles);
    this.docDefaults = childNamed(root, 'docDefaults');
    for (const el of childElements(root)) {
      const id = el.localName === 'style' ? wAttr(el, 'styleId') : null;
      if (!id) continue;
      this.styles.set(id, el);
      if (['1', 'true', 'on'].includes(wAttr(el, 'default') ?? '')) {
        this.defaultIds.set(wAttr(el, 'type') ?? 'paragraph', id);
      }
    }
    this.fontScheme = parseXml(parts.theme)?.getElementsByTagNameNS(A, 'fontScheme')[0] ?? null;
    const lang = wAttr(childNamed(parseXml(parts.settings), 'themeFontLang'), 'eastAsia') ?? '';
    this.eastAsianScript = THEME_SCRIPTS.find(([re]) => re.test(lang))?.[1];
  }

  /** Whether the file says what applies where nothing else does, as Word's do. */
  get hasDefaults(): boolean {
    return this.docDefaults !== null;
  }

  /** A style and its ancestors, nearest first. */
  private chain(id: string | null | undefined): Element[] {
    const out: Element[] = [];
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      seen.add(id);
      const el = this.styles.get(id);
      if (!el) break;
      out.push(el);
      id = childVal(el, 'basedOn');
    }
    return out;
  }

  private element(name: string, children: Record<string, Record<string, string>> = {}): Element {
    const el = this.blank.createElementNS(W, `w:${name}`);
    for (const [child, attrs] of Object.entries(children)) {
      const c = this.blank.createElementNS(W, `w:${child}`);
      for (const [k, v] of Object.entries(attrs)) c.setAttributeNS(W, `w:${k}`, v);
      el.appendChild(c);
    }
    return el;
  }

  /** Everything below direct formatting, per paragraph style and table style. */
  private base(styleId: string | undefined, tableStyleId: string | undefined): { pPr: Element; rPr: Element } {
    const key = JSON.stringify([styleId, tableStyleId]);
    const cached = this.bases.get(key);
    if (cached) return cached;
    // What Word uses where nothing says otherwise. Only for files that carry
    // docDefaults, which Word and Google Docs always write: a file without
    // them (this package's own export) leaves its gaps to the named styles.
    const pPr = this.element('pPr', this.docDefaults
      ? { spacing: { before: '0', after: '0', line: '240', lineRule: 'auto' }, widowControl: {} } : {});
    const rPr = this.element('rPr', this.docDefaults
      ? { rFonts: { ascii: 'Times New Roman' }, sz: { val: '20' } } : {});
    overlay(pPr, childNamed(childNamed(this.docDefaults, 'pPrDefault'), 'pPr'));
    overlay(rPr, childNamed(childNamed(this.docDefaults, 'rPrDefault'), 'rPr'));
    const overlayStyle = (id: string | undefined) => {
      for (const el of this.chain(id).reverse()) {
        overlay(pPr, childNamed(el, 'pPr'));
        overlay(rPr, childNamed(el, 'rPr'));
      }
    };
    overlayStyle(tableStyleId);
    const isSet = (name: string) => isOn(childNamed(rPr, name));
    const lower = TOGGLES.filter(isSet);
    overlayStyle(styleId);
    this.styleToggles.set(rPr, TOGGLES.filter((name) => isSet(name) && !lower.includes(name)));
    const made = { pPr, rPr };
    this.bases.set(key, made);
    return made;
  }

  /**
   * The effective properties of a paragraph. `listIndent` supplies the
   * `w:pPr` of its list level, which ranks above the paragraph style only
   * when the paragraph itself, not the style, put it in the list.
   */
  paragraph(
    direct: Element | null,
    tableStyleId?: string,
    listIndent?: (ref: NumberingRef) => Element | null,
  ): ResolvedParagraph {
    const named = childVal(direct, 'pStyle');
    const styleId = named ?? this.defaultIds.get('paragraph');
    const base = this.base(styleId, tableStyleId);
    const numbering = this.numberingRef(direct, styleId);

    const pPr = base.pPr.cloneNode(true) as Element;
    const indent = numbering && listIndent ? childNamed(listIndent(numbering), 'ind') : null;
    if (indent) {
      const wrapper = this.element('pPr');
      wrapper.appendChild(this.blank.importNode(indent, true));
      overlay(pPr, wrapper);
      if (!numbering!.direct) {
        for (const el of this.chain(styleId).reverse()) {
          const own = childNamed(childNamed(el, 'pPr'), 'ind');
          if (!own) continue;
          const styled = this.element('pPr');
          styled.appendChild(this.blank.importNode(own, true));
          overlay(pPr, styled);
        }
      }
    }
    overlay(pPr, direct);
    // The mapper reads the style id for its own fallback.
    if (named) {
      const ref = this.element('pPr', { pStyle: { val: named } });
      pPr.appendChild(this.blank.importNode(ref.firstChild!, true));
    }
    return {
      pPr,
      styleId,
      kind: named && this.styles.has(named) ? this.kindOf(named, pPr) : undefined,
      numbering,
      runBase: base.rPr,
    };
  }

  /**
   * Block type by built-in style name; Word localizes the ids. Some writers
   * localize the name instead and keep the English id, so that counts too.
   */
  private kindOf(styleId: string, pPr: Element): ResolvedParagraph['kind'] {
    // Level 9 is "body text": how a style based on a heading opts out.
    if (childVal(pPr, 'outlineLvl') !== '9') {
      for (const el of this.chain(styleId)) {
        const name = (childVal(el, 'name') ?? '').toLowerCase();
        if (name === 'title' || name === 'subtitle') return { type: name };
        const m = /^heading ([1-9])$/.exec(name) ?? /^heading([1-9])$/i.exec(wAttr(el, 'styleId') ?? '');
        if (m) return { type: 'heading', headingLevel: Math.min(6, Number(m[1])) as HeadingLevel };
      }
    }
    return { type: 'paragraph' };
  }

  private numberingRef(direct: Element | null, styleId: string | undefined): NumberingRef | undefined {
    const own = childNamed(direct, 'numPr');
    const inherited = this.chain(styleId)
      .map((el) => ({ id: wAttr(el, 'styleId') ?? undefined, numPr: childNamed(childNamed(el, 'pPr'), 'numPr') }))
      .filter((s) => s.numPr);
    const ownId = childVal(own, 'numId');
    const source = inherited.find((s) => childVal(s.numPr, 'numId'));
    const numId = ownId ?? childVal(source?.numPr, 'numId');
    // 0 is how a paragraph leaves the list of its style.
    if (!numId || numId === '0') return undefined;
    const ilvl = childVal(own, 'ilvl') ?? (ownId ? '0' : childVal(source?.numPr, 'ilvl'));
    // A list level names the style that joins the list, not one based on it.
    return { numId, level: intOr(ilvl, undefined), styleId: source?.id ?? styleId, direct: ownId !== null };
  }

  /** Inline style of a run with `text`, over its paragraph's `runBase`. */
  run(runBase: Element, direct: Element | null, text: string): InlineStyle {
    let resolved = direct ? undefined : this.plainRuns.get(runBase);
    if (!resolved) {
      const rPr = runBase.cloneNode(true) as Element;
      const character = this.chain(childVal(direct, 'rStyle')).reverse();
      for (const el of character) overlay(rPr, childNamed(el, 'rPr'));
      for (const name of this.styleToggles.get(runBase) ?? []) {
        const set = [...character].reverse().map((el) => childNamed(childNamed(el, 'rPr'), name)).find(Boolean);
        if (set && isOn(set)) rPr.removeChild(childNamed(rPr, name)!);
      }
      overlay(rPr, direct);
      const fonts = childNamed(rPr, 'rFonts');
      const latin = this.font(fonts, 'ascii') ?? this.font(fonts, 'hAnsi');
      const eastAsian = this.font(fonts, 'eastAsia');
      const style = mapRunProperties(rPr);
      const family = latin ?? eastAsian;
      if (family) style.fontFamily = family;
      else delete style.fontFamily;
      resolved = { style, eastAsian };
      if (!direct) this.plainRuns.set(runBase, resolved);
    }
    const style = { ...resolved.style };
    if (resolved.eastAsian && EAST_ASIAN.test(text)) style.fontFamily = resolved.eastAsian;
    return style;
  }

  /** Font size of the default paragraph style, in points. */
  defaultFontSize(): number {
    return this.run(this.base(this.defaultIds.get('paragraph'), undefined).rPr, null, '').fontSize ?? 10;
  }

  /** Whether Word hides the text of a run, or a paragraph's mark (`w:vanish`). */
  isHidden(runBase: Element, direct: Element | null): boolean {
    const own = childNamed(direct, 'vanish');
    if (own) return isOn(own);
    const styled = this.chain(childVal(direct, 'rStyle')).map((el) => childNamed(childNamed(el, 'rPr'), 'vanish')).find(Boolean);
    // A toggle between the paragraph and the character style, as in `run`.
    if (isOn(styled ?? null)) return !this.styleToggles.get(runBase)?.includes('vanish');
    return isOn(childNamed(runBase, 'vanish'));
  }

  private font(fonts: Element | null, slot: 'ascii' | 'hAnsi' | 'eastAsia'): string | undefined {
    const theme = wAttr(fonts, `${slot}Theme`);
    if (theme) {
      const set = childNamed(this.fontScheme, theme.startsWith('major') ? 'majorFont' : 'minorFont');
      if (!/EastAsia$/.test(theme)) return childNamed(set, 'latin')?.getAttribute('typeface') || undefined;
      const named = childNamed(set, 'ea')?.getAttribute('typeface');
      if (named) return named;
      const script = childElements(set).find((f) => f.localName === 'font' && f.getAttribute('script') === this.eastAsianScript);
      return script?.getAttribute('typeface') || undefined;
    }
    return wAttr(fonts, slot) ?? undefined;
  }

  /** `w:tblPr` of a table's style chain, the most basic first. */
  tableProperties(tableStyleId: string | undefined): Element[] {
    return this.chain(tableStyleId).reverse().flatMap((el) => childNamed(el, 'tblPr') ?? []);
  }

  /**
   * What a table style and its ancestors say about one part of a table, the
   * most basic first. `wholeTable` is also what they say outside of any part.
   */
  tableFormats(tableStyleId: string | undefined, part: string): Element[] {
    const styles = this.chain(tableStyleId).reverse();
    const formats = styles.flatMap((el) => childElements(el)
      .filter((child) => child.localName === 'tblStylePr' && wAttr(child, 'type') === part));
    return part === 'wholeTable'
      ? [...styles.filter((el) => childNamed(el, 'tcPr')).map((el) => this.wrap(childNamed(el, 'tcPr')!)), ...formats]
      : formats;
  }

  private wrap(child: Element): Element {
    const el = this.element('tblStylePr');
    el.appendChild(this.blank.importNode(child, true));
    return el;
  }

  /**
   * A table style with what it says about `parts` laid on top, the last one
   * uppermost, as a style paragraphs can be resolved with.
   */
  tablePartStyle(tableStyleId: string | undefined, parts: readonly string[]): string | undefined {
    const formats = parts.flatMap((part) => this.tableFormats(tableStyleId, part));
    const has = (name: string) => formats.some((el) => childNamed(el, name));
    if (!has('pPr') && !has('rPr')) return tableStyleId;
    // No file can hold this character, so none has a style of this name.
    const id = `${tableStyleId}\u0000${parts.join()}`;
    if (!this.styles.has(id)) {
      const style = this.element('style', { basedOn: { val: tableStyleId! }, pPr: {}, rPr: {} });
      for (const name of ['pPr', 'rPr']) {
        for (const el of formats) overlay(childNamed(style, name)!, childNamed(el, name));
      }
      this.styles.set(id, style);
    }
    return id;
  }

  /** The style a table uses: its own, or the document's default. */
  tableStyleId(tblPr: Element | null): string | undefined {
    return childVal(tblPr, 'tblStyle') ?? this.defaultIds.get('table');
  }
}
