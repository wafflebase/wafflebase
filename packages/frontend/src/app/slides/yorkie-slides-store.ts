import type { Document as YorkieDocument, Presence, TimeTicket } from '@yorkie-js/sdk';
import {
  withConnectorLabel,
  writeConnectorLabel,
} from './connector-label-yorkie';
import { appendDeckFonts } from './deck-fonts-yorkie';
import { removeIdsFromYorkieArray } from './yorkie-array-remove';
import type { DeckFont, TextBody } from '@wafflebase/slides';
import {
  DEFAULT_MASTER,
  type ArrowheadStyle,
  type Background,
  type ConnectorElement,
  type ConnectorPreset,
  type ConnectorRouting,
  type Effects,
  type Element as ModelElement,
  type ElementInit,
  type Endpoint,
  type Frame,
  type GroupElement,
  type GroupTransform,
  type Layout,
  type Master,
  type Meta,
  type PlaceholderStyle,
  type ObjectAnimation,
  type PlaceholderRef,
  type Slide as ModelSlide,
  type SlideAnimation,
  type SlideMotion,
  type SlideTrigger,
  pruneMotion,
  remapMotion,
  type SlideTransition,
  type SlidesDocument,
  type SlidesStore,
  type ThemePatch,
  type MasterPatch,
  type LayoutPatch,
  type Stroke,
  type TextElement,
  type Theme,
  CURVE_BEND_MAX,
  CURVE_BEND_MIN,
  IDENTITY_GROUP_TRANSFORM,
  applyGroupTransform,
  applyGroupTransformMatrix,
  applyGroupTransformToPoint,
  applyInverseMatrix,
  applyInversePoint,
  applyLayoutToSlide,
  bandLayoutNumerics,
  bandMasterNumerics,
  bandPlaceholderStyleNumerics,
  composeAncestorTransform,
  buildElementWorldLookup,
  computeConnectorFrame,
  mapConnectorPreset,
  createBuiltInLayouts,
  deckSlideHeight,
  defaultPresentationTitle,
  defaultSectionName,
  migrateSections,
  planAddSection,
  planMoveSection,
  planRemoveSection,
  sectionIdForMove,
  sectionTagFixes,
  type Section,
  type SectionEdit,
  MAX_DECK_SLIDE_HEIGHT,
  defaultLight,
  elementFrames,
  flattenElements,
  frameFractionToWorld,
  framesApproxEqual,
  generateId,
  bakeGroupScale,
  isBlocksEmpty,
  groupToTransform,
  migrateDocument,
  migrateMeta,
  normalizeToGroupLocal,
  pushRecent,
  masterIdForLayout,
  resolveDeckLayout,
  slideMaster,
  slideTheme,
  resolveEndpoint,
  scaleElementHeight,
  seedPlaceholderBlocks,
  slotRefsForLayout,
  worldTightFrame,
} from '@wafflebase/slides';
import type { Block } from '@wafflebase/docs';
import { bandBlockNumerics } from '@wafflebase/docs';
import type { AutofitMode } from '@wafflebase/slides';
import type { SlidesPresence } from '@/types/users';
import type {
  YorkieElement,
  YorkieGroupElement,
  YorkieSlide,
  YorkieSlidesRoot,
  YorkiePlaceholder,
} from '@/types/slides-document';

/**
 * YorkieElements array as seen inside a doc.update callback. The Yorkie
 * proxy exposes the same JS array-like interface (push, splice, find,
 * findIndex, iteration) as a plain Element[], but its items are proxies
 * rather than plain objects. We use `unknown[]` here because the exact
 * proxy type is not exposed by the SDK.
 */
type ProxyArray = { id: string; type: string; data?: unknown; [k: string]: unknown }[];

/**
 * The Yorkie array move primitives exposed on a JSON array proxy inside
 * `doc.update`. Reordering through these keeps each element's CRDT identity
 * intact, so a peer concurrently editing a child of a moved element does not
 * lose its edit — unlike splice remove + re-insert of a rebuilt snapshot,
 * which deletes the original nodes and merges the remote edit onto tombstones.
 * `getElementByIndex(i).getID()` yields a stable `TimeTicket` that survives
 * later moves (indices do not), so capture tickets before mutating.
 */
interface MovableArray {
  readonly length: number;
  getElementByIndex(index: number): { getID(): TimeTicket };
  moveFront(id: TimeTicket): void;
  moveAfter(prevID: TimeTicket, id: TimeTicket): void;
  moveAfterByIndex(prevIndex: number, targetIndex: number): void;
}

/**
 * The section list, entry by entry: the array's `toJSON` throws on a null one,
 * which a peer can write.
 */
function readSections(raw: unknown): Section[] {
  const entries = Array.from((raw ?? []) as ArrayLike<Partial<Section> | null>);
  return migrateSections(entries.map((s) => ({ id: s?.id, name: s?.name })));
}

/** What the section functions of the engine read, off the live root. */
function readSectionedDeck(r: YorkieSlidesRoot) {
  return {
    slides: r.slides.map((s) => ({ id: s.id, sectionId: s.sectionId })),
    sections: readSections(r.sections),
  };
}

type YorkieLayout = YorkieSlidesRoot['layouts'][number];

/**
 * Plain-value deep clone via JSON. Use for snapshot values, init payloads,
 * and any other plain-JS objects. Do NOT pass a Yorkie proxy directly: its
 * `toJSON()` returns a string, which causes JSON.stringify to double-encode.
 * Use `yorkieToPlain` for Yorkie proxies instead.
 */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Reject `NaN` / `Infinity` before they reach the Yorkie root. The
 * snap engine's `Math.abs(diff)` and the overlay's
 * `position * scale` math both propagate `NaN` silently, so a bad
 * value committed here would surface as a hard-to-diagnose
 * downstream artifact rather than a clear error.
 */
function assertFiniteGuidePosition(op: string, position: number): void {
  if (!Number.isFinite(position)) {
    throw new Error(`${op}: position must be a finite number, got ${position}`);
  }
}

/**
 * Resolve the merge anchor for a covered cell at `(r, c)`. Mirror of
 * `findMergeAnchor` in MemSlidesStore — used by `mergeTableCells`'s
 * overlap check to reject ranges that touch an existing merge whose
 * anchor sits outside the new range.
 */
function findMergeAnchorInData(
  data: { rows: { cells: { gridSpan?: number; rowSpan?: number }[] }[] },
  r: number,
  c: number,
): { row: number; col: number } | null {
  const target = data.rows[r]?.cells[c];
  if (!target) return null;
  if (target.gridSpan !== 0 && target.rowSpan !== 0) return null;
  for (let r2 = r; r2 >= 0; r2--) {
    const row = data.rows[r2];
    if (!row) continue;
    for (let c2 = c; c2 >= 0; c2--) {
      const candidate = row.cells[c2];
      if (!candidate) continue;
      if (candidate.gridSpan === 0 || candidate.rowSpan === 0) continue;
      const gs = candidate.gridSpan ?? 1;
      const rs = candidate.rowSpan ?? 1;
      if (r2 + rs > r && c2 + gs > c) {
        return { row: r2, col: c2 };
      }
    }
  }
  return null;
}

/**
 * Convert a Yorkie object/array proxy to a plain JS value. Yorkie proxies
 * implement `toJSON()` that returns a JSON string (not a plain object), so
 * we parse it back. Returns the input unchanged when it doesn't have the
 * Yorkie `toJSON` shape (e.g. plain primitives).
 */
function yorkieToPlain<T>(value: unknown): T {
  if (value && typeof value === 'object') {
    const maybeJson = (value as { toJSON?: () => string }).toJSON;
    if (typeof maybeJson === 'function') {
      const str = maybeJson.call(value);
      if (typeof str === 'string') {
        return JSON.parse(str) as T;
      }
    }
  }
  return value as T;
}

/**
 * Fully unwrap a Yorkie element proxy into a plain object preserving every
 * field. Connectors store endpoints / arrowheads / routing / stroke as
 * top-level fields (no `data` sub-object), so the previous shape-only
 * rebuild paths dropped them. This helper unwraps the entire element via
 * `yorkieToPlain` in one shot, which is correct for every element kind:
 * text/image/shape all have `id` + `type` + `frame` + `data`; connectors
 * have `id` + `type` + `frame` + `routing` + `start` + `end` + `arrowheads`
 * + optional `stroke` + optional `elbowBend` / `curveBend`.
 */
function plainMotion(slide: YorkieSlide): SlideMotion {
  return {
    animations: yorkieToPlain<SlideAnimation[] | undefined>(slide.animations),
    triggers: yorkieToPlain<SlideTrigger[] | undefined>(slide.triggers),
  };
}

/** What Morph matches an element by, when it has it. */
function withMorphKey(el: unknown): { morphKey?: string } {
  const { morphKey } = el as { morphKey?: unknown };
  return typeof morphKey === 'string' ? { morphKey } : {};
}

const LINK_KEYS = ['link', 'hoverLink', 'linkSound', 'hoverSound'] as const;
type StoredLinks = { [key in (typeof LINK_KEYS)[number]]?: unknown };

function withLinks(src: StoredLinks): { [key in keyof StoredLinks]?: string } {
  return Object.fromEntries(LINK_KEYS.flatMap((key) => (typeof src[key] === 'string' ? [[key, src[key]]] : [])));
}

function unwrapElement(e: unknown): YorkieElement {
  return yorkieToPlain<YorkieElement>(e);
}

/**
 * The frame a structurally incomplete element falls back to.
 *
 * `Element.frame` is required by the model and every reader dereferences it
 * unconditionally — `const ownFlipH = !!frame.flipH` in
 * `packages/slides/src/view/canvas/element-renderer.ts` runs for text /
 * shape / image / table alike — so an element that arrives without one is a
 * TypeError that takes the whole deck down with it (there is no React error
 * boundary above the slides view). A zero frame paints nothing and
 * hit-tests as empty, which is the right answer for geometry we cannot
 * recover: the element is inert instead of fatal.
 */
const ZERO_FRAME: Frame = { x: 0, y: 0, w: 0, h: 0, rotation: 0 };

/**
 * Whether `frame` carries usable geometry.
 *
 * Object-ness alone is not the bar: `{}` or `{ x: 10 }` survives every
 * `typeof` check and then feeds `undefined` into `frame.x + frame.w / 2`,
 * so the element lands somewhere NaN instead of somewhere wrong — the same
 * class of defect as a missing frame, only silent. `x` / `y` / `w` / `h` are
 * what place and size the element, so all four have to be numbers.
 *
 * `rotation` is not part of the test — `normalizeFrame` repairs it instead,
 * because discarding a frame that positions correctly would lose real
 * geometry over one absent field.
 *
 * Reads properties rather than spreading, so it is safe to call on a live
 * Yorkie proxy.
 */
function hasFrame(frame: unknown): boolean {
  if (typeof frame !== 'object' || frame === null) return false;
  const f = frame as Partial<Frame>;
  return (
    Number.isFinite(f.x)
    && Number.isFinite(f.y)
    && Number.isFinite(f.w)
    && Number.isFinite(f.h)
  );
}

/**
 * Merge `patch` into a live `frame`, one field at a time.
 *
 * Never `x.frame = { ...x.frame, ...patch }`. Replacing a nested Yorkie
 * object *wholesale* makes the operation's reverse a `RemoveOperation`
 * rather than a restoring `SetOperation` whenever the node it displaces is
 * already a tombstone — see `SetOperation.toReverseOperation` in
 * `@yorkie-js/sdk`, which falls back to `RemoveOperation` unless
 * `previousValue !== undefined && !previousValue.isRemoved()`. A later undo
 * then deletes `frame` from the element outright.
 *
 * That is reproducible under concurrent editing, and the loss is committed
 * to the server: it is how a deck ends up holding a `text` element with
 * only `data` / `id` / `placeholderRef` / `type`, which every reader then
 * dies on. Per-key assignment on a CRDT-backed object propagates as
 * expected, which is what `cascadeMasterStyles` already does for
 * `data.blocks`. `withShapeText` reaches the same rule from a different
 * direction — a concurrent-LWW race that wipes a peer's typing, not this
 * reverse-op mechanism — so they are two independent reasons for it, not
 * one argument.
 *
 * Two bare assignments are legitimate and remain: creating a `frame` key
 * that is absent (no node to displace), and setting one on a plain object
 * before it is pushed into the CRDT. Everything else goes through this or
 * `replaceFrame`.
 */
function writeFrame(target: { frame: Frame }, patch: Partial<Frame>): void {
  const frame = target.frame as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) frame[key] = value;
  }
}

/**
 * Replace a live `frame` with `next` — every field of `next`, and none of
 * what it omits — without discarding the frame object itself.
 *
 * `writeFrame` alone would be a merge, so a `next` that carries no flip
 * would leave a stale `flipH` / `flipV` behind (the two optional fields).
 * Deleting those is safe where replacing the whole object is not: they are
 * leaves, so the reverse of removing one is a restoring set, not the
 * key-deleting reverse `writeFrame` exists to avoid.
 */
/**
 * Write a group's reference size field by field — the `writeFrame` rule
 * applied to the other nested object a group carries.
 *
 * Losing `refSize` is not cosmetic. Every reader takes
 * `data.refSize?.w ?? frame.w`, so an absent one reads as "scale 1 against
 * the current frame" — which silently stretches every child the moment the
 * group's frame has diverged from its true reference size. That is the
 * glyph-and-shape distortion #360 and #441 were written to eliminate;
 * reaching it again through a lost key would regress those fixes, not
 * degrade gracefully.
 */
function writeRefSize(
  group: { data: { refSize?: { w: number; h: number } } },
  next: { w: number; h: number },
): void {
  const existing = group.data.refSize;
  if (existing) {
    existing.w = next.w;
    existing.h = next.h;
  } else {
    group.data.refSize = { ...next };
  }
}

function replaceFrame(target: { frame: Frame }, next: Frame): void {
  writeFrame(target, next);
  const frame = target.frame as unknown as Record<string, unknown>;
  if (next.flipH === undefined) delete frame.flipH;
  if (next.flipV === undefined) delete frame.flipV;
}

/**
 * A stored frame as geometry every consumer can do arithmetic with:
 * `ZERO_FRAME` when it carries none, otherwise itself with a finite
 * `rotation`.
 *
 * Normalizing `rotation` is not cosmetic. `group()` feeds candidate frames
 * to `applyGroupTransformMatrix` and `frameCorners`, which take its sine
 * and cosine — an absent one turns the group's AABB into `NaN` and persists
 * it as the group's frame. `ctx.rotate` is the forgiving consumer here, not
 * the representative one.
 *
 * Takes a plain object (spreads), so unwrap a Yorkie proxy first.
 */
function normalizeFrame(frame: unknown): Frame {
  if (!hasFrame(frame)) return { ...ZERO_FRAME };
  const f = frame as Frame;
  return Number.isFinite(f.rotation) ? f : { ...f, rotation: 0 };
}

/**
 * Geometry to restore onto an element whose `frame` is missing.
 *
 * A placeholder-backed element can be put back exactly where its slide's
 * layout says it belongs, so a repaired slide looks like the author left it
 * rather than like a recovery. Anything else — no `placeholderRef`, an
 * unknown layout, a slot the layout no longer offers — gets `ZERO_FRAME`.
 */
function recoverFrame(
  el: { placeholderRef?: unknown },
  layoutId: unknown,
  layouts: unknown,
): Frame {
  const ref = yorkieToPlain<PlaceholderRef | undefined>(el.placeholderRef);
  if (!ref) return { ...ZERO_FRAME };
  const layout = (yorkieToPlain<Layout[]>(layouts) ?? []).find(
    (l) => l.id === layoutId,
  );
  if (!layout) return { ...ZERO_FRAME };
  const slot = slotRefsForLayout(layout).findIndex(
    (s) => s.type === ref.type && s.index === ref.index,
  );
  const frame = slot >= 0 ? layout.placeholders[slot]?.frame : undefined;
  // A stored layout is document state like any other, so its placeholder
  // frames get the same scrutiny as an element's — copying a malformed one
  // would just relocate the defect.
  return hasFrame(frame) ? normalizeFrame(frame) : { ...ZERO_FRAME };
}


// ---------------------------------------------------------------------------
// ensureSlidesRoot — initialise the Yorkie root with the slides shape. Safe
// to call on every mount.
//
// Phase 5a originally migrated text-element bodies + slide notes to
// `yorkie.Tree`, but Yorkie.Tree does NOT register correctly when nested
// inside an array element (it's serialized to its initial JSON shape and
// loses CRDT semantics). The migration was reverted; bodies/notes are now
// stored as plain `Block[]` JSON. Concurrent edits resolve as last-write-
// wins on commit (blur). Per-keystroke convergence will be revisited in
// Phase 5a-2 with a root-level Tree map keyed by element id.
// ---------------------------------------------------------------------------

/**
 * Idempotently initialise the Yorkie root with the slides shape.
 * Safe to call on every mount; existing slides/layouts are preserved.
 *
 * For pre-existing slides we ensure each slide's `notes` field is an
 * array (defaulting to `[]` if missing) and each text element's
 * `data.blocks` is an array (defaulting to `[]` if missing). No Tree
 * creation here.
 *
 * A brand-new deck is always seeded with `defaultLight` (Simple Light),
 * whatever app theme its creator is in: the deck theme is shared document
 * content, and a viewer's light/dark preference must not leak into it.
 *
 * `readOnly` makes the whole thing a no-op. Both branches below are
 * `doc.update()`s on the CRDT *root*, so on a share-link **viewer** mount
 * they are writes the Yorkie auth webhook — enforcing by default — refuses
 * at the next `PushPull`, which wedges the viewer's own sync rather than
 * just dropping the backfill. Nothing downstream needs the write: `read()`
 * runs the same theme/master/layout/guides backfill in memory through
 * `migrateDocument`, so a viewer renders an unmigrated deck correctly from
 * an untouched document. The next editor to open it persists the migration.
 */
export function ensureSlidesRoot(
  doc: YorkieDocument<YorkieSlidesRoot>,
  options?: { readOnly?: boolean },
): void {
  if (options?.readOnly) return;
  const root = doc.getRoot();
  const needsRoot = root.meta == null || root.slides == null || root.layouts == null;
  if (needsRoot) {
    doc.update((r) => {
      if (r.meta == null) {
        r.meta = {
          title: defaultPresentationTitle(),
          themeId: defaultLight.id,
          masterId: 'default',
        };
      }
      if (r.slides == null) r.slides = [];
      if (r.layouts == null) {
        r.layouts = createBuiltInLayouts() as YorkieLayout[];
      }
    });
  }
  // Backfill optional theme fields on pre-v0.5 documents. Task 3
  // ships the proper migration; this is the minimum to keep the
  // SlidesDocument well-formed.
  doc.update((r) => {
    const rootAny = r as {
      themes?: Theme[];
      masters?: Master[];
      guides?: unknown[];
    };
    if (rootAny.themes == null || rootAny.themes.length === 0) {
      rootAny.themes = [clone(defaultLight)];
    }
    if (rootAny.masters == null || rootAny.masters.length === 0) {
      rootAny.masters = [clone(DEFAULT_MASTER)];
    }
    // Pre-v0.4.2 (pre-ruler) docs predate the guides array. Lazy-init
    // an empty list so the slides store and renderer can read it
    // unconditionally. The first session writes the empty array; later
    // attaches no-op.
    if (rootAny.guides == null) {
      rootAny.guides = [];
    }
    // Containers made on first use would race: of two created at once, one is
    // lost with what was written into it.
    if (r.sections == null) r.sections = [];
    if (r.comments == null) r.comments = {};
    // Backfill `meta.themeId` / `meta.masterId` against the document's
    // own `themes` / `masters` arrays, not against hard-coded ids. A
    // partially migrated or customized doc may carry a `themes` array
    // that doesn't include 'default-light'; pinning that id would make
    // `getActiveTheme(doc)` throw at render time.
    const meta = r.meta as { themeId?: string; masterId?: string };
    if (
      meta.themeId == null ||
      !rootAny.themes.some((t) => t.id === meta.themeId)
    ) {
      meta.themeId = rootAny.themes[0].id;
    }
    if (
      meta.masterId == null ||
      !rootAny.masters.some((m) => m.id === meta.masterId)
    ) {
      meta.masterId = rootAny.masters[0].id;
    }
    for (const slide of r.slides) {
      const notes = (slide as { notes?: unknown }).notes;
      if (!Array.isArray(yorkieToPlain<unknown>(notes))) {
        slide.notes = [] as unknown as YorkieSlide['notes'];
      }
      for (const el of slide.elements) {
        // Restore geometry before anything else reads the element. An
        // element with no `frame` is fatal to every reader (see
        // `ZERO_FRAME`), and unlike the readers' own fallback this write
        // heals the document for every future session.
        //
        // Connectors are exempt. Their `frame` is a derived selection bbox
        // recomputed from the endpoints by `computeConnectorFrame` on the
        // next endpoint edit, and they never carry a `placeholderRef` — so
        // `recoverFrame` could only write `ZERO_FRAME`, which is exactly
        // what `readFrame` already hands the reader. The write would buy
        // nothing and make a wrong bbox look authoritative to
        // `combinedBoundingBox` (align / distribute / multi-select).
        if (el.type !== 'connector') {
          if (!hasFrame(el.frame)) {
            const recovered = recoverFrame(
              el,
              (slide as { layoutId?: unknown }).layoutId,
              r.layouts,
            );
            if (el.frame == null) {
              // Nothing to displace: this creates the key, so there is no
              // node whose removal a reverse op could target. The one
              // shape a bare set is right for.
              el.frame = recovered as unknown as typeof el.frame;
            } else {
              // A frame object exists, it just carries no usable geometry
              // (`{}`, `{ x: 10 }`). Replacing it wholesale would be the
              // very write `replaceFrame` exists to avoid.
              replaceFrame(el as unknown as { frame: Frame }, recovered);
            }
          } else if (!Number.isFinite(el.frame.rotation)) {
            // Geometry is intact, only `rotation` is missing — heal that
            // field alone rather than replacing the frame and losing the
            // position it does carry. See `normalizeFrame` for why an
            // absent rotation is not merely cosmetic.
            (el.frame as { rotation: number }).rotation = 0;
          }
        }
        if (el.type === 'text') {
          // `el.data` is required by the model but has been observed
          // absent in the wild, and this deref used to be unguarded — so
          // the repair below could never run for the one shape that needed
          // it most.
          const data = el.data as { blocks?: unknown } | undefined;
          const blocks = yorkieToPlain<unknown>(data?.blocks);
          if (Array.isArray(blocks)) continue;
          if (data) {
            // Seed `blocks` in place rather than reassigning the whole
            // `data` object: a wholesale replace drops every sibling key
            // (`autofit`, `verticalAnchor`, `fill`, …) — the drop
            // `withTextElement` was reviewed and fixed for in #263 — and
            // is the wholesale-LWW op `withShapeText` argues against.
            // Matches `cascadeMasterStyles`' per-field write.
            data.blocks = [];
          } else {
            el.data = { blocks: [] } as unknown as typeof el.data;
          }
        }
      }
    }
  });
}

/**
 * Give an empty deck its first slide: one Title slide (title + subtitle
 * placeholders), matching what Google Slides opens a new presentation
 * with. Without it the editor's `render()` has no current slide and the
 * canvas stays blank until the user adds one.
 *
 * Runs only on a writable mount (a share-link viewer must never write).
 * Two clients opening the same fresh deck at once can each see zero
 * slides and both seed — the same race the previous blank-slide seed had;
 * whoever loses it can delete the extra slide. The undo floor is re-based
 * above the seed so Cmd+Z cannot remove the deck's only slide.
 *
 * Returns whether it seeded.
 */
export function seedEmptyDeck(store: YorkieSlidesStore): boolean {
  if (store.read().slides.length > 0) return false;
  store.batch(() => store.addSlide('title-slide'));
  store.markUndoBaseline();
  return true;
}

/**
 * Yorkie-backed `SlidesStore`. A top-level `batch()` opens ONE
 * `doc.update`; every mutator runs against that ambient root via
 * `withUpdate`, so a batch of N edits commits as one Yorkie change — and
 * therefore one native undo unit. Undo/redo use `doc.history`, which
 * applies the reverse ops of the last local change (O(change), not the
 * old O(document) snapshot restore).
 *
 * Native undo reverts only the local client's ops, so a peer's
 * concurrent edit that landed between a batch and its undo is preserved
 * — an improvement over the old snapshot path, which restored absolute
 * state (last-write-wins over the peer). See
 * `docs/design/slides/slides-native-undo.md`.
 */
export class YorkieSlidesStore implements SlidesStore {
  /**
   * @deprecated Use `onChange` instead. Kept for one release for any
   * older callers; will be removed once Phase 5 lands.
   */
  onRemoteChange?: () => void;

  private doc: YorkieDocument<YorkieSlidesRoot>;
  /**
   * The live Yorkie root for the duration of a top-level `batch()`. Set
   * while the batch's single `doc.update` is open; every mutator routes
   * through `withUpdate`, which runs against this root instead of opening
   * its own `doc.update`. That collapses a batch of N mutations into ONE
   * Yorkie change — hence one native undo unit (`doc.history`). Null
   * outside a batch.
   */
  private activeRoot: YorkieSlidesRoot | null = null;
  /**
   * The batch's ambient presence proxy, captured alongside `activeRoot`.
   * `updatePresence` folds into this when a batch is open instead of
   * opening a nested `doc.update` — a selection change fired synchronously
   * while a batch's update is still open would otherwise nest updates.
   * Presence `set` is not added to history, so this never pollutes the
   * batch's undo unit.
   */
  private activePresence: Presence<SlidesPresence> | null = null;
  /**
   * Undo-stack depth at construction. `canUndo()` refuses to drop below
   * this, so a user can't undo past the document's seeded initial state
   * (the `ensureSlidesRoot` seed + the "new deck opens with one slide"
   * seed). Mirrors `YorkieDocStore.undoFloor`.
   */
  private undoFloor = 0;
  private batchDepth = 0;
  private changeListeners = new Set<() => void>();
  private unsubscribeDoc: (() => void) | undefined;

  constructor(doc: YorkieDocument<YorkieSlidesRoot>) {
    this.doc = doc;
    // Everything already in the doc at construction (the ensureSlidesRoot
    // seed, plus any deck-seed the caller ran before building the store)
    // is the initial state. Capture the undo depth now so canUndo() can
    // refuse to revert past it. Mirrors YorkieDocStore.
    this.undoFloor = this.doc.getUndoStackForTest().length;
    // Capture the unsubscribe handle so we can detach when the store
    // is disposed. Without this, every test/route that builds a fresh
    // YorkieSlidesStore for the same Yorkie document leaks one
    // subscription per construction; remote-change events then fire
    // notifyChange() on every stale instance still in memory.
    // `snapshot` replaces the whole root without a `remote-change` (a client
    // catching up past the server's snapshot threshold), so it takes the
    // same path or the deck would keep painting the pre-snapshot state.
    this.unsubscribeDoc = doc.subscribe((e) => {
      if (e.type === 'remote-change' || e.type === 'snapshot') {
        this.onRemoteChange?.();
        this.notifyChange();
      }
    });
  }

  /**
   * Detach from the underlying Yorkie document. Idempotent. The store
   * itself remains queryable but stops firing change notifications.
   */
  dispose(): void {
    this.unsubscribeDoc?.();
    this.unsubscribeDoc = undefined;
  }

  /**
   * Subscribe to ANY change to the document — local batch commits OR
   * remote changes pushed in by another peer. Unlike `onRemoteChange`,
   * fires for local mutations too, so consumers like the React wrapper
   * can refresh thumbnails after a drag/resize/rotate commit without
   * polling.
   */
  onChange(cb: () => void): () => void {
    this.changeListeners.add(cb);
    return () => { this.changeListeners.delete(cb); };
  }

  private notifyChange(): void {
    for (const cb of this.changeListeners) {
      try { cb(); } catch { /* swallow listener errors */ }
    }
  }

  // --- read ---

  /**
   * O(1) accessor for the slide count. Used by the SlidesView RAF tick
   * to decide whether the thumbnail panel needs a refresh — we don't
   * want to call `read()` (which JSON-clones the entire presentation)
   * 60 times per second just to compare an integer.
   */
  getSlideCount(): number {
    const root = this.doc.getRoot() as { slides?: { length?: number } };
    return root.slides?.length ?? 0;
  }

  /**
   * The slides `ids` with their elements and their place in the deck, without
   * reading the rest of it.
   */
  readSlides(ids: ReadonlySet<string>): Array<Pick<ModelSlide, 'id' | 'elements'> & { index: number }> {
    const slides = (this.doc.getRoot().slides ?? []) as unknown as Iterable<YorkieSlide>;
    return Array.from(slides).flatMap((s, index) =>
      ids.has(s.id)
        ? [{ id: s.id, index, elements: Array.from(s.elements ?? []).map((e) => this.readElement(e)) }]
        : [],
    );
  }

  read(): SlidesDocument {
    const root = this.doc.getRoot();
    // Walk the Yorkie root and build a plain unwrapped object. Yorkie
    // proxies of nested arrays / objects can serialize to a JSON string
    // via `toJSON()` rather than expose live references, so we unwrap
    // each field with `yorkieToPlain` before handing the payload to
    // `migrateDocument`. Migration then handles the actual shape work
    // (theme/master/layout backfill, color wrapping, layoutId remap)
    // — kept in one place so MemSlidesStore reads and Yorkie reads
    // produce identical SlidesDocuments.
    const meta = yorkieToPlain<{
      title?: string;
      themeId?: string;
      masterId?: string;
    }>(root.meta) ?? {};
    const slides = (root.slides ?? []).map((s) => {
      const id = (s as { id: string }).id;
      const layoutId = (s as { layoutId: string }).layoutId;
      const background = yorkieToPlain<unknown>((s as { background: unknown }).background);
      const elements = ((s as { elements: unknown[] }).elements ?? []).map(
        (e) => this.readElement(e),
      );
      const notes = bandBlockNumerics(
        yorkieToPlain<Block[]>((s as { notes: unknown }).notes) ?? [],
      );
      const sAny = s as { transition?: unknown; animations?: unknown; triggers?: unknown };
      const transition = yorkieToPlain<SlideTransition | undefined>(sAny.transition);
      const animations = yorkieToPlain<SlideAnimation[] | undefined>(sAny.animations);
      return {
        id,
        layoutId,
        background,
        elements,
        notes,
        ...(transition !== undefined && transition !== null ? { transition } : {}),
        ...(animations !== undefined && animations !== null ? { animations } : {}),
        ...(sAny.triggers ? { triggers: yorkieToPlain<SlideTrigger[]>(sAny.triggers) } : {}),
        ...((s as { hidden?: unknown }).hidden === true ? { hidden: true } : {}),
        // Checked by `migrateDocument`.
        masterId: (s as { masterId?: unknown }).masterId,
        hideMasterShapes: (s as { hideMasterShapes?: unknown }).hideMasterShapes,
        sectionId: (s as { sectionId?: unknown }).sectionId,
      };
    });
    // Banded like the slide elements above: a layout's placeholder specs are
    // `ElementInit`s carrying the same codec-free `data.blocks`, they are
    // peer-writable, and `seedPlaceholderBlocks` copies their typography into
    // the real blocks a layout change materializes.
    const layouts = (root.layouts ?? []).map((l) =>
      bandLayoutNumerics(yorkieToPlain<Layout>(l)),
    );
    const rootAny = root as {
      themes?: unknown;
      masters?: unknown;
      guides?: unknown;
    };
    const themes = yorkieToPlain<Theme[]>(rootAny.themes);
    // Banded like the layouts above, and for the reason a placeholder spec is:
    // a master's `placeholderStyles` carries the same `fontSize` /
    // `lineHeight` pair, `seedPlaceholderBlocks` copies it verbatim into a
    // docs `Block`, and the empty-placeholder hint multiplies the size into a
    // canvas font — so a peer's master is a route into `computeLayout` that
    // the block band never sees.
    const masters = yorkieToPlain<Master[]>(rootAny.masters)?.map((m) =>
      bandMasterNumerics(m),
    );
    const guides = yorkieToPlain<unknown[]>(rootAny.guides);
    return migrateDocument({
      meta,
      themes,
      masters,
      slides,
      layouts,
      guides,
      sections: readSections(root.sections),
    });
  }

  readMeta(): Meta {
    // Unwrap + migrate only `meta` — skips the whole slide/element walk
    // that `read()` does, for hot callers that just need the deck height.
    const root = this.doc.getRoot();
    const meta = yorkieToPlain<Record<string, unknown>>(root.meta) ?? {};
    return migrateMeta(meta);
  }

  // --- read helpers ---

  /**
   * Unwrap an element's `frame`, substituting `ZERO_FRAME` when it is
   * absent.
   *
   * `ensureSlidesRoot` repairs the document itself, which is the durable
   * fix — but it is a write, so a read-only (share-link viewer) mount skips
   * it entirely. Carrying the fallback here too is what lets such a viewer
   * see the rest of the deck instead of a blank page, and it covers the
   * revision preview and `MemSlidesStore` besides. Mirrors the
   * `el.data ?? {}` guard the text branch already has.
   */
  private readFrame(frame: unknown): Frame {
    return normalizeFrame(yorkieToPlain<Frame>(frame));
  }

  /**
   * Recursively unwrap a single Yorkie element proxy into a plain
   * ModelElement. Group elements recurse into their `data.children`
   * array, which is itself a Yorkie proxy.
   */
  /**
   * Band every text body an element carries, in place, on its way out of the
   * CRDT.
   *
   * A slide text body is stored as plain JSON and read back verbatim — unlike
   * a docs body, it passes through no Tree attribute codec, so nothing else
   * between a peer's `doc.update` and `computeLayout` bands the numerics
   * inside it. A `fontSize: 1e9` run or an `Infinity` cell span written by one
   * collaborator would otherwise be a hung or blank deck for every other
   * viewer of it (the v1 `PUT` applies the same band, but it is only one of
   * the two writers). The values arrive here as the private JSON copy
   * `yorkieToPlain` just built, so banding in place mutates nothing shared.
   */
  private bandElementText(type: string, data: unknown): void {
    const record = (data ?? {}) as Record<string, unknown>;
    if (type === 'shape') {
      const text = record.text as { blocks?: Block[] } | undefined;
      if (text && Array.isArray(text.blocks)) bandBlockNumerics(text.blocks);
      return;
    }
    if (type !== 'table' || !Array.isArray(record.rows)) return;
    for (const row of record.rows as { cells?: unknown }[]) {
      if (!row || !Array.isArray(row.cells)) continue;
      for (const cell of row.cells as { body?: { blocks?: Block[] } }[]) {
        const blocks = cell?.body?.blocks;
        if (Array.isArray(blocks)) bandBlockNumerics(blocks);
      }
    }
  }

  private readElement(e: unknown): ModelElement {
    const el = e as {
      id: string;
      type: string;
      frame: unknown;
      data: unknown;
      placeholderRef?: unknown;
    };
    const placeholderRef = yorkieToPlain<PlaceholderRef | undefined>(
      el.placeholderRef,
    );
    if (el.type === 'text') {
      const rawData = (el.data ?? {}) as Record<string, unknown>;
      // Banded on the way out — see {@link bandElementText}.
      const blocks = bandBlockNumerics(
        yorkieToPlain<Block[]>(rawData.blocks) ?? [],
      );
      // Preserve box-level fields (fill, stroke, …) alongside the
      // CRDT-backed `blocks` Tree. The Tree itself is bridged through
      // `withTextElement`, but ancillary `data` keys are plain values
      // and would otherwise be dropped on every read.
      const extras: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rawData)) {
        if (k === 'blocks') continue;
        extras[k] = yorkieToPlain<unknown>(v);
      }
      return {
        id: el.id,
        ...withMorphKey(el),
        type: 'text',
        frame: this.readFrame(el.frame),
        placeholderRef,
        data: { ...extras, blocks } as TextElement['data'],
      } as ModelElement;
    }
    if (el.type === 'connector') {
      // Connectors store their endpoints / arrowheads / stroke /
      // routing as top-level fields (no `data` sub-object). Each is
      // a Yorkie proxy until we unwrap, so reading via the generic
      // `data`-only path above would drop them and crash the overlay
      // when it tries `connector.start.kind`. Connectors are never
      // placeholders, so we don't emit a `placeholderRef` field here.
      const c = el as unknown as {
        routing: ConnectorElement['routing'];
        start: Endpoint;
        end: Endpoint;
        arrowheads: ConnectorElement['arrowheads'];
        stroke?: ConnectorElement['stroke'];
        elbowBend?: number;
        curveBend?: number;
        preset?: ConnectorPreset;
        effects?: Effects;
      } & StoredLinks;
      return {
        id: el.id,
        type: 'connector',
        ...withMorphKey(el),
        ...withLinks(c),
        ...withConnectorLabel(el),
        frame: this.readFrame(el.frame),
        routing: c.routing,
        start: yorkieToPlain<Endpoint>(c.start),
        end: yorkieToPlain<Endpoint>(c.end),
        arrowheads:
          yorkieToPlain<ConnectorElement['arrowheads']>(c.arrowheads)
          ?? {},
        stroke: c.stroke
          ? yorkieToPlain<ConnectorElement['stroke']>(c.stroke)
          : undefined,
        elbowBend: c.elbowBend,
        curveBend: c.curveBend,
        ...(c.preset ? { preset: yorkieToPlain<ConnectorPreset>(c.preset) } : {}),
        ...(c.effects ? { effects: yorkieToPlain<Effects>(c.effects) } : {}),
      } as ModelElement;
    }
    if (el.type === 'group') {
      // Group children are stored in a nested Yorkie Array — we must
      // recurse to unwrap them rather than calling yorkieToPlain on
      // `data.children`, which would stringify the whole array. The
      // sibling `refSize` (when present) is plain and unwraps fine via
      // yorkieToPlain — without preserving it here, every read drops
      // refSize and the renderer can never compute the resize scale.
      const rawData = (el.data ?? {}) as {
        children?: unknown[];
        refSize?: unknown;
        effects?: unknown;
      } & StoredLinks;
      const rawChildren = rawData.children ?? [];
      const children = rawChildren.map((c) => this.readElement(c));
      const refSize = rawData.refSize
        ? yorkieToPlain<{ w: number; h: number }>(rawData.refSize)
        : undefined;
      return {
        id: el.id,
        ...withMorphKey(el),
        type: 'group',
        frame: this.readFrame(el.frame),
        data: {
          children,
          ...(refSize && { refSize }),
          ...withLinks(rawData),
          ...(rawData.effects ? { effects: yorkieToPlain<Effects>(rawData.effects) } : {}),
        },
      } as ModelElement;
    }
    const data = yorkieToPlain<object>(el.data);
    // Shape text and table cell bodies reach the same docs layout engine the
    // text element above does, by the same codec-free door.
    this.bandElementText(el.type, data);
    return {
      id: el.id,
      ...withMorphKey(el),
      type: el.type,
      frame: this.readFrame(el.frame),
      placeholderRef,
      data,
    } as ModelElement;
  }

  // --- batch + undo ---

  /**
   * Run `fn` against the batch's ambient root when a top-level `batch()`
   * is open, otherwise open a standalone `doc.update`. Every mutator
   * calls this instead of `this.doc.update` directly so that a whole
   * batch commits as ONE Yorkie change — and therefore one native undo
   * unit. `requireBatch()` guarantees mutators only run inside a batch,
   * so the standalone fallback is defensive (it never fires for the
   * mutators). `updatePresence` does not use this — it folds into the
   * ambient presence proxy directly, since presence is not document state.
   */
  private withUpdate(fn: (r: YorkieSlidesRoot) => void): void {
    if (this.activeRoot) {
      fn(this.activeRoot);
    } else {
      this.doc.update((r) => fn(r));
    }
  }

  batch(fn: () => void): void {
    // Nested batch: we're already inside the ambient `doc.update`, so just
    // run the body — don't open a second update (that would split the work
    // into two undo units and break "one batch = one undo entry").
    if (this.batchDepth > 0) {
      this.batchDepth++;
      try {
        fn();
      } finally {
        this.batchDepth--;
      }
      return;
    }
    this.batchDepth++;
    try {
      // ONE doc.update for the entire batch → one Yorkie change → one
      // native undo unit. Mutators run against `activeRoot` via withUpdate;
      // presence updates fold into `activePresence`.
      this.doc.update((r, p) => {
        this.activeRoot = r;
        this.activePresence = p;
        try {
          fn();
        } finally {
          this.activeRoot = null;
          this.activePresence = null;
        }
      });
    } finally {
      this.batchDepth--;
      this.notifyChange();
    }
  }

  undo(): void {
    if (!this.canUndo()) return;
    // Native undo applies the reverse ops of the last local change,
    // touching only what changed (O(change), not O(document)). Slides has
    // no read cache, so notify subscribers to repaint after the revert.
    this.doc.history.undo();
    this.notifyChange();
  }

  redo(): void {
    if (!this.canRedo()) return;
    this.doc.history.redo();
    this.notifyChange();
  }

  canUndo(): boolean {
    // Gate on the undo floor so the seeded initial deck can't be undone
    // away (mirrors YorkieDocStore). `history.canUndo()` alone would let
    // the user revert the seed and leave the editor referencing slides /
    // elements that no longer exist.
    return (
      this.doc.history.canUndo() &&
      this.doc.getUndoStackForTest().length > this.undoFloor
    );
  }

  canRedo(): boolean {
    return this.doc.history.canRedo();
  }

  /**
   * Re-capture the undo floor at the current stack depth. Call after
   * seeding content that must not be undoable — e.g. the "new deck opens
   * with one slide" seed the editor runs *after* construction. Without
   * this, a user could Cmd+Z the seed away and land on a blank deck.
   * Mirrors how `YorkieDocStore` re-bases its floor in `setDocument`.
   */
  markUndoBaseline(): void {
    this.undoFloor = this.doc.getUndoStackForTest().length;
  }

  // --- slide ops ---

  addSlide(layoutId: string, atIndex?: number): string {
    this.requireBatch();
    const layout = this.resolveLayout(layoutId);
    const id = generateId();
    const refs = slotRefsForLayout(layout);
    this.withUpdate((r) => {
      const insertAt =
        atIndex == null
          ? r.slides.length
          : Math.max(0, Math.min(atIndex, r.slides.length));
      // As in PowerPoint, a new slide is on the master of the one before it.
      const { masterId, master, theme } = this.resolveMasterAndTheme(
        layout,
        r.slides[Math.max(0, insertAt - 1)]?.masterId,
      );
      const elements: YorkieElement[] = layout.placeholders.map((p, i) => {
        const placeholder = clone(p) as YorkiePlaceholder;
        const elementId = generateId();
        const placeholderRef = refs[i];
        if (placeholder.type === 'text') {
          // Seed typed-text styling from the master's PlaceholderStyle so
          // user keystrokes inherit fontSize / fontFamily / color from
          // the very first character (matches the ghost-text rendering).
          const placeholderStyle =
            master.placeholderStyles[placeholderRef.type]
            ?? master.placeholderStyles.body;
          const placeholderData = placeholder.data as {
            blocks?: Block[];
            autofit?: AutofitMode;
          };
          const blocks = placeholderStyle
            ? seedPlaceholderBlocks(placeholderStyle, theme)
            : placeholderData.blocks ?? [];
          return {
            id: elementId,
            type: 'text',
            frame: placeholder.frame,
            placeholderRef,
            // Preserve the placeholder's seeded autofit mode (e.g. 'shrink')
            // through the master-typography re-seed of `blocks`.
            data: {
              blocks: clone(blocks),
              ...(placeholderData.autofit ? { autofit: placeholderData.autofit } : {}),
            },
          } as YorkieElement;
        }
        return {
          id: elementId,
          type: placeholder.type,
          frame: placeholder.frame,
          placeholderRef,
          data: placeholder.data,
        } as YorkieElement;
      });
      const sectionId = sectionIdForMove(readSectionedDeck(r), new Set(), insertAt);
      const slide: YorkieSlide = {
        id,
        layoutId: layout.id,
        ...(masterId !== undefined && { masterId }),
        ...(sectionId !== undefined && { sectionId }),
        // Inherit background (no explicit fill) so master/layout
        // background edits cascade at render via resolveBackgroundFill.
        background: {},
        elements,
        notes: [],
      };
      r.slides.splice(insertAt, 0, slide);
    });
    return id;
  }

  duplicateSlide(slideId: string): string {
    this.requireBatch();
    const newId = generateId();
    this.withUpdate((r) => {
      const idx = r.slides.findIndex((s) => s.id === slideId);
      if (idx === -1) throw new Error(`Slide not found: ${slideId}`);
      // A stray tag would count twice, and could take other slides along.
      this.applySectionEdit(r, { tags: sectionTagFixes(readSectionedDeck(r)) });
      const src = r.slides[idx];
      const sourceBackground = yorkieToPlain<YorkieSlide['background']>((src as { background: unknown }).background);
      const sourceLayoutId = (src as { layoutId: string }).layoutId;
      // Regenerate element ids and build an oldId → newId map. Without
      // remapping, every attached connector endpoint on a duplicated
      // slide would still point at the source slide's element id —
      // which resolves correctly on the source but to (0,0) on the
      // copy (resolveEndpoint's missing-target fallback).
      const idMap = new Map<string, string>();
      const sourceElements = ((src as { elements: unknown[] }).elements ?? []).map((e) => {
        const plain = unwrapElement(e);
        const newElementId = generateId();
        idMap.set((plain as { id: string }).id, newElementId);
        return { ...plain, id: newElementId } as YorkieElement;
      });
      // Rewrite connector endpoints to the new id space, then recompute
      // the cached frame off the rewritten endpoints.
      const lookup = new Map(
        sourceElements.map((e) => [(e as { id: string }).id, e] as const),
      );
      for (const e of sourceElements) {
        if ((e as { type: string }).type !== 'connector') continue;
        const c = e as unknown as {
          start: Endpoint;
          end: Endpoint;
          frame: Frame;
        };
        for (const side of ['start', 'end'] as const) {
          const ep = c[side];
          if (ep.kind === 'attached') {
            const mapped = idMap.get(ep.elementId);
            if (mapped) c[side] = { ...ep, elementId: mapped };
          }
        }
        const plain = e as unknown as ConnectorElement;
        replaceFrame(c, computeConnectorFrame(
          plain,
          lookup as unknown as ReadonlyMap<string, ModelElement>,
        ));
      }
      const sourceNotes = yorkieToPlain<Block[]>((src as { notes: unknown }).notes) ?? [];
      const newSlide: YorkieSlide = {
        id: newId,
        layoutId: sourceLayoutId,
        background: sourceBackground,
        elements: sourceElements,
        notes: clone(sourceNotes),
        ...((src as YorkieSlide).hidden === true ? { hidden: true as const } : {}),
        ...((src as YorkieSlide).masterId ? { masterId: (src as YorkieSlide).masterId } : {}),
        ...((src as YorkieSlide).hideMasterShapes === true ? { hideMasterShapes: true as const } : {}),
        ...((src as YorkieSlide).transition
          ? { transition: yorkieToPlain<SlideTransition>((src as YorkieSlide).transition) }
          : {}),
        ...remapMotion(plainMotion(src as YorkieSlide), idMap),
        ...((src as YorkieSlide).sectionId ? { sectionId: (src as YorkieSlide).sectionId } : {}),
      };
      r.slides.splice(idx + 1, 0, newSlide);
    });
    return newId;
  }

  removeSlide(slideId: string): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const i = r.slides.findIndex((s) => s.id === slideId);
      if (i === -1) throw new Error(`Slide not found: ${slideId}`);
      r.slides.splice(i, 1);
    });
  }

  removeSlides(slideIds: string[]): void {
    this.requireBatch();
    const set = new Set(slideIds);
    this.withUpdate((r) => {
      // Splice from the end so indices stay valid as we go.
      for (let i = r.slides.length - 1; i >= 0; i--) {
        if (set.has(r.slides[i].id)) r.slides.splice(i, 1);
      }
    });
  }

  moveSlide(slideId: string, toIndex: number, sectionId?: string): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const slides = r.slides;
      const from = slides.findIndex((s) => s.id === slideId);
      if (from === -1) throw new Error(`Slide not found: ${slideId}`);
      this.joinSection(r, [slideId], toIndex, sectionId);
      // Final resting index, matching MemStore's remove-then-insert math.
      const clamped = Math.max(0, Math.min(toIndex, slides.length - 1));
      if (clamped === from) return;
      // Reorder in place (no rebuild) so a peer concurrently editing this
      // slide's children keeps its edit. moveAfterByIndex evaluates indices
      // on the current array; moveFront handles the no-predecessor head case.
      const arr = slides as unknown as MovableArray;
      if (clamped === 0) {
        arr.moveFront(arr.getElementByIndex(from).getID());
      } else if (clamped > from) {
        arr.moveAfterByIndex(clamped, from);
      } else {
        arr.moveAfterByIndex(clamped - 1, from);
      }
    });
  }

  moveSlides(slideIds: string[], toIndex: number, sectionId?: string): void {
    this.requireBatch();
    const set = new Set(slideIds);
    this.withUpdate((r) => {
      this.joinSection(r, slideIds, toIndex, sectionId);
      const slides = r.slides;
      const arr = slides as unknown as MovableArray;
      // Capture stable CRDT tickets and the current partition BEFORE moving:
      // tickets survive moves, indices do not.
      const ticketById = new Map<string, TimeTicket>();
      const movingIds: string[] = [];
      const remainingIds: string[] = [];
      for (let i = 0; i < slides.length; i++) {
        const id = slides[i].id;
        ticketById.set(id, arr.getElementByIndex(i).getID());
        (set.has(id) ? movingIds : remainingIds).push(id);
      }
      if (movingIds.length === 0) return;
      // Place the moving block at `clamped` among the remaining slides,
      // preserving the moving slides' relative order — same result as
      // MemStore's filter + splice, but in place (no rebuild), so concurrent
      // child edits on any moved slide survive.
      const clamped = Math.max(0, Math.min(toIndex, remainingIds.length));
      let prevTicket: TimeTicket | null =
        clamped === 0 ? null : ticketById.get(remainingIds[clamped - 1])!;
      for (const id of movingIds) {
        const t = ticketById.get(id)!;
        if (prevTicket === null) arr.moveFront(t);
        else arr.moveAfter(prevTicket, t);
        prevTicket = t;
      }
    });
  }

  // --- section ops ---

  /** Tag slides about to move to `toIndex` with the section they join. */
  private joinSection(r: YorkieSlidesRoot, slideIds: string[], toIndex: number, wanted?: string): void {
    const deck = readSectionedDeck(r);
    const target = sectionIdForMove(deck, new Set(slideIds), toIndex, wanted);
    if (target === undefined) return;
    const tags = sectionTagFixes(deck);
    for (const id of slideIds) tags.set(id, target);
    this.applySectionEdit(r, { tags });
  }

  /** Write only what changes, so that a peer's edit of another section stays. */
  private applySectionEdit(r: YorkieSlidesRoot, { insert, remove, tags }: SectionEdit): void {
    if (insert) {
      if (r.sections == null) r.sections = [];
      const at = r.sections.findIndex((s) => s?.id === insert.after) + 1;
      r.sections.splice(at, 0, ...insert.sections);
    }
    if (remove !== undefined && r.sections) {
      removeIdsFromYorkieArray(r.sections, new Set([remove]));
    }
    if (tags.size === 0) return;
    for (const slide of r.slides) {
      if (!tags.has(slide.id)) continue;
      const tag = tags.get(slide.id);
      if (slide.sectionId === tag) continue;
      if (tag === undefined) delete slide.sectionId;
      else slide.sectionId = tag;
    }
  }

  addSection(slideId: string, name: string): string {
    this.requireBatch();
    const id = generateId();
    const leading = { id: generateId(), name: defaultSectionName() };
    this.withUpdate((r) => {
      const edit = planAddSection(readSectionedDeck(r), slideId, { id, name }, leading);
      if (!edit) throw new Error(`Slide not found: ${slideId}`);
      this.applySectionEdit(r, edit);
    });
    return id;
  }

  renameSection(sectionId: string, name: string): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const section = r.sections?.find((s) => s?.id === sectionId);
      if (!section) throw new Error(`Section not found: ${sectionId}`);
      section.name = name;
    });
  }

  removeSection(sectionId: string): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const edit = planRemoveSection(readSectionedDeck(r), sectionId);
      if (!edit) throw new Error(`Section not found: ${sectionId}`);
      this.applySectionEdit(r, edit);
    });
  }

  moveSection(sectionId: string, toIndex: number): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const plan = planMoveSection(readSectionedDeck(r), sectionId, toIndex);
      if (!plan || !r.sections) return;
      // The tags are read against the old list, so they are written before it changes.
      this.moveSlides(plan.slideIds, plan.slideIndex, sectionId);
      const arr = r.sections as unknown as MovableArray;
      const ticket = (id: string) => arr.getElementByIndex(r.sections!.findIndex((s) => s?.id === id)).getID();
      if (plan.after === null) arr.moveFront(ticket(sectionId));
      else arr.moveAfter(ticket(plan.after), ticket(sectionId));
    });
  }

  updateSlideBackground(slideId: string, bg: Background): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      s.background = clone(bg);
    });
  }

  // --- transition / animation ops ---

  setSlideTransition(slideId: string, transition: SlideTransition | undefined): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      if (transition === undefined) {
        delete (s as { transition?: SlideTransition }).transition;
      } else {
        (s as { transition?: SlideTransition }).transition = clone(transition);
      }
    });
  }

  addAnimation(slideId: string, anim: SlideAnimation): string {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const sAny = s as { animations?: SlideAnimation[] };
      if (sAny.animations == null) sAny.animations = [];
      sAny.animations.push(clone(anim));
    });
    return anim.id;
  }

  updateAnimation(slideId: string, animId: string, patch: Partial<ObjectAnimation>): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const sAny = s as { animations?: Array<{ id: string; [k: string]: unknown }> };
      const a = sAny.animations?.find((x) => x.id === animId);
      if (!a) throw new Error(`[slides] animation '${animId}' not on slide '${slideId}'`);
      // `clone` drops undefined, which here removes a field.
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'id') continue;
        if (v === undefined) delete a[k];
        else a[k] = clone(v);
      }
    });
  }

  removeAnimation(slideId: string, animId: string): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const sAny = s as { animations?: Array<{ id: string }> };
      if (!sAny.animations) return;
      const idx = sAny.animations.findIndex((x) => x.id === animId);
      if (idx !== -1) {
        (sAny.animations as unknown as { splice(i: number, d: number): void }).splice(idx, 1);
      }
      if (sAny.animations.length === 0) {
        delete sAny.animations;
      }
    });
  }

  reorderAnimation(slideId: string, animId: string, toIndex: number): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const sAny = s as { animations?: Array<{ id: string }> };
      if (!sAny.animations) return;
      const from = sAny.animations.findIndex((x) => x.id === animId);
      if (from < 0) return;
      const arr = sAny.animations as unknown as {
        splice(i: number, d: number): Array<{ id: string }>;
        length: number;
      } & Array<{ id: string }>;
      const [moved] = arr.splice(from, 1);
      const clamped = Math.max(0, Math.min(toIndex, arr.length));
      arr.splice(clamped, 0, moved);
    });
  }

  // --- theme ops ---

  addTheme(theme: Theme): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const rootAny = r as { themes?: Theme[] };
      if (rootAny.themes == null) rootAny.themes = [] as Theme[];
      if (rootAny.themes.find((t) => t.id === theme.id)) return; // idempotent
      rootAny.themes.push(clone(theme) as Theme);
    });
  }

  applyTheme(themeId: string): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const rootAny = r as { themes?: Theme[] };
      if (!rootAny.themes?.find((t) => t.id === themeId)) {
        throw new Error(`[slides] theme '${themeId}' not in document`);
      }
      r.meta.themeId = themeId;
      // The slides of any other imported master are re-skinned too.
      for (const m of (r as { masters?: Master[] }).masters ?? []) {
        if (m.id !== r.meta.masterId) m.themeId = themeId;
      }
    });
  }

  updateTheme(themeId: string, patch: ThemePatch): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const theme = (r as { themes?: Theme[] }).themes?.find(
        (t) => t.id === themeId,
      );
      if (!theme) {
        throw new Error(`[slides] theme '${themeId}' not in document`);
      }
      if (patch.name !== undefined) theme.name = patch.name;
      // Per-key assignment mutates the live CRDT object in place.
      if (patch.colors) {
        for (const [k, v] of Object.entries(patch.colors)) {
          (theme.colors as Record<string, string>)[k] = v as string;
        }
      }
      if (patch.fonts) {
        for (const [k, v] of Object.entries(patch.fonts)) {
          (theme.fonts as Record<string, string>)[k] = v as string;
        }
      }
    });
  }

  updateMaster(masterId: string, patch: MasterPatch): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const master = (r as { masters?: Master[] }).masters?.find(
        (m) => m.id === masterId,
      );
      if (!master) {
        throw new Error(`[slides] master '${masterId}' not in document`);
      }
      if (patch.background) {
        if (patch.background.fill !== undefined) {
          master.background.fill = clone(patch.background.fill);
        }
        if (patch.background.image !== undefined) {
          if (patch.background.image === null) delete master.background.image;
          else master.background.image = clone(patch.background.image);
        }
      }
      if (patch.placeholderStyles) {
        for (const [key, stylePatch] of Object.entries(
          patch.placeholderStyles,
        )) {
          const existing = master.placeholderStyles[key] as
            | Record<string, unknown>
            | undefined;
          if (!existing) {
            throw new Error(
              `[slides] placeholder style '${key}' not on master '${masterId}'`,
            );
          }
          for (const [k, v] of Object.entries(stylePatch)) existing[k] = v;
        }
        this.cascadeMasterStyles(
          r,
          master as Master,
          Object.keys(patch.placeholderStyles),
        );
      }
    });
  }

  /**
   * Re-seed placeholder typography on EMPTY placeholders of the patched
   * types across every slide on this master. Mirrors
   * MemSlidesStore.cascadeMasterStyles; runs inside the ambient update.
   */
  private cascadeMasterStyles(
    r: YorkieSlidesRoot,
    master: Master,
    types: string[],
  ): void {
    const deck = r as unknown as SlidesDocument;
    const theme =
      slideTheme({ masterId: master.id }, deck) ?? deck.themes?.[0] ?? defaultLight;
    const typeSet = new Set(types);
    for (const slide of r.slides) {
      if (slideMaster(slide, deck)?.id !== master.id) continue;
      for (const el of slide.elements as unknown as YorkieElement[]) {
        if (el.type !== 'text') continue;
        const t = el.placeholderRef?.type;
        if (!t || !typeSet.has(t)) continue;
        // `el.data` is required by the model but has been observed absent;
        // there is nothing to re-seed on an element with no body, and
        // `ensureSlidesRoot` owns the repair.
        const data = el.data as { blocks?: unknown } | undefined;
        if (!data) continue;
        const blocks = yorkieToPlain<Block[]>(data.blocks);
        if (!Array.isArray(blocks) || !isBlocksEmpty(blocks)) continue;
        // Banded for the reason `resolveMasterAndTheme()` bands the master it
        // returns: this style is read straight off the live CRDT (any
        // collaborator can write it, and `updateMaster` hands us the unbanded
        // object it just patched), and `seedPlaceholderBlocks` *commits* its
        // `fontSize` / `lineHeight` into real blocks — where a later read band
        // would only hide the poisoned value from this client.
        const style = yorkieToPlain<PlaceholderStyle>(
          (master.placeholderStyles as Record<string, unknown>)[t],
        );
        if (style) {
          data.blocks = clone(
            seedPlaceholderBlocks(bandPlaceholderStyleNumerics(style, t), theme),
          );
        }
      }
    }
  }

  updateLayout(layoutId: string, patch: LayoutPatch): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const layout = r.layouts.find((l) => l.id === layoutId);
      if (!layout) {
        throw new Error(`[slides] layout '${layoutId}' not in document`);
      }
      if (patch.name !== undefined) layout.name = patch.name;
      if (patch.background !== undefined) {
        if (patch.background === null) delete layout.background;
        else layout.background = clone(patch.background);
      }
    });
  }

  updateLayoutPlaceholderFrame(
    layoutId: string,
    ref: PlaceholderRef,
    frame: Partial<Frame>,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const layout = r.layouts.find((l) => l.id === layoutId);
      if (!layout) {
        throw new Error(`[slides] layout '${layoutId}' not in document`);
      }
      const refs = slotRefsForLayout(
        yorkieToPlain<Layout>(layout as unknown),
      );
      const idx = refs.findIndex(
        (s) => s.type === ref.type && s.index === ref.index,
      );
      if (idx === -1) {
        throw new Error(
          `[slides] placeholder slot ${ref.type}#${ref.index} not in layout '${layoutId}'`,
        );
      }
      const spec = layout.placeholders[idx];
      const oldFrame: Frame = { ...spec.frame };
      writeFrame(spec, frame);
      const newFrame: Frame = { ...spec.frame };
      // Cascade: re-flow matching placeholders that still track the slot.
      for (const slide of r.slides) {
        if (slide.layoutId !== layoutId) continue;
        for (const el of slide.elements as unknown as YorkieElement[]) {
          if (
            el.placeholderRef?.type === ref.type &&
            el.placeholderRef.index === ref.index &&
            framesApproxEqual({ ...el.frame } as Frame, oldFrame)
          ) {
            replaceFrame(el, newFrame);
          }
        }
      }
    });
  }

  setUnit(unit: 'in' | 'cm'): void {
    this.requireBatch();
    if (unit !== 'in' && unit !== 'cm') {
      throw new Error(`[slides] invalid unit '${unit}'`);
    }
    this.withUpdate((r) => {
      r.meta.unit = unit;
    });
  }

  setSlideHeight(height: number): void {
    this.requireBatch();
    if (!Number.isFinite(height) || height <= 0) {
      throw new Error(`[slides] invalid slide height '${height}'`);
    }
    // Store no more than `deckSlideHeight` will render, or the deck is
    // rescaled by one factor and drawn at another.
    height = Math.min(MAX_DECK_SLIDE_HEIGHT, height);
    this.withUpdate((r) => {
      const oldH = deckSlideHeight(
        r.meta as unknown as { slideHeight?: number },
      );
      if (height === oldH) return;
      const factor = height / oldH;
      for (const s of r.slides) {
        // Pass 1: scale every top-level element vertically via the shared
        // helper (identical logic runs against MemSlidesStore's plain
        // model and this live CRDT proxy — the mutations are the same).
        for (const el of s.elements) {
          scaleElementHeight(el as unknown as ModelElement, factor);
        }
        // Pass 2: recompute connector frames off the moved endpoints /
        // targets. Build a RECURSIVE lookup (unwrap each top-level element
        // to plain, then `buildElementWorldLookup` descends into groups) so
        // a connector attached to a grouped element resolves — matching
        // MemSlidesStore's `elementsLookup`. A top-level-only lookup would
        // collapse such a connector to the origin and diverge from mem.
        const plainEls = s.elements.map(
          (e) => unwrapElement(e) as unknown as ModelElement,
        );
        const lookup = buildElementWorldLookup(plainEls);
        for (const el of s.elements) {
          if (el.type !== 'connector') continue;
          const plain = unwrapElement(el) as unknown as ConnectorElement;
          replaceFrame(
            el as unknown as { frame: Frame },
            computeConnectorFrame(plain, lookup),
          );
        }
      }
      for (const master of (r as { masters?: Master[] }).masters ?? []) {
        for (const el of master.staticElements ?? []) scaleElementHeight(el, factor);
      }
      // Rescale the deck's layout placeholders in place so a later
      // addSlide / layout-change seeds geometry in the new height space, and
      // its decoration so it stays put behind the slides (mirrors
      // MemSlidesStore's scaleLayoutsByFactor).
      for (const layout of r.layouts ?? []) {
        for (const el of (layout as { staticElements?: ModelElement[] })
          .staticElements ?? []) {
          scaleElementHeight(el, factor);
        }
        for (const p of (layout as { placeholders?: { frame: Frame }[] })
          .placeholders ?? []) {
          writeFrame(p, { y: p.frame.y * factor, h: p.frame.h * factor });
        }
      }
      // The pins of comments keep their place among the elements.
      for (const id of Object.keys(r.comments ?? {})) {
        const anchor = r.comments![id]?.anchor;
        if (anchor?.kind === 'slides' && typeof anchor.y === 'number') anchor.y *= factor;
      }
      (r.meta as unknown as { slideHeight?: number }).slideHeight = height;
    });
  }

  pushRecentColor(hex: string): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const meta = r.meta as { recentColors?: ArrayLike<string> };
      // Read the existing entries by index rather than `yorkieToPlain`:
      // a live CRDT array proxy inside `doc.update` throws on `toJSON`
      // (it only serializes cleanly outside a mutation context). Index
      // access / `.length` mirror how guides are read in `removeGuide`.
      const existing: string[] = [];
      const arr = meta.recentColors;
      if (arr) {
        for (let i = 0; i < arr.length; i++) existing.push(String(arr[i]));
      }
      meta.recentColors = pushRecent(existing, hex);
    });
  }

  addDeckFonts(fonts: readonly DeckFont[]): void {
    this.requireBatch();
    this.withUpdate((r) => appendDeckFonts(r.meta, fonts));
  }

  applyLayout(slideId: string, layoutId: string): void {
    this.requireBatch();
    const layout = this.resolveLayout(layoutId);
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const { masterId, master, theme } = this.resolveMasterAndTheme(layout, s.masterId);
      // Cast through unknown: Yorkie array proxies expose the same shape
      // as plain Slide for the operations applyLayoutToSlide performs
      // (property assignment on slide.layoutId; splice on slide.elements).
      const settlePins = this.holdCommentPins(r, s);
      applyLayoutToSlide(s as unknown as ModelSlide, layout, { master, theme });
      settlePins();
      if (masterId !== undefined) s.masterId = masterId;
      else if (s.masterId !== undefined) delete s.masterId;
    });
  }

  /**
   * Resolve, from the Yorkie root, the master + theme a slide on master
   * `current` has once it takes `layout`, and the `masterId` to store on it
   * (mirrors MemSlidesStore's `masterForLayout`), falling back
   * to defaults if the document predates the v0.5 theme system. The
   * fallback matches what `ensureSlidesRoot` would backfill, so callers
   * can rely on a non-null pair without checking.
   */
  private resolveMasterAndTheme(
    layout: Layout,
    current: string | undefined,
  ): { masterId: string | undefined; master: Master; theme: Theme } {
    // Prefer the ambient batch root so we observe theme/master edits made
    // earlier in the same batch and never read across a transaction
    // boundary. Falls back to the committed root when called outside a
    // batch. `yorkieToPlain` unwraps object/array fields fine on a live
    // in-update proxy (only primitive arrays lack `toJSON`).
    const root = (this.activeRoot ?? this.doc.getRoot()) as {
      meta?: { themeId?: string; masterId?: string };
      themes?: unknown;
      masters?: unknown;
    };
    const themes = yorkieToPlain<Theme[]>(root.themes) ?? [];
    // Banded here as well as in `read()`, because this is the reader that
    // actually feeds `seedPlaceholderBlocks`: without it a poisoned master's
    // `fontSize` is *committed* to the CRDT inside the blocks a layout change
    // seeds, where a later read band would only hide it from this client.
    const masters = (yorkieToPlain<Master[]>(root.masters) ?? []).map((m) =>
      bandMasterNumerics(m),
    );
    const meta = yorkieToPlain<{ themeId?: string; masterId?: string }>(root.meta) ?? {};
    const deck = { meta: meta as Meta, masters, themes };
    const masterId = masterIdForLayout(layout, current, deck);
    return {
      masterId,
      master: slideMaster({ masterId }, deck) ?? masters[0] ?? DEFAULT_MASTER,
      theme: slideTheme({ masterId }, deck) ?? themes[0] ?? defaultLight,
    };
  }

  /**
   * Resolve a layout by id from the document's own `layouts[]` so theme
   * builder edits are honored, falling back to the shared built-in —
   * scaled to the deck's height, as `MemSlidesStore` does — when the
   * document lacks a copy (pre-PR1 docs, a built-in added after the deck
   * was made, unknown id). Reads the ambient batch root when inside a
   * batch so it observes edits made earlier in the same transaction.
   */
  private resolveLayout(layoutId: string): Layout {
    const root = (this.activeRoot ?? this.doc.getRoot()) as {
      layouts?: unknown;
      meta?: unknown;
    };
    const layouts = yorkieToPlain<Layout[]>(root.layouts) ?? [];
    const meta = yorkieToPlain<{ slideHeight?: number }>(root.meta) ?? {};
    // Banded here as well as in `read()`, and for the reason the master is
    // banded in `resolveMasterAndTheme()`: this is the reader `addSlide` and
    // `applyLayout` use, so a peer-poisoned placeholder spec's typography is
    // *committed* into the real elements the layout materializes rather than
    // merely rendered. The built-in fallback needs no band.
    const own = layouts.find((l) => l.id === layoutId);
    return own
      ? bandLayoutNumerics(own)
      : resolveDeckLayout(layouts, layoutId, deckSlideHeight(meta));
  }

  // --- element ops ---

  addElement(slideId: string, init: ElementInit, parentGroupId?: string): string {
    this.requireBatch();
    const id = generateId();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);

      // Resolve the target array — slide root or a group's children.
      let targetArray: ProxyArray;
      if (parentGroupId !== undefined) {
        const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, parentGroupId);
        if (!path) {
          throw new Error(
            `[slides] addElement(): parent group not found: ${parentGroupId}`,
          );
        }
        const parentEl = path[path.length - 1];
        if (parentEl.type !== 'group') {
          throw new Error(
            `[slides] addElement(): element ${parentGroupId} is not a group`,
          );
        }
        targetArray = (parentEl.data as { children: ProxyArray }).children;
      } else {
        targetArray = s.elements as unknown as ProxyArray;
      }

      if (init.type === 'text') {
        const { blocks, ...body } = init.data;
        (targetArray as unknown as YorkieElement[]).push({
          id,
          type: 'text',
          frame: { ...init.frame },
          ...(init.morphKey !== undefined && { morphKey: init.morphKey }),
          // Keep everything beside the blocks (autofit, anchor, inset,
          // direction, …): a pasted text box must look like its source.
          data: { ...clone(body), blocks: clone(blocks ?? []) },
        } as YorkieElement);
        return;
      }
      if (init.type === 'connector') {
        // Connectors carry a derived `frame` cache. The insert call path
        // (buildConnectorInit) pre-fills it correctly, but any future
        // paste/import path could store a degenerate `{0,0,0,0}` frame
        // and silently break selection bbox. Recompute defensively from
        // the endpoints + current slide elements.
        const lookup = this.slideElementsLookup(s);
        const next = { ...clone(init), id } as ConnectorElement;
        next.frame = computeConnectorFrame(next, lookup);
        (targetArray as unknown as YorkieElement[]).push(next as unknown as YorkieElement);
        return;
      }
      (targetArray as unknown as YorkieElement[]).push({ ...clone(init), id } as YorkieElement);
    });
    return id;
  }

  /**
   * Call before an edit that can remove elements of `s`, and the function it
   * returns after it: comment pins on removed elements then stay where they
   * were. The threads stay too, as orphans, and one undo brings both back.
   */
  private holdCommentPins(r: YorkieSlidesRoot, s: YorkieSlide): () => void {
    const anchors = Object.keys(r.comments ?? {})
      .map((id) => r.comments![id]?.anchor)
      .filter((a) => a?.kind === 'slides' && a.slideId === s.id && a.elementId !== undefined);
    if (anchors.length === 0) return () => {};
    const elements = () => Array.from(s.elements).map((e) => this.readElement(e));
    const frames = elementFrames(elements());
    return () => {
      const left = new Set(flattenElements(elements()).map((e) => e.id));
      for (const a of anchors) {
        const frame = frames.get(a.elementId!);
        if (!frame || left.has(a.elementId!)) continue;
        const p = frameFractionToWorld(frame, a.u ?? 0.5, a.v ?? 0.5);
        a.x = p.x;
        a.y = p.y;
      }
    };
  }

  /**
   * Prune `slide.animations` entries whose `elementId` is in `removedIds`.
   * Deletes the `animations` key when the array becomes empty, mirroring
   * the `removeAnimation` pattern.
   */
  private pruneYorkieAnimationsFor(
    s: YorkieSlide,
    removedIds: Set<string>,
  ): void {
    const sAny = s as unknown as { animations?: Array<{ id: string; elementId: string }> };
    if (s.triggers) {
      const { triggers } = pruneMotion(plainMotion(s), (id) => removedIds.has(id));
      if (triggers) s.triggers = triggers;
      else delete s.triggers;
    }
    if (!sAny.animations) return;
    // Iterate from back to front so splice indices remain stable.
    for (let i = sAny.animations.length - 1; i >= 0; i--) {
      if (removedIds.has(sAny.animations[i].elementId)) {
        (sAny.animations as unknown as { splice(i: number, d: number): void }).splice(i, 1);
      }
    }
    if (sAny.animations.length === 0) {
      delete sAny.animations;
    }
  }

  removeElement(slideId: string, elementId: string): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const settlePins = this.holdCommentPins(r, s);
      // Walk the element tree so removal works for both slide-root and
      // group-nested elements. Connector cascade sweep must run BEFORE
      // splicing so attached siteWorldPos still resolves. (Q4 c1 policy.)
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      this.detachConnectorsTargeting(s, elementId);
      // Collect ids of the element + all group descendants BEFORE splicing
      // so the subtree is still reachable for id extraction.
      const removed = path[path.length - 1] as unknown as ModelElement;
      const removedIds = new Set(flattenElements([removed]).map((e) => e.id));
      const parentArray = this.resolveYorkieParentArray(s, path);
      const i = parentArray.findIndex((e) => e.id === elementId);
      (parentArray as unknown as { splice(i: number, d: number): void }).splice(i, 1);
      this.pruneYorkieAnimationsFor(s as unknown as YorkieSlide, removedIds);
      this.pruneEmptyYorkieAncestorGroups(s, path);
      settlePins();
    });
  }

  removeElements(slideId: string, elementIds: string[]): void {
    this.requireBatch();
    const set = new Set(elementIds);
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const settlePins = this.holdCommentPins(r, s);
      // Collect paths before any removal so they all resolve correctly.
      const paths = new Map<string, ProxyArray[]>();
      for (const id of set) {
        const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, id);
        if (path) paths.set(id, path);
      }
      // Cascade sweep: convert endpoints attached to any about-to-be-removed
      // element to free endpoints before any source is dropped.
      for (const id of set) {
        this.detachConnectorsTargeting(s, id);
      }
      // Union ids of each removed element + its group descendants for animation pruning.
      const removedIds = new Set<string>();
      for (const path of paths.values()) {
        const leaf = path[path.length - 1] as unknown as ModelElement;
        for (const e of flattenElements([leaf])) removedIds.add(e.id);
      }
      // Remove from deepest leaves first (longest path first) to avoid stale
      // parent refs. Group by parent and splice all at once per parent array.
      type ParentEntry = { parentArray: ProxyArray; ids: Set<string>; repPath: ProxyArray[] };
      const byParent = new Map<string, ParentEntry>();
      for (const [id, path] of paths) {
        const parentArray = this.resolveYorkieParentArray(s, path);
        const parentPathKey = path.slice(0, -1).map((e) => e.id).join('/');
        if (!byParent.has(parentPathKey)) {
          byParent.set(parentPathKey, { parentArray, ids: new Set(), repPath: path });
        }
        byParent.get(parentPathKey)!.ids.add(id);
      }
      for (const { parentArray, ids, repPath } of byParent.values()) {
        removeIdsFromYorkieArray(parentArray, ids);
        this.pruneEmptyYorkieAncestorGroups(s, repPath);
      }
      this.pruneYorkieAnimationsFor(s as unknown as YorkieSlide, removedIds);
      settlePins();
    });
  }

  updateElementFrame(
    slideId: string,
    elementId: string,
    frame: Partial<Frame>,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      // Walk the element tree so updates work for both slide-root and
      // group-nested elements.
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type === 'connector') {
        // Connector frame is derived from endpoint positions — patching it
        // directly would leave the cached bbox out of sync with the
        // endpoints. Callers must mutate endpoints via
        // `updateConnectorEndpoint`, which recomputes the frame for them.
        throw new Error(
          `Element ${elementId} is a connector; update its endpoints instead of its frame`,
        );
      }
      const eAny = e as { frame: Frame };
      const oldW = eAny.frame.w;
      const oldH = eAny.frame.h;
      writeFrame(eAny, frame);
      // Tables paint cells from `data.columnWidths` and
      // `data.rows[].height` (authoritative per design); a frame
      // resize that bypassed those would leave the painted footprint
      // disconnected from the selection bbox / hit-test region. Mirror
      // the MemSlidesStore CR#4 fix here so the Yorkie code path
      // (which the live app actually runs) keeps the model coherent
      // when the element-level resize handles drag the table's outer
      // frame.
      if (e.type === 'table') {
        const dataAny = (e as { data: { columnWidths: number[]; rows: { height: number }[] } }).data;
        if (eAny.frame.w !== oldW && oldW > 0) {
          const sx = eAny.frame.w / oldW;
          for (let c = 0; c < dataAny.columnWidths.length; c++) {
            dataAny.columnWidths[c] = dataAny.columnWidths[c] * sx;
          }
        }
        if (eAny.frame.h !== oldH && oldH > 0) {
          const sy = eAny.frame.h / oldH;
          for (const row of dataAny.rows) {
            row.height = row.height * sy;
          }
        }
      }
      // Refresh the cached frames of connectors whose endpoints attach to
      // this element. The renderer reads endpoints live, so the visual
      // line already follows the source move — but selection bbox /
      // hit-testing uses the cached `frame`, which must stay fresh.
      this.recomputeDependentConnectorFrames(s, elementId);
    });
  }

  updateElementData(slideId: string, elementId: string, patch: object): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      // Walk the element tree so updates work for both slide-root and
      // group-nested elements.
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type === 'connector') {
        // Connectors have no `data` sub-object; use
        // `updateConnectorEndpoint` / `updateConnectorArrowheads`.
        throw new Error(
          `Element ${elementId} is a connector; use updateConnectorEndpoint / updateConnectorArrowheads`,
        );
      }
      // For text elements, text content goes through `withTextElement`; we
      // ignore any `blocks` field in the patch to avoid clobbering.
      const source = { ...(patch as object) } as Record<string, unknown>;
      if (e.type === 'text') {
        delete source.blocks;
        if (Object.keys(source).length === 0) return;
      }
      // Apply key-by-key, IN-PLACE on the Yorkie data object. Re-assigning
      // the whole `data` field breaks for groups because `data.children` is
      // a nested Yorkie.Array (CRDT subtree) — spreading it would expose
      // its proxy methods, and Yorkie rejects functions on `set`. Mutating
      // individual fields preserves the children array as-is.
      //
      // Explicit `undefined` removes the key (JSON.stringify strips
      // undefined, so the previous clone-and-spread silently dropped
      // clears — e.g., `{ crop: undefined }` for Reset Crop).
      const data = (e as { data: Record<string, unknown> }).data;
      for (const [k, v] of Object.entries(source)) {
        if (v === undefined) {
          delete data[k];
        } else {
          data[k] = clone(v);
        }
      }
    });
  }

  updateConnectorEndpoint(
    slideId: string,
    elementId: string,
    side: 'start' | 'end',
    endpoint: Endpoint,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'connector') {
        throw new Error(`Element ${elementId} is not a connector`);
      }
      const c = e as unknown as {
        start: Endpoint;
        end: Endpoint;
        frame: Frame;
      };
      if (side === 'start') c.start = clone(endpoint);
      else c.end = clone(endpoint);
      // Recompute the cached frame from the (post-update) endpoints +
      // current slide elements.
      const plain = unwrapElement(e) as unknown as ConnectorElement;
      replaceFrame(c, computeConnectorFrame(plain, this.slideElementsLookup(s)));
    });
  }

  updateConnectorArrowheads(
    slideId: string,
    elementId: string,
    heads: {
      start?: ArrowheadStyle | null;
      end?:   ArrowheadStyle | null;
    },
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'connector') {
        throw new Error(`Element ${elementId} is not a connector`);
      }
      const c = e as unknown as {
        arrowheads: { start?: ArrowheadStyle; end?: ArrowheadStyle };
      };
      // Build a fresh arrowheads object — never mutate the existing one
      // in place, since snapshot references may hold the prior shape.
      const prev =
        yorkieToPlain<{ start?: ArrowheadStyle; end?: ArrowheadStyle }>(
          c.arrowheads,
        ) ?? {};
      const next: { start?: ArrowheadStyle; end?: ArrowheadStyle } = {
        ...prev,
      };
      for (const side of ['start', 'end'] as const) {
        if (!(side in heads)) continue; // undefined = "don't touch"
        const value = heads[side];
        if (value === null) {
          delete next[side];
        } else if (value !== undefined) {
          next[side] = clone(value);
        }
      }
      c.arrowheads = next;
    });
  }

  updateConnectorStroke(
    slideId: string,
    elementId: string,
    stroke: Stroke | undefined,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'connector') {
        throw new Error(`Element ${elementId} is not a connector`);
      }
      const c = e as unknown as { stroke?: Stroke };
      if (stroke === undefined) {
        delete c.stroke;
      } else {
        c.stroke = clone(stroke);
      }
    });
  }

  updateConnectorRouting(
    slideId: string,
    elementId: string,
    routing: ConnectorRouting,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'connector') {
        throw new Error(`Element ${elementId} is not a connector`);
      }
      const c = e as unknown as {
        routing: ConnectorRouting;
        elbowBend?: number;
        curveBend?: number;
        preset?: ConnectorPreset;
        frame: Frame;
      };
      if (c.routing === routing) return;
      c.routing = routing;
      // Persisted bend is only meaningful for its own routing kind;
      // drop the stored value on the way out so a future return to
      // that routing starts from the default.
      if (routing !== 'elbow') delete c.elbowBend;
      if (routing !== 'curved') delete c.curveBend;
      delete c.preset;
      const plain = unwrapElement(e) as unknown as ConnectorElement;
      replaceFrame(c, computeConnectorFrame(plain, this.slideElementsLookup(s)));
    });
  }

  updateConnectorElbowBend(
    slideId: string,
    elementId: string,
    bend: number | undefined,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'connector') {
        throw new Error(`Element ${elementId} is not a connector`);
      }
      const c = e as unknown as {
        routing: ConnectorRouting;
        elbowBend?: number;
        preset?: ConnectorPreset;
        frame: Frame;
      };
      // Race-safety in collaborative sessions: a routing-change away
      // from elbow during the drag already cleared elbowBend via
      // `updateConnectorRouting`; silently drop this late write so the
      // last-write-wins routing change is preserved.
      if (c.routing !== 'elbow') return;
      if (bend === undefined || !Number.isFinite(bend)) {
        delete c.elbowBend;
      } else {
        // Round to 0.01 to keep the CRDT payload tidy under drag updates.
        c.elbowBend = Math.round(bend * 100) / 100;
        delete c.preset;
      }
      const plain = unwrapElement(e) as unknown as ConnectorElement;
      replaceFrame(c, computeConnectorFrame(plain, this.slideElementsLookup(s)));
    });
  }

  updateConnectorCurveBend(
    slideId: string,
    elementId: string,
    bend: number | undefined,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'connector') {
        throw new Error(`Element ${elementId} is not a connector`);
      }
      const c = e as unknown as {
        routing: ConnectorRouting;
        curveBend?: number;
        preset?: ConnectorPreset;
        frame: Frame;
      };
      // Same race-safety as updateConnectorElbowBend.
      if (c.routing !== 'curved') return;
      if (bend === undefined || !Number.isFinite(bend)) {
        delete c.curveBend;
      } else {
        const rounded = Math.round(bend * 100) / 100;
        c.curveBend = Math.min(CURVE_BEND_MAX, Math.max(CURVE_BEND_MIN, rounded));
        delete c.preset;
      }
      const plain = unwrapElement(e) as unknown as ConnectorElement;
      replaceFrame(c, computeConnectorFrame(plain, this.slideElementsLookup(s)));
    });
  }

  updateConnectorPreset(
    slideId: string,
    elementId: string,
    preset: ConnectorPreset | undefined,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'connector') {
        throw new Error(`Element ${elementId} is not a connector`);
      }
      const c = e as unknown as {
        preset?: ConnectorPreset;
        elbowBend?: number;
        curveBend?: number;
        frame: Frame;
      };
      if (preset === undefined) {
        delete c.preset;
      } else {
        c.preset = clone(preset);
        delete c.elbowBend;
        delete c.curveBend;
      }
      const plain = unwrapElement(e) as unknown as ConnectorElement;
      replaceFrame(c, computeConnectorFrame(plain, this.slideElementsLookup(s)));
    });
  }

  updateConnectorLabel(
    slideId: string,
    elementId: string,
    label: TextBody | undefined,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'connector') {
        throw new Error(`Element ${elementId} is not a connector`);
      }
      writeConnectorLabel(e, label);
    });
  }

  reorderElement(slideId: string, elementId: string, toIndex: number): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      // Walk the element tree so reorder works for both slide-root and
      // group-nested elements.
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const parentArray = this.resolveYorkieParentArray(s, path);
      const from = parentArray.findIndex((e) => e.id === elementId);
      // Rebuild the element so its data is detached from the proxy —
      // safer to re-insert into the Yorkie array.
      const rebuilt = unwrapElement(parentArray[from]) as YorkieElement;
      (parentArray as unknown as { splice(f: number, d: number): void }).splice(from, 1);
      const clamped = Math.max(0, Math.min(toIndex, parentArray.length));
      (parentArray as unknown as { splice(at: number, del: number, item: YorkieElement): void }).splice(clamped, 0, rebuilt);
    });
  }

  // --- group / ungroup ---

  group(
    slideId: string,
    elementIds: string[],
  ): { groupId: string; excludedConnectorIds: string[] } {
    this.requireBatch();

    if (elementIds.length < 2) {
      throw new Error(
        `[slides] group() requires at least 2 elements, got ${elementIds.length}`,
      );
    }

    let groupId = '';
    let excludedConnectorIds: string[] = [];

    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);

      const proxyElements = s.elements as unknown as ProxyArray;

      // All ids must exist somewhere on this slide.
      const paths = new Map<string, ProxyArray[]>();
      for (const id of elementIds) {
        const path = yorkieFindElementPath(proxyElements, id);
        if (!path) throw new Error(`[slides] group(): element not found: ${id}`);
        paths.set(id, path);
      }

      // All candidates must share the same parent.
      const parentKeyOf = (id: string): string => {
        const path = paths.get(id)!;
        if (path.length === 1) return '';
        return path[path.length - 2].id;
      };
      const firstParentKey = parentKeyOf(elementIds[0]);
      for (const id of elementIds.slice(1)) {
        if (parentKeyOf(id) !== firstParentKey) {
          throw new Error(
            `[slides] group(): all elements must share the same parent`,
          );
        }
      }

      // Resolve the parent array.
      let parentArray: ProxyArray;
      if (firstParentKey === '') {
        parentArray = proxyElements;
      } else {
        const parentPath = yorkieFindElementPath(proxyElements, firstParentKey);
        if (!parentPath) {
          throw new Error(`[slides] group(): parent not found: ${firstParentKey}`);
        }
        const parentEl = parentPath[parentPath.length - 1];
        if (parentEl.type !== 'group') {
          throw new Error(`[slides] group(): parent is not a group: ${firstParentKey}`);
        }
        parentArray = (parentEl.data as { children: ProxyArray }).children;
      }

      const candidateSet = new Set(elementIds);
      // Resolve candidates in parent-array order.
      const allCandidatesInOrder = parentArray.filter(e => candidateSet.has(e.id));

      // No placeholderRef on any candidate.
      for (const el of allCandidatesInOrder) {
        if ((el as { placeholderRef?: unknown }).placeholderRef != null) {
          throw new Error(
            `[slides] group(): placeholderRef cannot be grouped (element ${el.id})`,
          );
        }
      }

      // Connector partition: connectors whose both endpoints are internal join
      // the group; those with an external endpoint are excluded.
      const internalCandidates: ProxyArray = [];
      const excluded: string[] = [];

      for (const el of allCandidatesInOrder) {
        if (el.type !== 'connector') {
          internalCandidates.push(el);
          continue;
        }
        const c = el as unknown as { start: Endpoint; end: Endpoint };
        const startInternal =
          c.start.kind === 'free' ||
          candidateSet.has((c.start as { elementId?: string }).elementId ?? '');
        const endInternal =
          c.end.kind === 'free' ||
          candidateSet.has((c.end as { elementId?: string }).elementId ?? '');
        if (startInternal && endInternal) {
          internalCandidates.push(el);
        } else {
          excluded.push(el.id);
          candidateSet.delete(el.id);
        }
      }
      excludedConnectorIds = excluded;

      if (internalCandidates.length < 2) {
        throw new Error(
          `[slides] group(): cannot create a group: only ${internalCandidates.length} non-connector element(s) remain after excluding cross-group connectors`,
        );
      }

      const candidatesInOrder = internalCandidates;

      // Compute the cumulative ancestor transform from slide-root to parent space.
      const ancestorTransform = yorkieResolveAncestorTransform(proxyElements, firstParentKey);

      // Compute world frames for each candidate.
      const worldFrames = candidatesInOrder.map(el => {
        // Through `readFrame`, not raw: `ensureSlidesRoot` repairs only
        // top-level `slide.elements`, so a candidate that is itself inside
        // a group can still be the frameless / rotation-less shape this
        // whole guard exists for. `applyGroupTransformMatrix` would take
        // its sine and cosine and turn the group's AABB into NaN.
        const frame = this.readFrame((el as { frame: unknown }).frame);
        return applyGroupTransformMatrix(frame, ancestorTransform);
      });

      // Compute the rotated-corner AABB over all world frames.
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const wf of worldFrames) {
        const corners = frameCorners(wf);
        for (const [cx, cy] of corners) {
          if (cx < minX) minX = cx;
          if (cy < minY) minY = cy;
          if (cx > maxX) maxX = cx;
          if (cy > maxY) maxY = cy;
        }
      }
      // Clamp to at least 1px to prevent a degenerate (singular) group transform.
      const MIN_GROUP_DIM = 1;
      const groupWorldFrame: Frame = {
        x: minX, y: minY,
        w: Math.max(maxX - minX, MIN_GROUP_DIM),
        h: Math.max(maxY - minY, MIN_GROUP_DIM),
        rotation: 0,
      };

      // Convert the group's world frame back to parent-local space.
      const groupLocalFrame = applyInverseMatrix(groupWorldFrame, ancestorTransform);

      // Build a temporary GroupElement (plain object) to compute normalizeToGroupLocal.
      const tempGroup: GroupElement = {
        id: '__tmp__',
        type: 'group',
        frame: groupWorldFrame,
        data: { children: [] },
      };
      const groupSelfTransform = groupToTransform(tempGroup);

      // Build children with group-local frames from plain unwrapped copies.
      const childrenWithLocalFrames = candidatesInOrder.map((el, i) => {
        const plain = unwrapElement(el) as YorkieElement;
        const localFrame = normalizeToGroupLocal(worldFrames[i], tempGroup);
        if ((plain as { type: string }).type === 'connector') {
          // Normalize free endpoint coordinates from parent-local space to group-local.
          const plainConnector = plain as unknown as { start: Endpoint; end: Endpoint; frame: Frame };
          Object.assign(plain, mapConnectorPreset(plain as unknown as ConnectorElement, (p) => {
            const w = applyGroupTransformToPoint(p.x, p.y, ancestorTransform);
            return applyInversePoint(w.x, w.y, groupSelfTransform);
          }));
          for (const side of ['start', 'end'] as const) {
            const ep = plainConnector[side];
            if (ep.kind === 'free') {
              const worldPt = applyGroupTransformToPoint(ep.x, ep.y, ancestorTransform);
              const local = applyInversePoint(worldPt.x, worldPt.y, groupSelfTransform);
              plainConnector[side] = { kind: 'free', x: local.x, y: local.y };
            }
          }
          return { ...plain, frame: localFrame } as YorkieElement;
        }
        return { ...(plain as YorkieElement), frame: localFrame };
      });

      groupId = generateId();
      const newGroup: YorkieGroupElement = {
        id: groupId,
        type: 'group',
        frame: groupLocalFrame,
        data: {
          children: childrenWithLocalFrames as YorkieGroupElement['data']['children'],
          // Anchor the local coordinate space so group resize scales children.
          // (OOXML chExt/ext semantics — see GroupElement.data.refSize.)
          refSize: { w: groupLocalFrame.w, h: groupLocalFrame.h },
        },
      };

      // Insert the group at the front-most target position, remove candidates.
      const candidateIndices = candidatesInOrder.map(el =>
        parentArray.findIndex(p => p.id === el.id),
      );
      const frontMostIndex = Math.max(...candidateIndices);

      // Remove all internal candidates from the parent array.
      for (const el of candidatesInOrder) {
        const idx = parentArray.findIndex(p => p.id === el.id);
        if (idx !== -1) {
          (parentArray as unknown as { splice(i: number, d: number): void }).splice(idx, 1);
        }
      }

      // Insert the new group at the adjusted position.
      const removedBefore = candidateIndices.filter(i => i < frontMostIndex).length;
      const insertAt = Math.max(0, frontMostIndex - removedBefore);
      (parentArray as unknown as { splice(at: number, del: number, item: YorkieGroupElement): void })
        .splice(insertAt, 0, newGroup);
    });

    return { groupId, excludedConnectorIds };
  }

  refitGroup(slideId: string, groupId: string): void {
    this.requireBatch();

    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) return;

      const proxyElements = s.elements as unknown as ProxyArray;
      const path = yorkieFindElementPath(proxyElements, groupId);
      if (!path) return;

      const group = path[path.length - 1];
      if (group.type !== 'group') return;

      const plainGroup = unwrapElement(group) as unknown as GroupElement;
      if (plainGroup.data.children.length === 0) return;

      // Shared rotation-preserving refit math (see model/group.ts).
      // Children's world positions are invariant by construction.
      const { worldFrame: newFrame, localShift, newRefSize } =
        worldTightFrame(plainGroup);

      const EPS = 0.5;
      const close = (a: number, b: number) => Math.abs(a - b) < EPS;
      if (
        close(localShift.x, 0) &&
        close(localShift.y, 0) &&
        close(newRefSize.w, plainGroup.data.refSize?.w ?? plainGroup.frame.w) &&
        close(newRefSize.h, plainGroup.data.refSize?.h ?? plainGroup.frame.h)
      ) {
        // Local AABB already aligned with the local origin AND tight against
        // refSize — nothing to refit.
        return;
      }

      // Mutate the proxy in place to preserve Yorkie CRDT identity.
      const gAny = group as unknown as {
        frame: Frame;
        data: { refSize: { w: number; h: number }; children: ProxyArray };
      };
      replaceFrame(gAny, newFrame);
      writeRefSize(gAny, newRefSize);

      gAny.data.children.forEach((ch) => {
        const chAny = ch as unknown as {
          type: string;
          frame: Frame;
          start?: Endpoint;
          end?: Endpoint;
        };
        writeFrame(chAny, {
          x: chAny.frame.x - localShift.x,
          y: chAny.frame.y - localShift.y,
        });
        if (chAny.type === 'connector') {
          for (const side of ['start', 'end'] as const) {
            const ep = chAny[side];
            if (ep && ep.kind === 'free') {
              (chAny as unknown as Record<'start' | 'end', Endpoint>)[side] = {
                kind: 'free',
                x: ep.x - localShift.x,
                y: ep.y - localShift.y,
              };
            }
          }
        }
      });
    });
  }

  /**
   * Bake a proxy group's render-scale into its children and recurse into
   * any child group so the whole subtree rests at scale 1 (resting-scale
   * invariant, docs/design/slides/slides-group.md §6.1). Mirrors
   * `bakeGroupTree` in the in-memory store. Must be called inside an
   * active `withUpdate`.
   */
  private bakeProxyGroupTree(group: YorkieElement): void {
    const plainGroup = unwrapElement(group) as unknown as GroupElement;
    const gAny = group as unknown as {
      frame: Frame;
      data: { refSize: { w: number; h: number }; children: ProxyArray };
    };

    if (plainGroup.data.children.length === 0) {
      writeRefSize(gAny, { w: plainGroup.frame.w, h: plainGroup.frame.h });
      return;
    }

    // Seed a missing child-group refSize with its pre-scale frame before
    // baking, so the DFS below computes the child's scale correctly for
    // legacy documents. See the matching comment in memory.ts
    // `bakeGroupTree` — keep the two in sync.
    const pRefW = plainGroup.data.refSize?.w ?? plainGroup.frame.w;
    const pRefH = plainGroup.data.refSize?.h ?? plainGroup.frame.h;
    const psx = pRefW > 0 ? plainGroup.frame.w / pRefW : 1;
    const psy = pRefH > 0 ? plainGroup.frame.h / pRefH : 1;
    if (psx !== 1 || psy !== 1) {
      gAny.data.children.forEach((ch, i) => {
        const plainCh = plainGroup.data.children[i];
        if (plainCh.type === 'group' && !plainCh.data.refSize) {
          writeRefSize(
            ch as unknown as { data: { refSize?: { w: number; h: number } } },
            { w: plainCh.frame.w, h: plainCh.frame.h },
          );
        }
      });
    }

    const { children: bakedChildren, refSize } = bakeGroupScale(plainGroup);
    if (bakedChildren !== plainGroup.data.children) {
      gAny.data.children.forEach((ch, i) => {
        const next = bakedChildren[i];
        const chAny = ch as unknown as {
          type: string;
          frame: Frame;
          start?: Endpoint;
          end?: Endpoint;
        };
        replaceFrame(chAny, next.frame);
        if (next.type === 'connector') {
          (chAny as unknown as Record<'start' | 'end', Endpoint>).start = next.start;
          (chAny as unknown as Record<'start' | 'end', Endpoint>).end = next.end;
          if (next.preset) (chAny as { preset?: ConnectorPreset }).preset = next.preset;
        }
      });
    }
    writeRefSize(gAny, refSize);

    // Child groups were frame-scaled but keep their stale refSize, so they
    // now carry the parent's scale — settle them too (DFS).
    gAny.data.children.forEach((ch) => {
      if ((ch as unknown as { type: string }).type === 'group') {
        this.bakeProxyGroupTree(ch as unknown as YorkieElement);
      }
    });
  }

  bakeGroupResize(slideId: string, groupId: string): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) return;

      const proxyElements = s.elements as unknown as ProxyArray;
      const path = yorkieFindElementPath(proxyElements, groupId);
      if (!path) return;

      const group = path[path.length - 1];
      if (group.type !== 'group') return;

      this.bakeProxyGroupTree(group as unknown as YorkieElement);
    });
  }

  ungroup(slideId: string, groupId: string): string[] {
    this.requireBatch();

    let childIds: string[] = [];

    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const settlePins = this.holdCommentPins(r, s);

      const proxyElements = s.elements as unknown as ProxyArray;

      const path = yorkieFindElementPath(proxyElements, groupId);
      if (!path) throw new Error(`[slides] ungroup(): element not found: ${groupId}`);

      const group = path[path.length - 1];
      if (group.type !== 'group') {
        throw new Error(`[slides] ungroup(): element ${groupId} is not a group`);
      }

      // Resolve the parent array.
      let parentArray: ProxyArray;
      if (path.length === 1) {
        parentArray = proxyElements;
      } else {
        const parentEl = path[path.length - 2];
        parentArray = (parentEl.data as { children: ProxyArray }).children;
      }

      const groupIndex = parentArray.findIndex(e => e.id === groupId);

      // Settle any residual render-scale to 1 first (recursively) so the
      // bake below applies only translate/rotate. Otherwise a rotated
      // child under a non-uniform group scale would distort on ungroup
      // (the "smiley squishes" bug; see slides-group.md §6.1). No-op when
      // the invariant already holds.
      this.bakeProxyGroupTree(group as unknown as YorkieElement);

      // Unwrap the group proxy to a plain GroupElement so we can do math.
      const plainGroup = unwrapElement(group) as unknown as GroupElement;

      // Bake the group's transform into each child's frame.
      // For connectors, also transform free endpoints from group-local
      // to parent space so line geometry stays correct after ungroup.
      const groupTx = groupToTransform(plainGroup);
      const bakedChildren: YorkieElement[] = plainGroup.data.children.map((child) => {
        const next = {
          ...clone(child),
          frame: applyGroupTransform(child.frame, plainGroup),
        } as YorkieElement;
        if (next.type === 'connector') {
          Object.assign(next, mapConnectorPreset(child as ConnectorElement, (p) => applyGroupTransformToPoint(p.x, p.y, groupTx)));
          const c = next as unknown as { start: { kind: string; x: number; y: number }; end: { kind: string; x: number; y: number } };
          for (const side of ['start', 'end'] as const) {
            const ep = c[side];
            if (ep.kind === 'free') {
              const p = applyGroupTransformToPoint(ep.x, ep.y, groupTx);
              c[side] = { kind: 'free', x: p.x, y: p.y };
            }
          }
        }
        return next;
      });

      childIds = bakedChildren.map(c => (c as { id: string }).id);

      // Replace the group in the parent array with its children.
      (parentArray as unknown as {
        splice(i: number, d: number, ...items: YorkieElement[]): void
      }).splice(groupIndex, 1, ...bakedChildren);
      settlePins();
    });

    return childIds;
  }

  // --- text bridges ---
  //
  // Text bodies and notes are stored as plain `Block[]` JSON. The
  // Block[]-callback API is preserved so existing wiring (text-box-editor
  // → onCommit(blocks)) doesn't change. Concurrent edits resolve as
  // last-write-wins on commit (blur).

  withTextElement(
    slideId: string,
    elementId: string,
    fn: (blocks: Block[]) => Block[] | void,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      // Walk the element tree so updates work for both slide-root and
      // group-nested elements.
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'text') {
        throw new Error(`Element ${elementId} is not a text element`);
      }
      // Banded on the way in, so an edit of a body a peer poisoned writes
      // the repaired value back rather than carrying it forward — the same
      // band `read()` applies. See {@link bandElementText}.
      const blocks = bandBlockNumerics(
        yorkieToPlain<Block[]>((e.data as { blocks?: unknown }).blocks) ?? [],
      );
      const next = fn(blocks);
      // Always write back. `yorkieToPlain` returns a plain JSON copy
      // (Yorkie proxies don't expose live nested values for non-CRDT
      // fields), so a void-returning `fn` that mutates `blocks` in
      // place would otherwise have no effect — diverging from
      // MemSlidesStore where the callback receives the live reference.
      // `next ?? blocks` covers both the explicit-return path and the
      // void-mutation path with one assignment.
      // Per-field, not a wholesale replace of `data` — see `writeFrame`
      // for why replacing a nested Yorkie object turns a later undo into a
      // key deletion. `data` losing its node is the sibling of the frame
      // loss and is what `ensureSlidesRoot` used to die reading.
      const eAny = e as { data?: Record<string, unknown> };
      if (eAny.data) {
        eAny.data.blocks = clone(next ?? blocks);
      } else {
        eAny.data = { blocks: clone(next ?? blocks) };
      }
    });
  }

  withShapeText(
    slideId: string,
    elementId: string,
    fn: (blocks: Block[]) => Block[] | void,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const path = yorkieFindElementPath(s.elements as unknown as ProxyArray, elementId);
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'shape') {
        throw new Error(`Element ${elementId} is not a shape element`);
      }
      const eAny = e as { data: Record<string, unknown> };
      // Detect prior `text` presence via `yorkieToPlain` rather than the
      // `'text' in eAny.data` operator — the Yorkie proxy doesn't honor
      // `in` for fields added by prior batches, so the `in` check
      // false-negatives across batch boundaries and skips writes.
      const priorTextPlain = yorkieToPlain<{
        blocks?: Block[];
        autofit?: unknown;
        verticalAnchor?: unknown;
      }>(eAny.data.text);
      const hadTextField = priorTextPlain !== undefined;
      const priorText = priorTextPlain ?? {};
      // Banded like `withTextElement`'s body above.
      const priorBlocks = bandBlockNumerics(priorText.blocks ?? []);
      const returned = fn(priorBlocks);
      const nextBlocks = returned !== undefined ? clone(returned) : priorBlocks;
      // Concurrency-safety: we only ever WRITE the `data.text` field
      // — we never DELETE it. Deleting a whole field is a
      // wholesale-LWW op that can race against a concurrent peer's
      // typing in a way that wipes their content; writing
      // `{ ...text, blocks: [] }` is a per-field LWW op symmetric
      // with what `withTextElement.blocks` already does.
      //
      // The one shortcut: if the shape entered the edit with no body
      // (`data.text` absent) and exits with no body, skip the write
      // so we don't materialise an empty body on shapes the user
      // never typed into. Existing bodies the user cleared retain an
      // empty body (visually invisible — the renderer short-circuits
      // via `isBlocksEmpty`).
      if (isBlocksEmpty(nextBlocks) && !hadTextField) return;
      // Write strategy: for the FIRST write (no prior `text` field),
      // create the whole `text` object via assignment to `eAny.data.text`.
      // For SUBSEQUENT writes, mutate only the `blocks` sub-field of the
      // existing Yorkie subtree — re-assigning the whole `text` object on
      // top of an existing Yorkie subtree leaves the prior subtree's
      // state visible to readers (Yorkie's wholesale-replace semantic
      // for nested objects is opaque); but per-key assignment on a
      // CRDT-backed object propagates as expected.
      const existingText = eAny.data.text as
        | { blocks?: unknown; autofit?: unknown; verticalAnchor?: unknown }
        | undefined;
      if (existingText !== undefined) {
        existingText.blocks = clone(nextBlocks);
      } else {
        eAny.data.text = clone({ ...priorText, blocks: nextBlocks });
      }
    });
  }

  withNotes(slideId: string, fn: (blocks: Block[]) => Block[] | void): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      // Banded like `withTextElement`'s body above: notes are laid out by
      // the same docs engine in the speaker-notes pane.
      const blocks = bandBlockNumerics(
        yorkieToPlain<Block[]>((s as { notes: unknown }).notes) ?? [],
      );
      const next = fn(blocks);
      // Same rationale as withTextElement above — write back regardless
      // of whether `fn` returned a value or mutated in place.
      s.notes = clone(next ?? blocks) as unknown as YorkieSlide['notes'];
    });
  }

  insertTableRow(slideId: string, elementId: string, atIndex: number): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const e = this.requireTableElement(r, slideId, elementId);
      const nRows = e.data.rows.length;
      if (atIndex < 0 || atIndex > nRows) {
        throw new Error(
          `insertTableRow: atIndex ${atIndex} out of range [0, ${nRows}]`,
        );
      }
      const inheritFrom = e.data.rows[atIndex - 1] ?? e.data.rows[atIndex];
      const height = inheritFrom?.height ?? 30;
      const cells = e.data.columnWidths.map(() => ({
        body: { blocks: [] as Block[] },
        style: {},
      }));
      e.data.rows.splice(atIndex, 0, { height, cells });
      writeFrame(e, { h: e.frame.h + height });
    });
  }

  insertTableColumn(
    slideId: string,
    elementId: string,
    atIndex: number,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const e = this.requireTableElement(r, slideId, elementId);
      const nCols = e.data.columnWidths.length;
      if (atIndex < 0 || atIndex > nCols) {
        throw new Error(
          `insertTableColumn: atIndex ${atIndex} out of range [0, ${nCols}]`,
        );
      }
      const inheritWidth =
        e.data.columnWidths[atIndex - 1] ?? e.data.columnWidths[atIndex] ?? 100;
      e.data.columnWidths.splice(atIndex, 0, inheritWidth);
      for (const row of e.data.rows) {
        row.cells.splice(atIndex, 0, { body: { blocks: [] }, style: {} });
      }
      writeFrame(e, { w: e.frame.w + inheritWidth });
    });
  }

  deleteTableRow(slideId: string, elementId: string, atIndex: number): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const e = this.requireTableElement(r, slideId, elementId);
      const nRows = e.data.rows.length;
      if (atIndex < 0 || atIndex >= nRows) {
        throw new Error(
          `deleteTableRow: atIndex ${atIndex} out of range [0, ${nRows - 1}]`,
        );
      }
      if (nRows <= 1) {
        throw new Error(
          'deleteTableRow: cannot remove the last row of a table',
        );
      }
      const removedHeight = e.data.rows[atIndex].height;
      for (let row = 0; row < atIndex; row++) {
        const cells = e.data.rows[row].cells;
        for (let c = 0; c < cells.length; c++) {
          const cell = cells[c];
          if (!cell) continue;
          const rs = cell.rowSpan;
          if (rs === undefined || rs <= 1) continue;
          if (row + rs > atIndex) cell.rowSpan = rs - 1;
        }
      }
      e.data.rows.splice(atIndex, 1);
      writeFrame(e, { h: e.frame.h - removedHeight });
    });
  }

  deleteTableColumn(
    slideId: string,
    elementId: string,
    atIndex: number,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const e = this.requireTableElement(r, slideId, elementId);
      const nCols = e.data.columnWidths.length;
      if (atIndex < 0 || atIndex >= nCols) {
        throw new Error(
          `deleteTableColumn: atIndex ${atIndex} out of range [0, ${nCols - 1}]`,
        );
      }
      if (nCols <= 1) {
        throw new Error(
          'deleteTableColumn: cannot remove the last column of a table',
        );
      }
      const removedWidth = e.data.columnWidths[atIndex];
      for (const row of e.data.rows) {
        for (let c = 0; c < atIndex; c++) {
          const cell = row.cells[c];
          if (!cell) continue;
          const gs = cell.gridSpan;
          if (gs === undefined || gs <= 1) continue;
          if (c + gs > atIndex) cell.gridSpan = gs - 1;
        }
        row.cells.splice(atIndex, 1);
      }
      e.data.columnWidths.splice(atIndex, 1);
      writeFrame(e, { w: e.frame.w - removedWidth });
    });
  }

  mergeTableCells(
    slideId: string,
    elementId: string,
    range: { r0: number; c0: number; r1: number; c1: number },
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const e = this.requireTableElement(r, slideId, elementId);
      const nCols = e.data.columnWidths.length;
      const nRows = e.data.rows.length;
      const rmin = Math.min(range.r0, range.r1);
      const rmax = Math.max(range.r0, range.r1);
      const cmin = Math.min(range.c0, range.c1);
      const cmax = Math.max(range.c0, range.c1);
      if (rmax === rmin && cmax === cmin) {
        throw new Error(
          'mergeTableCells: range must span at least two cells',
        );
      }
      if (rmin < 0 || cmin < 0 || rmax >= nRows || cmax >= nCols) {
        throw new Error(
          `mergeTableCells: range (${rmin},${cmin})-(${rmax},${cmax}) out of range for ${nRows}x${nCols} table`,
        );
      }
      for (let row = rmin; row <= rmax; row++) {
        for (let c = cmin; c <= cmax; c++) {
          const cell = e.data.rows[row].cells[c];
          if (!cell) continue;
          if (cell.gridSpan === 0 || cell.rowSpan === 0) {
            const anchor = findMergeAnchorInData(e.data, row, c);
            if (
              anchor === null ||
              anchor.row < rmin ||
              anchor.col < cmin ||
              anchor.row > rmax ||
              anchor.col > cmax
            ) {
              throw new Error(
                `mergeTableCells: range overlaps an existing merge anchored at (${anchor?.row}, ${anchor?.col})`,
              );
            }
          }
        }
      }
      const anchor = e.data.rows[rmin].cells[cmin];
      if (!anchor) {
        throw new Error(
          `mergeTableCells: anchor cell (${rmin}, ${cmin}) missing`,
        );
      }
      anchor.gridSpan = cmax - cmin + 1;
      anchor.rowSpan = rmax - rmin + 1;
      for (let row = rmin; row <= rmax; row++) {
        for (let c = cmin; c <= cmax; c++) {
          if (row === rmin && c === cmin) continue;
          const cell = e.data.rows[row].cells[c];
          if (!cell) continue;
          cell.gridSpan = 0;
          cell.rowSpan = 0;
          cell.body = { blocks: [] };
          cell.style = {};
        }
      }
    });
  }

  unmergeTableCells(
    slideId: string,
    elementId: string,
    anchor: { row: number; col: number },
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const e = this.requireTableElement(r, slideId, elementId);
      const cell = e.data.rows[anchor.row]?.cells[anchor.col];
      if (!cell) {
        throw new Error(
          `unmergeTableCells: cell (${anchor.row}, ${anchor.col}) not found`,
        );
      }
      const gs = cell.gridSpan ?? 1;
      const rs = cell.rowSpan ?? 1;
      if (gs <= 1 && rs <= 1) {
        throw new Error(
          `unmergeTableCells: cell (${anchor.row}, ${anchor.col}) is not a merge anchor`,
        );
      }
      cell.gridSpan = undefined;
      cell.rowSpan = undefined;
      for (let row = anchor.row; row < anchor.row + rs; row++) {
        for (let c = anchor.col; c < anchor.col + gs; c++) {
          if (row === anchor.row && c === anchor.col) continue;
          const covered = e.data.rows[row]?.cells[c];
          if (!covered) continue;
          covered.gridSpan = undefined;
          covered.rowSpan = undefined;
        }
      }
    });
  }

  updateTableColumnWidths(
    slideId: string,
    elementId: string,
    widths: readonly number[],
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const e = this.requireTableElement(r, slideId, elementId);
      if (widths.length !== e.data.columnWidths.length) {
        throw new Error(
          `updateTableColumnWidths: length ${widths.length} != current column count ${e.data.columnWidths.length}`,
        );
      }
      // Per-slot LWW: write each column width individually. A wholesale
      // array replacement would issue one big LWW op instead of
      // per-element ones, losing concurrent-edit granularity on
      // adjacent columns.
      for (let c = 0; c < widths.length; c++) {
        e.data.columnWidths[c] = widths[c];
      }
      const total = widths.reduce((a, b) => a + b, 0);
      writeFrame(e, { w: total });
    });
  }

  updateTableRowHeights(
    slideId: string,
    elementId: string,
    heights: readonly number[],
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const e = this.requireTableElement(r, slideId, elementId);
      if (heights.length !== e.data.rows.length) {
        throw new Error(
          `updateTableRowHeights: length ${heights.length} != current row count ${e.data.rows.length}`,
        );
      }
      for (let row = 0; row < heights.length; row++) {
        e.data.rows[row].height = heights[row];
      }
      const total = heights.reduce((a, b) => a + b, 0);
      writeFrame(e, { h: total });
    });
  }

  updateTableCellStyle(
    slideId: string,
    elementId: string,
    row: number,
    col: number,
    patch: Partial<import('@wafflebase/slides').CellStyle>,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const e = this.requireTableElement(r, slideId, elementId);
      const cell = e.data.rows[row]?.cells[col] as
        | {
            style?: Record<string, unknown>;
            gridSpan?: number;
            rowSpan?: number;
          }
        | undefined;
      if (!cell) {
        throw new Error(
          `updateTableCellStyle: cell (${row}, ${col}) not found on table ${elementId}`,
        );
      }
      if (cell.gridSpan === 0 || cell.rowSpan === 0) {
        throw new Error(
          `updateTableCellStyle: cell (${row}, ${col}) is covered by a merge; resolve to the merge anchor first`,
        );
      }
      const next: Record<string, unknown> = { ...(cell.style ?? {}) };
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete next[k];
        else next[k] = clone(v);
      }
      (cell as { style: unknown }).style = next;
    });
  }

  /**
   * Lookup helper for the table-structural ops above: resolve a
   * TableElement by id under the Yorkie root, throwing the same error
   * shapes as MemSlidesStore so callers get consistent messages. All
   * four ops touch nearly identical preamble — centralising it here
   * keeps each method's body focused on its own structural edit.
   */
  private requireTableElement(
    root: { slides: { id: string; elements: ProxyArray }[] },
    slideId: string,
    elementId: string,
  ): {
    data: {
      columnWidths: number[];
      rows: { height: number; cells: { gridSpan?: number; rowSpan?: number }[] }[];
    };
    frame: { x: number; y: number; w: number; h: number; rotation: number };
  } {
    const s = root.slides.find((s) => s.id === slideId);
    if (!s) throw new Error(`Slide not found: ${slideId}`);
    const path = yorkieFindElementPath(
      s.elements as unknown as ProxyArray,
      elementId,
    );
    if (!path) throw new Error(`Element not found: ${elementId}`);
    const e = path[path.length - 1];
    if (e.type !== 'table') {
      throw new Error(`Element ${elementId} is not a table`);
    }
    return e as unknown as {
      data: {
        columnWidths: number[];
        rows: {
          height: number;
          cells: { gridSpan?: number; rowSpan?: number }[];
        }[];
      };
      frame: { x: number; y: number; w: number; h: number; rotation: number };
    };
  }

  withTableCellBody(
    slideId: string,
    elementId: string,
    row: number,
    col: number,
    fn: (blocks: Block[]) => Block[] | void,
  ): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const s = r.slides.find((s) => s.id === slideId);
      if (!s) throw new Error(`Slide not found: ${slideId}`);
      const path = yorkieFindElementPath(
        s.elements as unknown as ProxyArray,
        elementId,
      );
      if (!path) throw new Error(`Element not found: ${elementId}`);
      const e = path[path.length - 1];
      if (e.type !== 'table') {
        throw new Error(`Element ${elementId} is not a table`);
      }
      const eAny = e as { data: { rows: { cells: unknown[] }[] } };
      const cellsProxy = eAny.data.rows[row]?.cells;
      const cell = cellsProxy?.[col] as
        | {
            body?: { blocks?: unknown };
            gridSpan?: number;
            rowSpan?: number;
          }
        | undefined;
      if (!cell) {
        throw new Error(
          `Cell (${row}, ${col}) not found on table ${elementId}`,
        );
      }
      if (cell.gridSpan === 0 || cell.rowSpan === 0) {
        throw new Error(
          `Cell (${row}, ${col}) is covered by a merge; resolve to the merge anchor first`,
        );
      }
      // Snapshot the plain blocks, hand them to the callback, then write
      // back. Mirrors `withTextElement` — Yorkie proxies don't expose
      // live nested values for non-CRDT fields so in-place mutation
      // through the proxy alone would silently no-op, diverging from
      // MemSlidesStore where `fn` receives the live reference.
      // Banded like `withTextElement`'s body above.
      const priorBlocks = bandBlockNumerics(
        yorkieToPlain<Block[]>(cell.body?.blocks) ?? [],
      );
      const returned = fn(priorBlocks);
      const nextBlocks = returned !== undefined ? clone(returned) : clone(priorBlocks);
      const existingBody = cell.body as
        | { blocks?: unknown; autofit?: unknown; verticalAnchor?: unknown }
        | undefined;
      if (existingBody !== undefined) {
        existingBody.blocks = nextBlocks;
      } else {
        (cell as { body: unknown }).body = { blocks: nextBlocks };
      }
    });
  }

  // --- guides (presentation-wide) ---

  addGuide(axis: 'x' | 'y', position: number): string {
    this.requireBatch();
    assertFiniteGuidePosition('addGuide', position);
    const id = generateId();
    this.withUpdate((r) => {
      const rootAny = r as { guides?: Array<{ id: string; axis: 'x' | 'y'; position: number }> };
      if (rootAny.guides == null) rootAny.guides = [];
      rootAny.guides.push({ id, axis, position });
    });
    return id;
  }

  moveGuide(id: string, position: number): void {
    this.requireBatch();
    assertFiniteGuidePosition('moveGuide', position);
    this.withUpdate((r) => {
      const rootAny = r as { guides?: Array<{ id: string; position: number }> };
      const guide = rootAny.guides?.find((g) => g.id === id);
      if (!guide) throw new Error(`Guide not found: ${id}`);
      guide.position = position;
    });
  }

  removeGuide(id: string): void {
    this.requireBatch();
    this.withUpdate((r) => {
      const rootAny = r as { guides?: Array<{ id: string }> };
      const idx = rootAny.guides?.findIndex((g) => g.id === id) ?? -1;
      if (idx === -1) throw new Error(`Guide not found: ${id}`);
      rootAny.guides!.splice(idx, 1);
    });
  }

  // --- presence ---

  updatePresence(presence: Partial<SlidesPresence>): void {
    // Yorkie's Presence.set takes a Partial<P> and MERGES — it does not
    // replace. So callers should pass ONLY the fields they want to
    // update, not the full presence shape with placeholder values.
    // Filling identity fields (username/email/photo) with empty strings
    // here would silently clobber the values the SlidesDetail wrapper
    // seeded via `initialPresence`, making the user appear anonymous to
    // peers after the first selection / slide change.
    //
    // Fold into the batch's ambient presence when a batch is open: a
    // selection change can fire synchronously while a batch's `doc.update`
    // is still open (e.g. adding an element re-selects it), and opening a
    // nested `doc.update` here would be illegal. Presence `set` is not
    // added to history, so this never affects the batch's undo unit.
    if (this.activePresence) {
      this.activePresence.set(presence);
    } else {
      this.doc.update((_, p) => p.set(presence));
    }
  }

  getPeers(): Array<{ clientID: string; presence: SlidesPresence }> {
    return this.doc.getOthersPresences().map((p) => ({
      clientID: String(p.clientID),
      presence: p.presence as SlidesPresence,
    }));
  }

  /**
   * Subscribe to peer-presence changes (a peer joining, leaving, or
   * updating its presence). Distinct from `onChange`, which only fires
   * on document `remote-change` events — presence updates ride a
   * separate Yorkie channel (`'others'`) and would otherwise be missed,
   * leaving peer selection rings / live frames stale. Returns an
   * unsubscribe function.
   */
  onPresenceChange(cb: () => void): () => void {
    return this.doc.subscribe('others', () => cb());
  }

  // --- internal ---

  private requireBatch(): void {
    if (this.batchDepth === 0) {
      throw new Error('Mutations must be wrapped in batch()');
    }
  }

  /**
   * Read-only id → unwrapped Element map for the given Yorkie slide.
   * Used by the connector-frame helpers to resolve attached endpoints.
   * Each element is `yorkieToPlain`-unwrapped so the map carries plain
   * objects with live `frame` / endpoint fields — `resolveEndpoint` and
   * `computeConnectorFrame` only read, never mutate.
   */
  private slideElementsLookup(s: YorkieSlide): ReadonlyMap<string, ModelElement> {
    const map = new Map<string, ModelElement>();
    for (const e of s.elements) {
      const plain = unwrapElement(e) as unknown as ModelElement;
      map.set(plain.id, plain);
    }
    return map;
  }

  /**
   * For every connector on `s` whose `start` or `end` attaches to
   * `targetId`, convert that endpoint to a `free` endpoint pinned at the
   * endpoint's current world position and refresh the cached `frame`.
   * Caller MUST invoke this BEFORE removing the target so attached
   * `siteWorldPos` still resolves to a defined location. (Q4 c1 policy.)
   */
  private detachConnectorsTargeting(s: YorkieSlide, targetId: string): void {
    const lookup = this.slideElementsLookup(s);
    for (const el of s.elements) {
      if (el.type !== 'connector') continue;
      const c = el as unknown as {
        start: Endpoint;
        end: Endpoint;
        frame: Frame;
      };
      let mutated = false;
      for (const side of ['start', 'end'] as const) {
        const ep = c[side];
        if (ep.kind === 'attached' && ep.elementId === targetId) {
          const w = resolveEndpoint(ep, lookup);
          c[side] = { kind: 'free', x: w.x, y: w.y };
          mutated = true;
        }
      }
      if (mutated) {
        const plain = unwrapElement(el) as unknown as ConnectorElement;
        replaceFrame(c, computeConnectorFrame(plain, lookup));
      }
    }
  }

  /**
   * Refresh the cached `frame` of every connector on `s` whose `start`
   * or `end` attaches to `sourceId`. Called after a source element's
   * frame moves; keeps selection bbox / hit-testing in sync with the
   * already-live endpoint positions the renderer reads.
   */
  private recomputeDependentConnectorFrames(
    s: YorkieSlide,
    sourceId: string,
  ): void {
    const lookup = this.slideElementsLookup(s);
    for (const el of s.elements) {
      if (el.type !== 'connector') continue;
      const c = el as unknown as {
        start: Endpoint;
        end: Endpoint;
        frame: Frame;
      };
      const dependsOnUs =
        (c.start.kind === 'attached' && c.start.elementId === sourceId) ||
        (c.end.kind   === 'attached' && c.end.elementId   === sourceId);
      if (dependsOnUs) {
        const plain = unwrapElement(el) as unknown as ConnectorElement;
        replaceFrame(c, computeConnectorFrame(plain, lookup));
      }
    }
  }

  /**
   * Given a path (from yorkieFindElementPath), return the mutable Yorkie
   * proxy array that directly contains the leaf element.
   * - path.length === 1 → s.elements (slide root)
   * - path.length >= 2  → the immediate parent group's children proxy array
   */
  private resolveYorkieParentArray(s: YorkieSlide, path: ProxyArray[]): ProxyArray {
    if (path.length === 1) return s.elements as unknown as ProxyArray;
    const parent = path[path.length - 2];
    return (parent.data as { children: ProxyArray }).children;
  }

  /**
   * After removing element(s), walk the ancestor path upward and splice
   * any group whose `children` array has become empty. Equivalent to
   * MemSlidesStore.pruneEmptyAncestorGroups but operates on Yorkie proxies.
   *
   * `path` is the pre-removal path of the removed element (including the
   * removed element itself at the leaf). We walk from the immediate parent
   * upward toward the slide root.
   */
  private pruneEmptyYorkieAncestorGroups(s: YorkieSlide, path: ProxyArray[]): void {
    for (let depth = path.length - 2; depth >= 0; depth--) {
      const ancestor = path[depth];
      if (ancestor.type !== 'group') break;
      const children = (ancestor.data as { children: ProxyArray }).children;
      if (children.length > 0) break;
      // This group is now empty — remove it from ITS parent.
      const ancestorParentArray: ProxyArray =
        depth === 0
          ? (s.elements as unknown as ProxyArray)
          : (path[depth - 1].data as { children: ProxyArray }).children;
      const idx = ancestorParentArray.findIndex((e) => e.id === ancestor.id);
      if (idx !== -1) {
        (ancestorParentArray as unknown as { splice(i: number, d: number): void }).splice(idx, 1);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Module-level helpers for tree-aware Yorkie operations
// ---------------------------------------------------------------------------

/**
 * DFS walk of a Yorkie proxy element array to find an element by id.
 * Returns the path (chain from root → element, leaf last) or null.
 * Equivalent to `findElementPath` from model/group.ts but operates on
 * Yorkie proxy arrays whose items may also be proxies.
 */
function yorkieFindElementPath(
  elements: ProxyArray,
  elementId: string,
): ProxyArray[] | null {
  for (const el of elements) {
    if (el.id === elementId) return [el];
    if (el.type === 'group') {
      const children = (el.data as { children?: ProxyArray })?.children ?? [];
      const sub = yorkieFindElementPath(children, elementId);
      if (sub) return [el, ...sub];
    }
  }
  return null;
}

/**
 * Compose the ancestor transform from slide-root to the given parent element.
 * Returns the identity transform when `parentId` is '' (slide root).
 * Operates on Yorkie proxy arrays to walk the path without materializing a
 * full plain-object tree.
 */
function yorkieResolveAncestorTransform(
  slideElements: ProxyArray,
  parentId: string,
): GroupTransform {
  if (parentId === '') return { ...IDENTITY_GROUP_TRANSFORM };

  const path = yorkieFindElementPath(slideElements, parentId);
  if (!path) {
    throw new Error(`[slides] group(): parentId not found on slide: ${parentId}`);
  }

  // Collect only group ancestors (all entries in the path are groups for a
  // nested parent, up to and including the parent itself).
  const groupAncestors = path
    .filter(el => el.type === 'group')
    .map(el => ({
      frame: yorkieToPlain<Frame>((el as { frame: unknown }).frame)!,
    } as GroupElement));

  return composeAncestorTransform(groupAncestors);
}

/**
 * Return the 4 corners of a frame (accounting for rotation around its center).
 * Used to compute the tight AABB over all rotated candidate frames.
 * Mirrors the equivalent function in MemSlidesStore.
 */
function frameCorners(frame: Frame): [number, number][] {
  const { x, y, w, h, rotation } = frame;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const hw = w / 2;
  const hh = h / 2;
  return [
    [-hw, -hh],
    [+hw, -hh],
    [+hw, +hh],
    [-hw, +hh],
  ].map(([lx, ly]) => [
    cx + lx * cos - ly * sin,
    cy + lx * sin + ly * cos,
  ] as [number, number]);
}
