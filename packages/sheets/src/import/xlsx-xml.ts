// Shared XLSX part helpers used by the workbook importer, the style-table
// parser and the drawing reader. XLSX parts are namespaced; we match by local
// name so the same code works regardless of prefix.
import { sheetsImportMessages } from './messages';

export function childrenByLocalName(
  parent: Element | Document,
  localName: string,
): Element[] {
  return Array.from(parent.getElementsByTagNameNS('*', localName));
}

export function firstChildByLocalName(
  parent: Element | Document,
  localName: string,
): Element | null {
  return childrenByLocalName(parent, localName)[0] ?? null;
}

/**
 * Returns only the direct child elements with the given local name, filtering
 * out the deeper descendants `getElementsByTagNameNS` also returns.
 */
export function directChildren(parent: Element, localName: string): Element[] {
  return childrenByLocalName(parent, localName).filter(
    (el) => el.parentElement === parent,
  );
}

export function firstDirectChild(
  parent: Element,
  localName: string,
): Element | null {
  return directChildren(parent, localName)[0] ?? null;
}

export function readText(node: Node | null | undefined): string {
  return node?.textContent ?? '';
}

/**
 * Parses an XLSX XML part, throwing on malformed XML.
 */
export function parseXml(xml: string, path: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error(sheetsImportMessages().errors.xlsxBadXml(path));
  }
  return doc;
}

/**
 * Parses an XLSX XML part, returning undefined on malformed XML instead of
 * throwing — for optional parts (e.g. styles) where a failure should degrade
 * gracefully rather than abort the whole import.
 */
export function tryParseXml(xml: string): Document | undefined {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    return undefined;
  }
  return doc;
}

// Excel stores column widths in "character" units and row heights in points;
// convert both to the pixel sizes the worksheet model uses (7px per char at
// the default font; 96/72 DPI ratio for points). A stored width already counts
// the 5px of padding, unlike the one Excel shows (ECMA-376 Part 1, 18.3.1.13).
export function columnWidthToPixels(width: number): number {
  return Math.trunc(((256 * width + Math.trunc(128 / 7)) / 256) * 7);
}
export function pointsToPixels(points: number): number {
  return Math.round((points * 96) / 72);
}

/**
 * Normalizes a zip entry path: forward slashes, no `.`/`..` segments, no
 * leading slash.
 */
export function normalizeZipPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') {
      continue;
    }
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join('/');
}
