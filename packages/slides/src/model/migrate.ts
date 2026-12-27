import { normalizeCustomShows } from './links';
import type { Guide, GuideAxis, SlidesDocument } from './presentation';
import {
  DOCS_PX_PER_PT,
  MAX_DECK_FONT_SCALE,
  MAX_DECK_SLIDE_HEIGHT,
  MAX_RECENT_COLORS,
} from './presentation';
import type { Fill, GradientFill, ThemeColor } from './theme';
import { DEFAULT_MASTER } from './master';
import { normalizeDeckFonts } from './deck-fonts';
import { generateId } from './element';
import { migrateSections } from './sections';
import { defaultLight } from '../themes/default-light';

/**
 * Renamed layout ids, keyed by their pre-rename value.
 *
 * A `Map`, not an object literal: `layoutId` arrives from stored JSON (and
 * from `PUT /content`, which accepts any non-empty string), so an object
 * lookup would resolve `"constructor"` / `"__proto__"` / `"toString"` off
 * `Object.prototype` and hand a function — or `Object.prototype` itself — back
 * as the migrated layout id.
 */
const LAYOUT_ID_MIGRATIONS = new Map<string, string>([
  ['title', 'title-slide'],
]);

/**
 * Migrate just the document metadata: fill defaults and preserve the
 * optional fields (`unit`, `pxPerPt`, `slideHeight`, `firstSlideNumber`,
 * `recentColors`, `fonts`) that would otherwise be dropped on every read. Split out of
 * {@link migrateDocument} so `SlidesStore.readMeta()` can migrate meta
 * without scaffolding a whole default document (themes / masters / …).
 */
export function migrateMeta(rawMeta: unknown): import('./presentation').Meta {
  const m = rawMeta as any;
  const meta: import('./presentation').Meta = {
    title: m?.title ?? 'Untitled presentation',
    themeId: m?.themeId ?? 'default-light',
    masterId: m?.masterId ?? 'default',
  };
  // Preserve the optional unit field if present and valid.
  if (m?.unit === 'in' || m?.unit === 'cm') {
    meta.unit = m.unit;
  }
  // Preserve the deck-DPI font scale. PPTX-imported decks set this
  // from `<p:sldSz>`; without the migrate-time copy the field is
  // dropped on every Yorkie read and the renderer falls back to the
  // 96-DPI docs default — which is exactly the original bug.
  // Clamped to the value at which {@link deckFontScale} saturates, so the
  // stored number never exceeds what any reader would honour.
  if (typeof m?.pxPerPt === 'number' && Number.isFinite(m.pxPerPt) && m.pxPerPt > 0) {
    meta.pxPerPt = Math.min(MAX_DECK_FONT_SCALE * DOCS_PX_PER_PT, m.pxPerPt);
  }
  // Preserve the per-deck logical height. Like pxPerPt, non-16:9 decks
  // set this from `<p:sldSz>`; without the migrate-time copy the field is
  // dropped on every Yorkie read and the deck renders stretched into the
  // default 1080 canvas — the exact distortion this field fixes.
  if (
    typeof m?.slideHeight === 'number' &&
    Number.isFinite(m.slideHeight) &&
    m.slideHeight > 0
  ) {
    // Clamped like {@link deckSlideHeight}: `meta` is written by peers and by
    // `PUT .../content` with no band of its own.
    meta.slideHeight = Math.min(MAX_DECK_SLIDE_HEIGHT, m.slideHeight);
  }
  if (Number.isInteger(m?.firstSlideNumber) && m.firstSlideNumber !== 1) {
    // PowerPoint takes 0 to 9999.
    meta.firstSlideNumber = Math.min(9999, Math.max(0, m.firstSlideNumber));
  }
  // Preserve recent colors. Re-enforce the same normalization `pushRecent`
  // applies on write (lower-case, de-dupe most-recent-first, cap at
  // MAX_RECENT_COLORS) so an externally-authored or pre-cap deck can't
  // surface a malformed list.
  if (Array.isArray(m?.recentColors)) {
    const seen = new Set<string>();
    const colors: string[] = [];
    for (const c of m.recentColors) {
      if (typeof c !== 'string') continue;
      const norm = c.toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      colors.push(norm);
      if (colors.length >= MAX_RECENT_COLORS) break;
    }
    if (colors.length > 0) meta.recentColors = colors;
  }
  const customShows = normalizeCustomShows(m?.customShows);
  if (customShows.length > 0) meta.customShows = customShows;
  const fonts = normalizeDeckFonts(m?.fonts);
  if (fonts.length > 0) meta.fonts = fonts;
  return meta;
}

export function migrateDocument(input: unknown): SlidesDocument {
  const raw = input as any;
  const meta = migrateMeta(raw?.meta);
  const themes = Array.isArray(raw?.themes) && raw.themes.length > 0
    ? raw.themes
    : [defaultLight];
  const masters = Array.isArray(raw?.masters) && raw.masters.length > 0
    ? raw.masters.map(migrateMaster)
    : [DEFAULT_MASTER];
  const layouts = Array.isArray(raw?.layouts) ? raw.layouts.map(migrateLayout) : [];
  const slides = Array.isArray(raw?.slides) ? raw.slides.map(migrateSlide) : [];
  // Pre-ruler decks did not carry `guides`. Default to an empty array
  // so consumers downstream never see undefined and the read-path stays
  // shape-stable across pre- / post-v0.4.2 documents.
  const guides = Array.isArray(raw?.guides) ? raw.guides.map(migrateGuide) : [];
  // Reconcile `meta.themeId` / `meta.masterId` against the arrays resolved
  // above. `migrateMeta` alone cannot: it sees no themes, so it falls back to
  // the hard-coded 'default-light' / 'default' ids, and a customized or
  // partially migrated deck may carry neither — `getActiveTheme(doc)` then
  // throws at render time. `ensureSlidesRoot` performs the same repair in the
  // CRDT, but a share-link **viewer** mount skips it (a write the Yorkie auth
  // webhook refuses), so this read-path pass is what keeps that mount
  // renderable.
  //
  // The reconciliation target is the first entry with a *string* id, not
  // `themes[0].id`. The arrays are forced non-empty above, so the index is
  // safe, but their entries come off `raw` — an `any` read from the CRDT,
  // where any collaborator can write `{ name: 'x' }` with no id at all.
  // Assigning that `undefined` to a `string` field is worse than leaving the
  // mismatch: `getActiveTheme` matches `undefined === undefined` and resolves
  // the id-less entry, so a malformed deck renders from a theme with no
  // palette instead of failing with the error that names the id. With no
  // usable id anywhere, leave `meta` as `migrateMeta` resolved it.
  const firstStringId = (entries: Array<{ id?: unknown }>): string | undefined =>
    entries.find((e) => typeof e?.id === 'string' && e.id.length > 0)?.id as
      | string
      | undefined;
  if (!themes.some((t: { id?: string }) => t.id === meta.themeId)) {
    const themeId = firstStringId(themes);
    if (themeId !== undefined) meta.themeId = themeId;
  }
  if (!masters.some((m: { id?: string }) => m.id === meta.masterId)) {
    const masterId = firstStringId(masters);
    if (masterId !== undefined) meta.masterId = masterId;
  }
  const sections = migrateSections(raw?.sections);
  return { meta, themes, masters, layouts, slides, guides, ...(sections.length > 0 && { sections }) };
}

/**
 * Normalise an arbitrary guide-shaped value into a well-typed
 * `Guide`. Two hardenings vs. raw shape pass-through:
 *
 * - **id**: synthesised when missing or non-string. Without this the
 *   editor's hit-test treats a guide-shaped object as targetable
 *   (axis + position are enough) but moveGuide / removeGuide call
 *   into the store with `undefined`, which then throws
 *   `Guide not found: undefined`.
 * - **position**: only accepted if finite. `NaN` / `Infinity` would
 *   otherwise propagate into the snap engine's `Math.abs(diff)` math
 *   and corrupt drag dx/dy, and into the overlay's
 *   `position * scale` arithmetic.
 */
function migrateGuide(g: any): Guide {
  const id = typeof g?.id === 'string' && g.id.length > 0 ? g.id : generateId();
  const axis: GuideAxis = g?.axis === 'y' ? 'y' : 'x';
  const rawPos = g?.position;
  const position =
    typeof rawPos === 'number' && Number.isFinite(rawPos) ? rawPos : 0;
  return { id, axis, position };
}

function migrateMaster(master: any): any {
  if (master?.staticElements === undefined) return master;
  return { ...master, staticElements: paintableElements(master.staticElements) };
}

function migrateLayout(layout: any): any {
  const out: Record<string, unknown> = {
    id: layout?.id ?? 'blank',
    masterId: layout?.masterId ?? 'default',
    name: layout?.name ?? layout?.id ?? 'Layout',
    placeholders: layout?.placeholders ?? [],
    staticElements: paintableElements(layout?.staticElements),
  };
  if (layout?.background != null) out.background = migrateBackground(layout.background);
  if (layout?.hideMasterShapes === true) out.hideMasterShapes = true;
  return out;
}

/** Deeper nesting than any real decoration; stops a hostile one early. */
const MAX_DECORATION_DEPTH = 32;

/**
 * The entries of a stored element list that every reader can walk. Layout and
 * master decoration paints on each slide using it and has no codec, so an
 * entry a peer wrote without its required parts is dropped here rather than
 * throwing in the renderer.
 */
function paintableElements(raw: any, depth = 0): any[] {
  if (!Array.isArray(raw) || depth > MAX_DECORATION_DEPTH) return [];
  return raw.flatMap((el) => {
    const f = el?.frame;
    if (![f?.x, f?.y, f?.w, f?.h, f?.rotation].every(Number.isFinite)) return [];
    const { data } = el;
    switch (el.type) {
      case 'connector':
        return el.start && el.end && el.arrowheads ? [el] : [];
      case 'group':
        return data ? [{ ...el, data: { ...data, children: paintableElements(data.children, depth + 1) } }] : [];
      case 'text':
        return Array.isArray(data?.blocks) ? [el] : [];
      case 'shape':
        return data && (data.text == null || Array.isArray(data.text.blocks)) ? [migrateElement(el)] : [];
      case 'table':
        return Array.isArray(data?.columnWidths) &&
          Array.isArray(data.rows) &&
          data.rows.every(
            (r: any) => Array.isArray(r?.cells) && r.cells.every((c: any) => c?.style && Array.isArray(c.body?.blocks)),
          )
          ? [el]
          : [];
      case 'image':
        return typeof data?.src === 'string' ? [el] : [];
      default:
        return data ? [el] : [];
    }
  });
}

function migrateSlide(slide: any): any {
  const rawLayoutId =
    typeof slide?.layoutId === 'string' && slide.layoutId.length > 0
      ? slide.layoutId
      : 'blank';
  const layoutId = LAYOUT_ID_MIGRATIONS.get(rawLayoutId) ?? rawLayoutId;
  const migrated: any = {
    id: slide?.id,
    layoutId,
    background: migrateBackground(slide?.background ?? {}),
    elements: Array.isArray(slide?.elements) ? slide.elements.map(migrateElement) : [],
    notes: slide?.notes ?? [],
  };
  // Preserve the optional fields.
  if (slide?.transition != null) migrated.transition = slide.transition;
  if (slide?.animations != null) migrated.animations = slide.animations;
  if (slide?.triggers != null) migrated.triggers = slide.triggers;
  if (slide?.hidden === true) migrated.hidden = true;
  if (typeof slide?.masterId === 'string' && slide.masterId) migrated.masterId = slide.masterId;
  if (slide?.hideMasterShapes === true) migrated.hideMasterShapes = true;
  if (typeof slide?.sectionId === 'string' && slide.sectionId) migrated.sectionId = slide.sectionId;
  return migrated;
}

function migrateBackground(bg: any): { fill?: Fill; image?: any } {
  const out: { fill?: Fill; image?: any } = {};
  // Preserve an absent fill as "inherit" (slide → layout → master →
  // background role). Only wrap a fill that is actually set; never
  // synthesize a white default — an inheriting slide resolves to the
  // `background` role, which is white for default-light, so old decks
  // look identical. A gradient fill routes through `migrateGradientFill`
  // (same split `migrateElement` already uses for shape fills) so it
  // survives instead of being treated as an opaque `ThemeColor`.
  if (bg?.fill != null) {
    out.fill =
      bg.fill?.kind === 'gradient'
        ? migrateGradientFill(bg.fill)
        : wrapColor(bg.fill);
  }
  if (bg?.image != null) out.image = bg.image;
  return out;
}

function migrateElement(el: any): any {
  if (el?.type !== 'shape') return el;
  const data: Record<string, unknown> = { ...el.data };
  if (el.data?.fill != null) {
    data.fill =
      el.data.fill?.kind === 'gradient'
        ? migrateGradientFill(el.data.fill)
        : wrapColor(el.data.fill);
  }
  if (el.data?.stroke != null) {
    data.stroke = { ...el.data.stroke, color: wrapColor(el.data.stroke.color) };
  }
  return { ...el, data };
}

function wrapColor(c: unknown): ThemeColor {
  if (typeof c === 'string') return { kind: 'srgb', value: c };
  if (c && typeof c === 'object' && 'kind' in (c as any)) return c as ThemeColor;
  return { kind: 'role', role: 'background' };
}

/**
 * Normalize a stored gradient fill. Documents written before the radial
 * work carry no `type`; they were all linear, so backfill `type:'linear'`.
 */
export function migrateGradientFill(raw: any): GradientFill {
  return {
    kind: 'gradient',
    type: raw?.type === 'radial' || raw?.type === 'rect' || raw?.type === 'shape' ? raw.type : 'linear',
    angle: typeof raw?.angle === 'number' ? raw.angle : 0,
    center: raw?.center,
    ...(raw?.size ? { size: raw.size } : {}),
    // A stop without a position or a color would throw in the renderer.
    stops: Array.isArray(raw?.stops)
      ? raw.stops.filter((s: any) => Number.isFinite(s?.pos) && s.color?.kind)
      : [],
    ...(raw?.blend === 'bell' ? { blend: raw.blend } : {}),
  };
}
