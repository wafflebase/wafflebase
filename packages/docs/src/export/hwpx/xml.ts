/** Writing OWPML: escaping, attributes and the namespaces of its parts. */

export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>';

/** The `hp:case` branch whose lengths are physical HWPUNIT. */
export const UNIT_CASE_NS = 'http://www.hancom.co.kr/hwpml/2016/HwpUnitChar';
/** The `hp:case` branch that knows outline and list levels 8 to 10. */
export const LEVEL_CASE_NS = 'http://www.hancom.co.kr/hwpml/2016/paragraph';

/** Declared on the root of every content part, as Hangul does. */
export const CONTENT_NAMESPACES = Object.entries({
  ha: 'http://www.hancom.co.kr/hwpml/2011/app',
  hp: 'http://www.hancom.co.kr/hwpml/2011/paragraph',
  hp10: LEVEL_CASE_NS,
  hs: 'http://www.hancom.co.kr/hwpml/2011/section',
  hc: 'http://www.hancom.co.kr/hwpml/2011/core',
  hh: 'http://www.hancom.co.kr/hwpml/2011/head',
  hhs: 'http://www.hancom.co.kr/hwpml/2011/history',
  hm: 'http://www.hancom.co.kr/hwpml/2011/master-page',
  hpf: 'http://www.hancom.co.kr/schema/2011/hpf',
  dc: 'http://purl.org/dc/elements/1.1/',
  opf: 'http://www.idpf.org/2007/opf/',
  ooxmlchart: 'http://www.hancom.co.kr/hwpml/2016/ooxmlchart',
  hwpunitchar: UNIT_CASE_NS,
  epub: 'http://www.idpf.org/2007/ops',
  config: 'urn:oasis:names:tc:opendocument:xmlns:config:1.0',
}).map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`).join(' ');

/**
 * `text` without what XML 1.0 cannot carry even escaped: C0 controls other
 * than tab and line breaks, lone surrogates and the two non-characters. One of
 * them makes the whole part unreadable.
 */
export function stripIllegalXml(text: string): string {
  return text.replace(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
    '',
  );
}

export function escapeXml(text: string): string {
  return stripIllegalXml(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export type Attrs = Record<string, string | number>;

/** One element. Attributes keep the order they are given in. */
export function el(name: string, attrs: Attrs = {}, content = ''): string {
  let open = `<${name}`;
  for (const [key, value] of Object.entries(attrs)) {
    open += ` ${key}="${typeof value === 'number' ? value : escapeXml(value)}"`;
  }
  return content === '' ? `${open}/>` : `${open}>${content}</${name}>`;
}

/** `value` for each of the seven script slots a character shape has. */
export function perScript(value: number): Attrs {
  return Object.fromEntries(
    ['hangul', 'latin', 'hanja', 'japanese', 'other', 'symbol', 'user'].map((slot) => [slot, value]),
  );
}

/** A list with its count, or nothing for an empty one. */
export function countedList(name: string, items: readonly string[]): string {
  return items.length === 0 ? '' : el(name, { itemCnt: items.length }, items.join(''));
}
