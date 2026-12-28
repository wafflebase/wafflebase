import type { CellStyle } from '../model/core/types';
import { resolveCurrencyForLocale, resolveSystemLocale } from '../model/core/locale';
import { clampDecimals, currencyDecimals } from '../model/worksheet/format';
import {
  DefaultCellFontFamily,
  DefaultCellFontSize,
  normalizeCellFontFamily,
  normalizeCellFontSize,
} from '../model/core/cell-font';
import { escapeXml, XmlHeader } from './xlsx-text';

/**
 * What a cell holds, as far as its number format is concerned. The model keeps
 * dates as text, so the value and not only `nf` decides that a cell is a date.
 */
export type XlsxValueKind =
  | 'blank'
  | 'text'
  | 'number'
  | 'date'
  | 'datetime'
  | 'time';

const DateCode = 'yyyy\\-mm\\-dd';
const TimeCode = 'hh:mm:ss';
const DateTimeCode = `${DateCode}\\ ${TimeCode}`;

/** Currency blocks Excel (and our importer) recognize as that currency. */
const CurrencyBlocks: Record<string, string> = {
  USD: '[$$-409]',
  EUR: '[$€-2]',
  GBP: '[$£-809]',
  JPY: '[$¥-411]',
  KRW: '[$₩-412]',
};

function currencyBlock(currency: string, locale: string): string {
  const block = CurrencyBlocks[currency.toUpperCase()];
  if (block) return block;
  const symbol = new Intl.NumberFormat(locale, { style: 'currency', currency })
    .formatToParts(0)
    .find((part) => part.type === 'currency')?.value;
  return `"${(symbol ?? currency).replace(/"/g, '')}"`;
}

/** The Excel format code of a cell, or undefined for General. */
export function numberFormatCode(
  style: CellStyle,
  kind: XlsxValueKind,
  locale: string = resolveSystemLocale(),
): string | undefined {
  if (kind === 'date' || kind === 'datetime' || kind === 'time') {
    if (kind === 'time' || style.nf === 'time') return TimeCode;
    return kind === 'datetime' || style.nf === 'datetime'
      ? DateTimeCode
      : DateCode;
  }

  const fixed = (decimals: number) =>
    decimals > 0 ? `0.${'0'.repeat(decimals)}` : '0';
  const decimals = clampDecimals(style.dp, 2);
  switch (style.nf) {
    case 'plain':
      // Text format on a number would turn the next edit, of a formula too,
      // into text. It only means "keep as typed" on a cell that is text.
      return kind === 'text' ? '@' : undefined;
    case 'number':
      return `#,##${fixed(decimals)}`;
    case 'percent':
      return `${fixed(decimals)}%`;
    case 'scientific':
      return `${fixed(decimals)}E+00`;
    case 'financial':
      return `#,##${fixed(decimals)}_);\\(#,##${fixed(decimals)}\\)`;
    case 'currency':
    case 'accounting': {
      const currency = style.cu ?? resolveCurrencyForLocale(locale);
      let block: string;
      try {
        block = currencyBlock(currency, locale);
      } catch {
        // A code `Intl` rejects: the grid shows the number without a symbol.
        return `#,##${fixed(decimals)}`;
      }
      const digits = `#,##${fixed(
        clampDecimals(style.dp, currencyDecimals(locale, currency)),
      )}`;
      if (style.nf === 'currency') return `${block}${digits}`;
      return `${block}${digits}_);\\(${block}${digits}\\);${block}\\ \\-_)`;
    }
    case 'date':
      return DateCode;
    // The grid shows a bare number as it is under these two; Excel would read
    // it as a day.
    case 'time':
      return kind === 'number' ? undefined : TimeCode;
    case 'datetime':
      return kind === 'number' ? undefined : DateTimeCode;
    default:
      return undefined;
  }
}

/** A stored color as `FFRRGGBB`, or undefined for one Excel cannot hold. */
export function argb(color: string | undefined): string | undefined {
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(
    color?.trim() ?? '',
  )?.[1];
  if (hex) {
    const full = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex.slice(0, 6);
    return `FF${full.toUpperCase()}`;
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(color ?? '');
  if (!rgb) return undefined;
  const channels = rgb
    .slice(1)
    .map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0'));
  return `FF${channels.join('').toUpperCase()}`;
}

/** Index of `xml` in a table of unique entries, added when it is new. */
function intern(table: Map<string, number>, xml: string): number {
  let id = table.get(xml);
  if (id === undefined) table.set(xml, (id = table.size));
  return id;
}

/** Excel calls a file with a longer font name damaged. */
const MaxFontNameLength = 31;
function cutFontName(name: string): string {
  return name.slice(0, MaxFontNameLength).replace(/[\ud800-\udbff]$/, '');
}

const FirstCustomFormat = 164;
/** The grid aligns to the top unless told otherwise; Excel to the bottom. */
const DefaultAlignment = '<alignment vertical="top"/>';

/** Collects the formats of a workbook into `xl/styles.xml`. */
export class XlsxStyleSheet {
  private readonly fonts = new Map<string, number>();
  private readonly fills = new Map<string, number>();
  private readonly borders = new Map<string, number>();
  private readonly formats = new Map<string, number>();
  private readonly xfs = new Map<string, number>();
  private readonly ids = new Map<string, number>();
  private readonly dxfs = new Map<string, number>();

  constructor(private readonly locale?: string) {
    intern(this.fills, '<fill><patternFill patternType="none"/></fill>');
    // Excel reserves the second fill, whatever the file puts there.
    intern(this.fills, '<fill><patternFill patternType="gray125"/></fill>');
    this.idOf({}, 'blank');
  }

  /** The `s` attribute of a cell. 0 is the default format. */
  idOf(style: CellStyle, kind: XlsxValueKind, wrap = false): number {
    const { b, i, u, st, bt, br, bb, bl, tc, bg, al, va, nf, cu, dp, ff, fs } =
      style;
    const key = JSON.stringify([
      [b, i, u, st, bt, br, bb, bl, wrap].map(Boolean),
      [tc, bg, al, va, nf, cu, dp, ff, fs, kind],
    ]);
    let id = this.ids.get(key);
    if (id === undefined) {
      id = intern(this.xfs, this.xf(style, kind, wrap));
      this.ids.set(key, id);
    }
    return id;
  }

  /** The `dxfId` of a conditional format, given its `<dxf>` element. */
  dxfIdOf(xml: string): number {
    return intern(this.dxfs, xml);
  }

  private xf(style: CellStyle, kind: XlsxValueKind, wrap: boolean): string {
    const ink = argb(style.tc);
    const size = normalizeCellFontSize(style.fs) ?? DefaultCellFontSize;
    const family = cutFontName(
      normalizeCellFontFamily(style.ff) ?? DefaultCellFontFamily,
    );
    const font = intern(
      this.fonts,
      '<font>' +
        (style.b ? '<b/>' : '') +
        (style.i ? '<i/>' : '') +
        (style.st ? '<strike/>' : '') +
        (style.u ? '<u/>' : '') +
        `<sz val="${size}"/>` +
        (ink ? `<color rgb="${ink}"/>` : '') +
        `<name val="${escapeXml(family)}"/>` +
        (family === DefaultCellFontFamily ? '<family val="2"/>' : '') +
        '</font>',
    );

    const paint = argb(style.bg);
    const fill = paint
      ? intern(
          this.fills,
          `<fill><patternFill patternType="solid"><fgColor rgb="${paint}"/><bgColor indexed="64"/></patternFill></fill>`,
        )
      : 0;

    const side = (name: string, on: boolean | undefined) =>
      on ? `<${name} style="thin"><color auto="1"/></${name}>` : `<${name}/>`;
    const border = intern(
      this.borders,
      `<border>${side('left', style.bl)}${side('right', style.br)}${side('top', style.bt)}${side('bottom', style.bb)}<diagonal/></border>`,
    );

    const code = numberFormatCode(style, kind, this.locale);
    const format = code ? FirstCustomFormat + intern(this.formats, code) : 0;

    const horizontal =
      style.al === 'left' || style.al === 'center' || style.al === 'right'
        ? ` horizontal="${style.al}"`
        : '';
    const vertical =
      style.va === 'middle'
        ? 'center'
        : style.va === 'bottom'
          ? 'bottom'
          : 'top';
    return (
      `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"` +
      (format ? ' applyNumberFormat="1"' : '') +
      (font ? ' applyFont="1"' : '') +
      (fill ? ' applyFill="1"' : '') +
      (border ? ' applyBorder="1"' : '') +
      ` applyAlignment="1"><alignment${horizontal} vertical="${vertical}"${wrap ? ' wrapText="1"' : ''}/></xf>`
    );
  }

  toXml(): string {
    const list = (name: string, table: Map<string, number>) =>
      `<${name} count="${table.size}">${[...table.keys()].join('')}</${name}>`;
    const formats = [...this.formats]
      .map(
        ([code, id]) =>
          `<numFmt numFmtId="${FirstCustomFormat + id}" formatCode="${escapeXml(code)}"/>`,
      )
      .join('');
    return (
      `${XmlHeader}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      (formats
        ? `<numFmts count="${this.formats.size}">${formats}</numFmts>`
        : '') +
      list('fonts', this.fonts) +
      list('fills', this.fills) +
      list('borders', this.borders) +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1">${DefaultAlignment}</xf></cellStyleXfs>` +
      list('cellXfs', this.xfs) +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      (this.dxfs.size > 0 ? list('dxfs', this.dxfs) : '') +
      '</styleSheet>'
    );
  }
}
