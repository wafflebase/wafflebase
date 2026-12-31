import type { ChartTextOptions } from '../model/workbook/chart-options';
import type { ChartCells } from './xlsx-chart-data';
import { escapeXml } from './xlsx-text';

/** Pieces of a chart part that say nothing about charts of one kind. */

export const EmuPerPx = 9525;

/** An empty element with a `val`, or nothing for `undefined`. */
export function v(
  tag: string,
  value: string | number | boolean | undefined,
): string {
  if (value === undefined) return '';
  const text = typeof value === 'boolean' ? String(Number(value)) : String(value);
  return `<c:${tag} val="${escapeXml(text)}"/>`;
}

export function solidFill(color: string, alpha?: number): string {
  const rgb = color.slice(1).toUpperCase();
  return alpha === undefined
    ? `<a:solidFill><a:srgbClr val="${rgb}"/></a:solidFill>`
    : `<a:solidFill><a:srgbClr val="${rgb}"><a:alpha val="${alpha * 100_000}"/></a:srgbClr></a:solidFill>`;
}

export const NoLine = '<a:ln><a:noFill/></a:ln>';

/** Without a color the line takes the automatic one. */
export function line(color: string | undefined, px: number, dash?: string): string {
  return (
    `<a:ln w="${Math.round(px * EmuPerPx)}" cap="rnd">${color ? solidFill(color) : ''}` +
    `${dash ? `<a:prstDash val="${dash}"/>` : ''}<a:round/></a:ln>`
  );
}

export const spPr = (body: string): string =>
  body && `<c:spPr>${body}</c:spPr>`;

export const numFmt = (code: string, isLinked = false): string =>
  `<c:numFmt formatCode="${escapeXml(code)}" sourceLinked="${Number(isLinked)}"/>`;

// --- Text ---------------------------------------------------------------

/** `over` where it says something, else `under`. */
export function inheritText(
  under: ChartTextOptions | undefined,
  over: ChartTextOptions | undefined,
): ChartTextOptions {
  const own = Object.entries(over ?? {}).filter(([, value]) => value !== undefined);
  return { ...under, ...Object.fromEntries(own) };
}

function runProperties(
  tag: 'defRPr' | 'rPr',
  { size, bold, italic, color, font }: ChartTextOptions,
): string {
  const face = font?.trim() ? escapeXml(font.trim()) : undefined;
  return (
    `<a:${tag}${tag === 'rPr' ? ' lang="en-US"' : ''}` +
    (size === undefined ? '' : ` sz="${Math.round(size * 100)}"`) +
    (bold === undefined ? '' : ` b="${Number(bold)}"`) +
    (italic === undefined ? '' : ` i="${Number(italic)}"`) +
    `>${color ? solidFill(color) : ''}` +
    // Korean text goes by the East Asian face.
    (face ? `<a:latin typeface="${face}"/><a:ea typeface="${face}"/>` : '') +
    `</a:${tag}>`
  );
}

const bodyProperties = (rotation: number | undefined): string =>
  rotation === undefined
    ? '<a:bodyPr/>'
    : `<a:bodyPr rot="${Math.round(rotation * 60_000)}" vert="horz"/>`;

export function txPr(
  text: ChartTextOptions | undefined,
  rotation?: number,
): string {
  if (Object.keys(text ?? {}).length === 0 && rotation === undefined) return '';
  return (
    `<c:txPr>${bodyProperties(rotation)}<a:lstStyle/><a:p><a:pPr>` +
    `${runProperties('defRPr', text ?? {})}</a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`
  );
}

/** A title of one paragraph for each of `lines`. */
export function titleXml(
  lines: ReadonlyArray<{ content: string; text: ChartTextOptions }>,
  rotation?: number,
): string {
  const paragraphs = lines.map(
    ({ content, text }) =>
      `<a:p><a:pPr>${runProperties('defRPr', text)}</a:pPr><a:r>${runProperties('rPr', text)}` +
      `<a:t>${escapeXml(content.replace(/\s+/g, ' ').trim())}</a:t></a:r></a:p>`,
  );
  return (
    `<c:title><c:tx><c:rich>${bodyProperties(rotation)}<a:lstStyle/>${paragraphs.join('')}</c:rich></c:tx>` +
    `${v('overlay', false)}</c:title>`
  );
}

// --- References ---------------------------------------------------------

const points = (values: ReadonlyArray<string | null>, codes: string[] = []) =>
  v('ptCount', values.length) +
  values
    .map((value, i) => {
      if (value === null) return '';
      const code = codes[i] ? ` formatCode="${escapeXml(codes[i])}"` : '';
      return `<c:pt idx="${i}"${code}><c:v>${escapeXml(value)}</c:v></c:pt>`;
    })
    .join('');

function numRef(
  formula: string,
  values: ReadonlyArray<string | null> | undefined,
  code: string | undefined,
  codes?: string[],
): string {
  const cache =
    values &&
    `<c:numCache><c:formatCode>${escapeXml(code ?? 'General')}</c:formatCode>${points(values, codes)}</c:numCache>`;
  return `<c:numRef><c:f>${escapeXml(formula)}</c:f>${cache ?? ''}</c:numRef>`;
}

export function valuesRef(
  formula: string,
  values: ReadonlyArray<number | null> | undefined,
  code: string | undefined,
): string {
  const texts = values?.map((value) => (value === null ? null : String(value)));
  return numRef(formula, texts, code);
}

export function cellsRef({ formula, isNumeric, cache }: ChartCells): string {
  const texts = cache?.map((cell) => cell?.text ?? null);
  if (!isNumeric) {
    const cached = texts ? `<c:strCache>${points(texts)}</c:strCache>` : '';
    return `<c:strRef><c:f>${escapeXml(formula)}</c:f>${cached}</c:strRef>`;
  }
  const first = cache?.find((cell) => cell)?.code ?? 'General';
  const codes = cache?.map((cell) => {
    const code = cell?.code ?? 'General';
    return code === first ? '' : code;
  });
  return numRef(formula, texts, first, codes);
}
