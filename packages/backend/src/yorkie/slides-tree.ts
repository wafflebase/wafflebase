/**
 * Yorkie root <-> slides `SlidesDocument` serialization for the backend.
 *
 * Unlike docs (whose body is a Yorkie `Tree` CRDT), slides bodies live as
 * plain JSON on the Yorkie root. The frontend's `slides-view.tsx` writes
 * imported decks by direct property assignment on the root proxy:
 *
 *     doc.update((r) => {
 *       r.meta = { title, themeId, masterId };
 *       r.themes = ...;
 *       r.masters = ...;
 *       r.layouts = ...;
 *       r.slides = ...;
 *     });
 *
 * This module mirrors that pattern for backend callers (the v1 REST
 * content endpoint). The contract is **destructive replace** — incoming
 * fields overwrite whatever is on the root, and `meta` is rewritten as a
 * fresh object so stale theme/master ids cannot leak from a prior write.
 */
import { migrateMeta, migrateSections } from '@wafflebase/slides';
import type { Guide, Master, Meta, Section, Theme } from '@wafflebase/slides';
import type { SlidesDocument, SlidesLayout, SlidesSlide } from './yorkie.types';
import { unwrapJson } from './yorkie-json';

/**
 * The Yorkie root shape used by slides documents. Mirrors
 * `frontend/src/types/slides-document.ts#YorkieSlidesRoot` but keeps
 * every field optional so a freshly-attached (empty) document is
 * representable.
 */
export interface SlidesYorkieRoot extends Record<string, unknown> {
  meta?: { title: string; themeId?: string; masterId?: string } & Pick<
    Meta,
    | 'unit'
    | 'pxPerPt'
    | 'slideHeight'
    | 'firstSlideNumber'
    | 'recentColors'
    | 'fonts'
    | 'customShows'
  >;
  themes?: Theme[];
  masters?: Master[];
  layouts?: SlidesLayout[];
  slides?: SlidesSlide[];
  /** Presentation-wide alignment guides. Optional for pre-ruler decks. */
  guides?: Guide[];
  /** Named groups in the slide list; absent on a deck without any. */
  sections?: Section[];
}

/**
 * Read the Yorkie root for a slides document and return the canonical
 * `SlidesDocument` JSON shape. Returns a deck with empty theme/master/
 * layout/slide arrays and a default `meta` if the root has not been
 * initialised yet — matches what `ensureSlidesRoot` would backfill on
 * the frontend so callers can treat the response uniformly.
 */
export function readSlidesRoot(root: SlidesYorkieRoot): SlidesDocument {
  // Apply unwrapJson uniformly: Yorkie returns object proxies whose
  // toJSON yields a JSON string. Primitives (e.g. `meta.title`) read
  // through the proxy directly, but unwrapping the object once up
  // front gives a plain JS object that round-trips through
  // JSON.stringify without double-encoding — same shape as the docs
  // reader's `readPageSetup`.
  const metaSrc = unwrapJson<SlidesYorkieRoot['meta']>(root.meta);
  const themes = unwrapJson<Theme[]>(root.themes) ?? [];
  const masters = unwrapJson<Master[]>(root.masters) ?? [];
  const layouts = unwrapJson<SlidesLayout[]>(root.layouts) ?? [];
  const slides = unwrapJson<SlidesSlide[]>(root.slides) ?? [];
  const guides = unwrapJson<Guide[]>(root.guides) ?? [];
  // Entry by entry: the array's `toJSON` throws on a null one.
  const sections = migrateSections(
    Array.from((root.sections ?? []) as ArrayLike<Section | null>).map((s) => ({
      id: s?.id,
      name: s?.name,
    })),
  );
  return {
    meta: {
      title: metaSrc?.title ?? 'Untitled presentation',
      themeId: metaSrc?.themeId ?? themes[0]?.id ?? 'default-light',
      masterId: metaSrc?.masterId ?? masters[0]?.id ?? 'default',
      ...optionalMeta(metaSrc),
    },
    themes,
    masters,
    layouts,
    slides,
    guides,
    ...(sections.length > 0 && { sections }),
  };
}

/**
 * Replace the entire slides root with the given `SlidesDocument`.
 * Caller must invoke this inside a `doc.update(root => …)` block.
 *
 * **Destructive contract:** every top-level slides field on the root
 * (`meta`, `themes`, `masters`, `layouts`, `slides`, `guides`, `sections`)
 * is overwritten. Comments are not part of a `SlidesDocument` and stay.
 * Concurrent collaborator edits made between the read and the write
 * may be lost — this is a last-write-wins primitive, used by the
 * CLI's import flow which already opts in to that semantic.
 */
export function writeSlidesRoot(
  root: SlidesYorkieRoot,
  document: SlidesDocument,
): void {
  root.meta = {
    title: document.meta.title,
    themeId: document.meta.themeId,
    masterId: document.meta.masterId,
    ...optionalMeta(document.meta),
  };
  root.themes = document.themes;
  root.masters = document.masters;
  root.layouts = document.layouts;
  root.slides = document.slides;
  // Older callers (and well-typed-but-incomplete test fixtures) may
  // pass a document without a `guides` field. Normalize to an empty
  // array on write so `readSlidesRoot` always returns the same shape.
  root.guides = document.guides ?? [];
  root.sections = migrateSections(document.sections);
}

/**
 * The optional `meta` fields that change how a deck renders or edits:
 * `pxPerPt` (font scale) and `slideHeight` (4:3 and other non-16:9
 * aspect ratios) — both set by the PPTX importer, as is `fonts` — plus
 * `unit` and `recentColors`. Dropping them on a read/write round trip renders a
 * PPTX-imported deck with the wrong font size and stretched into a
 * 16:9 canvas. Validated by the same `migrateMeta` the frontend reads
 * through, and returned only when present: Yorkie stores no `undefined`.
 * `migrateMeta` also clamps `pxPerPt` and `slideHeight` to the ceilings
 * every reader honours, so an untrusted `PUT .../content` cannot store a
 * value larger than what renders, and drops any `fonts` entry whose `src`
 * is not our own font route.
 */
function optionalMeta(
  src: unknown,
): Pick<
  Meta,
  | 'unit'
  | 'pxPerPt'
  | 'slideHeight'
  | 'firstSlideNumber'
  | 'recentColors'
  | 'fonts'
  | 'customShows'
> {
  const {
    unit,
    pxPerPt,
    slideHeight,
    firstSlideNumber,
    recentColors,
    fonts,
    customShows,
  } = migrateMeta(src);
  return {
    ...(unit !== undefined && { unit }),
    ...(pxPerPt !== undefined && { pxPerPt }),
    ...(slideHeight !== undefined && { slideHeight }),
    ...(firstSlideNumber !== undefined && { firstSlideNumber }),
    ...(recentColors !== undefined && { recentColors }),
    ...(fonts !== undefined && { fonts }),
    ...(customShows !== undefined && { customShows }),
  };
}
