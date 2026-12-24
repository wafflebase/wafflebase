import {
  BUILT_IN_LAYOUTS,
  MemSlidesStore,
  SLIDE_HEIGHT,
  deckSlideHeight,
  generateId,
  layoutImageArea,
} from '@wafflebase/slides';
import type {
  Element,
  Layout,
  PlaceholderType,
  Slide,
  SlidesDocument,
} from '@wafflebase/slides';
import {
  NewElementSpec,
  TextFormat,
  buildElementInit,
  formatTextToBlocks,
  textToNotes,
} from './slide-elements';

/**
 * One whole slide from one spec, for `POST …/slides/build` (the MCP
 * `slides_build` tool): pick a layout, fill its placeholders by role, add
 * extra elements, set notes and a background — the work that took an agent
 * an add-slide call, a list-elements call to learn placeholder ids, and a
 * set-text or add-element call per box.
 *
 * Pure: it builds the slide on a detached copy of the deck through the real
 * `MemSlidesStore.addSlide` (so placeholders are seeded from the master's
 * typography exactly as the editor seeds them) and returns it; the caller
 * lands it on the live root as one granular change.
 */

/** The text a spec can put into a layout's placeholder slots, by role. */
export type PlaceholderTexts = Partial<
  Record<Exclude<PlaceholderType, 'body'>, string>
> & {
  /** One string per `body` slot, in slot order (two-column layouts take two). */
  body?: string[];
};

export type BuildSlideSpec = {
  /** Layout id or name; omitted → kept (replace) or chosen from the texts. */
  layout?: string;
  texts: PlaceholderTexts;
  format: TextFormat;
  elements: NewElementSpec[];
  /** Image for the layout's picture area (`image-text`). */
  image?: { src: string; alt?: string };
  notes?: string;
  /** `#RRGGBB` slide background. */
  background?: string;
};

export type BuiltElement = { id: string; kind: Element['type']; role?: string };

export type BuildSlideResult =
  | { ok: true; slide: Slide; elements: BuiltElement[] }
  | { ok: false; message: string };

/**
 * Resolve a layout by id, then by name (case-insensitive) — against the
 * deck's own layouts first and the built-in set second, the order
 * `MemSlidesStore.addSlide` resolves ids in.
 */
export function resolveLayout(
  deck: SlidesDocument,
  ref: string,
): Layout | undefined {
  const pools = [deck.layouts ?? [], BUILT_IN_LAYOUTS];
  for (const pool of pools) {
    const byId = pool.find((l) => l.id === ref);
    if (byId) return byId;
  }
  const name = ref.trim().toLowerCase();
  for (const pool of pools) {
    const byName = pool.find((l) => l.name?.toLowerCase() === name);
    if (byName) return byName;
  }
  return undefined;
}

/** The layout a new slide gets when the spec names none. */
function defaultLayoutId(texts: PlaceholderTexts): string {
  if (texts['big-number'] !== undefined) return 'big-number';
  const body = (texts.body?.length ?? 0) > 0;
  if (texts.title !== undefined && body) {
    return (texts.body?.length ?? 0) > 1 ? 'title-two-columns' : 'title-body';
  }
  if (texts.title !== undefined && texts.subtitle !== undefined) {
    return 'title-slide';
  }
  if (texts.title !== undefined) return 'title-only';
  if (body) return 'one-column-text';
  return 'blank';
}

/**
 * Build the slide. `existing` is the slide being replaced (its id, and its
 * layout, notes, background and transition when the spec leaves them out);
 * omitted, a new slide is built for the 0-based `index` (the end by default),
 * where it takes the master of the slide before it.
 */
export function buildSlide(
  deck: SlidesDocument,
  spec: BuildSlideSpec,
  existing?: Slide,
  index?: number,
): BuildSlideResult {
  const layoutRef =
    spec.layout ?? existing?.layoutId ?? defaultLayoutId(spec.texts);
  const layout = resolveLayout(deck, layoutRef);
  if (!layout) {
    const known = [...(deck.layouts ?? []), ...BUILT_IN_LAYOUTS]
      .map((l) => l.id)
      .filter((id, i, all) => all.indexOf(id) === i);
    return {
      ok: false,
      message: `Unknown layout "${layoutRef}". Known layouts: ${known.join(', ')}`,
    };
  }

  const store = new MemSlidesStore(deck);
  let seededId!: string;
  // Seeded right after the slide it replaces, to be on that one's master.
  const at = existing
    ? deck.slides.findIndex((s) => s.id === existing.id) + 1
    : index;
  store.batch(() => {
    seededId = store.addSlide(layout.id, at);
  });
  const slide = store.read().slides.find((s) => s.id === seededId)!;
  const roles = new Map<string, string>();

  // Fill placeholders by role, slots of a role taken in layout order.
  const slots = (type: PlaceholderType) =>
    slide.elements.filter(
      (e) => e.type === 'text' && e.placeholderRef?.type === type,
    );
  const wanted: Array<[PlaceholderType, string[]]> = [];
  for (const [role, value] of Object.entries(spec.texts)) {
    if (value === undefined) continue;
    wanted.push([
      role as PlaceholderType,
      Array.isArray(value) ? value : [value],
    ]);
  }
  for (const [role, values] of wanted) {
    const targets = slots(role);
    if (values.length > targets.length) {
      const have = layout.placeholders.map((p) => p.placeholder.type);
      return {
        ok: false,
        message:
          `Layout "${layout.id}" has ${targets.length} "${role}" ` +
          `placeholder(s) but ${values.length} were given; its placeholders ` +
          `are: ${have.length ? have.join(', ') : 'none'}. Pick another ` +
          `layout or place the text as an element.`,
      };
    }
    values.forEach((text, i) => {
      const el = targets[i];
      if (el.type !== 'text') return;
      el.data.blocks = formatTextToBlocks(text, el.data.blocks, spec.format);
      roles.set(el.id, role);
    });
  }

  if (spec.image) {
    const area = layoutImageArea(layout.id);
    if (!area) {
      return {
        ok: false,
        message:
          `Layout "${layout.id}" has no picture area; add the image to ` +
          `elements with a frame, or use the image-text layout.`,
      };
    }
    const scale = deckSlideHeight(deck.meta ?? {}) / SLIDE_HEIGHT;
    slide.elements.unshift({
      id: generateId(),
      type: 'image',
      frame: { ...area, y: area.y * scale, h: area.h * scale, rotation: 0 },
      data: {
        src: spec.image.src,
        ...(spec.image.alt ? { alt: spec.image.alt } : {}),
      },
    } as Element);
  }

  for (const extra of spec.elements) {
    slide.elements.push({
      ...buildElementInit(extra),
      id: generateId(),
    } as Element);
  }

  if (existing) {
    slide.id = existing.id;
    slide.background = existing.background ?? {};
    slide.notes = existing.notes ?? [];
    if (existing.transition) slide.transition = existing.transition;
    if (existing.hidden) slide.hidden = true;
    if (existing.hideMasterShapes) slide.hideMasterShapes = true;
    // Animations follow their element; drop those whose target is gone.
    const ids = new Set(slide.elements.map((e) => e.id));
    const kept = existing.animations?.filter((a) => ids.has(a.elementId));
    if (kept?.length) slide.animations = kept;
  }
  if (spec.background) {
    slide.background = { fill: { kind: 'srgb', value: spec.background } };
  }
  if (spec.notes !== undefined) slide.notes = textToNotes(spec.notes, []);

  return {
    ok: true,
    slide,
    elements: slide.elements.map((e) => ({
      id: e.id,
      kind: e.type,
      ...(roles.has(e.id) && { role: roles.get(e.id) }),
    })),
  };
}
