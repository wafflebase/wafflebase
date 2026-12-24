import { drawnPieces, listMarkerText, type Inline } from '@wafflebase/docs';
import { chartTexts } from './chart';
import type { ChartElement, Element, TextBody } from './element';
import { flattenElements } from './group';
import { slideMaster, type Slide, type SlidesDocument } from './presentation';

/** The characters a deck draws in one family at one weight and style. */
export interface FontUsage {
  /** Absent for runs without a family, which paint in the docs default. */
  family?: string;
  bold: boolean;
  italic: boolean;
  text: string;
}

/** Glyphs list markers paint that no inline carries. */
const MARKER_TEXT = '•◦▪●○■-–0123456789.()abcdefghijklmnopqrstuvwxyz';

/**
 * Every distinct font family the deck references — the two theme fonts
 * (heading/body) per theme plus every explicit inline `fontFamily`.
 * The frontend loads each into `document.fonts` before export so
 * un-viewed slides (whose lazy Google Fonts never loaded) still render
 * with the right glyphs.
 */
export function collectFontFamilies(doc: SlidesDocument): string[] {
  const families = new Set<string>();
  for (const theme of doc.themes) {
    if (theme.fonts?.heading) families.add(theme.fonts.heading);
    if (theme.fonts?.body) families.add(theme.fonts.body);
  }
  addFamilies(families, textBodies(doc));
  for (const elements of elementLists(doc)) addChartFamilies(families, elements);
  return Array.from(families);
}

/** The explicit font families `elements` paint with. */
export function collectElementFontFamilies(elements: readonly Element[]): string[] {
  const families = new Set<string>();
  addFamilies(families, bodiesIn(elements));
  addChartFamilies(families, elements);
  return Array.from(families);
}

function addChartFamilies(families: Set<string>, elements: readonly Element[]): void {
  for (const data of chartsIn(elements)) {
    for (const { font } of chartTexts(data)) if (font?.kind === 'family') families.add(font.family);
  }
}

/** The explicit font families `blocks` paint with. */
export function collectBlockFontFamilies(blocks: TextBody['blocks']): string[] {
  const families = new Set<string>();
  addFamilies(families, [{ blocks }]);
  return Array.from(families);
}

function addFamilies(families: Set<string>, bodies: Iterable<TextBody>): void {
  for (const body of bodies) {
    for (const block of body.blocks ?? []) {
      // List-item bullets can carry their own font (PPTX `<a:buFont>`),
      // painted by the docs marker path independent of the inlines.
      if (block.marker?.fontFamily) families.add(block.marker.fontFamily);
      for (const inline of block.inlines ?? []) {
        if (inline.style.fontFamily) families.add(inline.style.fontFamily);
        for (const { family } of scriptPieces(inline)) if (family) families.add(family);
      }
    }
  }
}

/** The stretches of a run by face, for a run that has one per script. */
function scriptPieces({ text, style }: Inline): Array<{ text: string; family?: string }> {
  const { eaFontFamily, csFontFamily, caps } = style;
  if (!eaFontFamily && !csFontFamily) return [];
  return drawnPieces(text, { eaFontFamily, csFontFamily, caps }) ?? [];
}

/**
 * The deck's text grouped by (family, bold, italic), each group with its
 * unique characters. Web fonts are split into `unicode-range` subsets, so
 * loading a family completely enough to measure needs the real characters.
 * With `slides`, only what those slides paint, their decoration included.
 */
export function collectFontUsage(doc: SlidesDocument, slides?: readonly Slide[]): FontUsage[] {
  const groups = new Map<string, { usage: FontUsage; chars: Set<string> }>();
  const add = (family: string | undefined, bold: boolean, italic: boolean, text: string) => {
    const key = JSON.stringify([family ?? null, bold, italic]);
    let group = groups.get(key);
    if (!group) {
      group = { usage: { ...(family && { family }), bold, italic, text: '' }, chars: new Set() };
      groups.set(key, group);
    }
    for (const ch of text) group.chars.add(ch);
  };
  for (const body of textBodies(doc, slides)) {
    for (const block of body.blocks ?? []) {
      for (const inline of block.inlines ?? []) {
        const { fontFamily, bold, italic, caps } = inline.style;
        add(fontFamily, !!bold, !!italic, inline.text);
        if (caps) add(fontFamily, !!bold, !!italic, inline.text.toUpperCase());
        for (const piece of scriptPieces(inline)) {
          if (piece.family) add(piece.family, !!bold, !!italic, piece.text);
        }
      }
      if (block.type === 'list-item') {
        const first = block.inlines?.[0]?.style;
        add(block.marker?.fontFamily ?? first?.fontFamily, !!first?.bold, !!first?.italic, MARKER_TEXT + listMarkerText(block));
      }
    }
  }
  for (const elements of elementLists(doc, slides)) {
    for (const data of chartsIn(elements)) {
      for (const { font, bold, italic, content } of chartTexts(data)) {
        if (font?.kind === 'family') add(font.family, !!bold, !!italic, content);
        else {
          // A slide may be on any of the deck's themes; the unused ones cost nothing.
          for (const theme of doc.themes) add(theme.fonts?.[font?.role ?? 'body'], !!bold, !!italic, content);
        }
      }
    }
  }
  return [...groups.values()].map(({ usage, chars }) => ({ ...usage, text: [...chars].join('') }));
}

/**
 * Every text body the deck can paint: slides, then layout and master
 * decoration. With `slides`, theirs only.
 */
function* textBodies(doc: SlidesDocument, slides?: readonly Slide[]): Generator<TextBody> {
  for (const elements of elementLists(doc, slides)) yield* bodiesIn(elements);
}

function* elementLists(doc: SlidesDocument, slides?: readonly Slide[]): Generator<readonly Element[]> {
  for (const { elements } of slides ?? doc.slides) yield elements;
  const layoutIds = slides && new Set(slides.map((s) => s.layoutId));
  const masters = slides && new Set(slides.map((s) => slideMaster(s, doc)));
  for (const layout of doc.layouts ?? []) {
    if (!layoutIds || layoutIds.has(layout.id)) yield layout.staticElements ?? [];
  }
  for (const master of doc.masters ?? []) {
    if (!masters || masters.has(master)) yield master.staticElements ?? [];
  }
}

/** Every text body carried by `elements`: text box, shape, table cell, label. */
function* bodiesIn(elements: readonly Element[]): Generator<TextBody> {
  for (const el of flattenElements(elements)) {
    if (el.type === 'text') yield el.data;
    else if (el.type === 'shape' && el.data.text) yield el.data.text;
    else if (el.type === 'connector' && el.label) yield el.label;
    else if (el.type === 'table') {
      for (const row of el.data.rows) for (const cell of row.cells) yield cell.body;
    }
  }
}

function* chartsIn(elements: readonly Element[]): Generator<ChartElement['data']> {
  for (const el of flattenElements(elements)) if (el.type === 'chart' && el.data) yield el.data;
}
