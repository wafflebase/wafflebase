import { WAFFLEDOCS_MIME, deserializeClipboard as deserializeDocsClipboard } from '@wafflebase/docs';
import type { Element } from '../../../model/element';
import { deckFontsFor, normalizeDeckFonts, type DeckFont } from '../../../model/deck-fonts';
import { collectBlockFontFamilies } from '../../../model/font-usage';

/**
 * Custom MIME type used for slides element clipboard payloads. Phase 4's
 * React wrapper reads/writes the same MIME type, so a copy from the slides
 * demo can paste into the eventual frontend editor and vice versa.
 *
 * The `web ` prefix is required by the W3C Clipboard API for any custom
 * MIME type — without it, Chrome silently rejects the ClipboardItem.
 * See https://w3c.github.io/clipboard-apis/#optional-data-types-x.
 */
export const MIME_TYPE = 'web application/x-wafflebase-slides+json';

const MAGIC = 'wafflebase/slides@v1';

interface Payload {
  magic: string;
  elements: Element[];
  /** Embedded fonts the elements use, for a paste into another deck. */
  fonts?: unknown;
}

/**
 * JSON-encode the given elements for the custom MIME type.
 *
 * Each element's `id` is preserved so the paste path can build a source→new
 * id map and remap attached connector endpoints onto the pasted copies (see
 * {@link pasteElements}). The id is otherwise harmless on paste: `addElement`
 * always overwrites the incoming id with a freshly generated one.
 */
export function serializeElements(
  elements: readonly Element[],
  fonts: readonly DeckFont[] = [],
): string {
  const payload: Payload = {
    magic: MAGIC,
    elements: [...elements],
    ...(fonts.length > 0 && { fonts }),
  };
  return JSON.stringify(payload);
}

/**
 * Parse a JSON payload produced by {@link serializeElements}. Throws if
 * the payload is not JSON or is missing the slides magic.
 */
export function deserializeElements(json: string): Element[] {
  return deserializeClipboard(json).elements;
}

/**
 * {@link deserializeElements} plus the embedded fonts that came along. Any
 * page can write the clipboard, so only valid font entries survive.
 */
export function deserializeClipboard(json: string): {
  elements: Element[];
  fonts: DeckFont[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('clipboard payload is not JSON');
  }
  if (!isPayload(parsed)) {
    throw new Error('clipboard payload missing wafflebase/slides magic');
  }
  return { elements: parsed.elements, fonts: normalizeDeckFonts(parsed.fonts) };
}

function isPayload(v: unknown): v is Payload {
  return (
    typeof v === 'object' &&
    v !== null &&
    (v as { magic?: unknown }).magic === MAGIC &&
    Array.isArray((v as { elements?: unknown }).elements)
  );
}

/** Embedded fonts beside the docs payload of text copied inside a text box. */
export const FONTS_MIME = 'application/x-wafflebase-fonts+json';

/** The entries of `fonts` that the docs text payload in `data` uses. */
function fontsOfDocsPayload(data: DataTransfer, fonts: readonly DeckFont[]): DeckFont[] {
  const json = data.getData(WAFFLEDOCS_MIME);
  if (!json || fonts.length === 0) return [];
  return deckFontsFor(fonts, collectBlockFontFamilies(deserializeDocsClipboard(json).blocks));
}

/** Add the embedded fonts of the text docs just put in `data` to it. */
export function writeTextFonts(data: DataTransfer, fonts: readonly DeckFont[]): void {
  const used = fontsOfDocsPayload(data, fonts);
  if (used.length > 0) data.setData(FONTS_MIME, JSON.stringify(used));
}

/**
 * The embedded fonts that came with the text in `data`. As untrusted as
 * {@link deserializeClipboard}'s: valid entries the text itself uses.
 */
export function readTextFonts(data: DataTransfer): DeckFont[] {
  try {
    return fontsOfDocsPayload(data, normalizeDeckFonts(JSON.parse(data.getData(FONTS_MIME))));
  } catch {
    return []; // none, or not JSON
  }
}
