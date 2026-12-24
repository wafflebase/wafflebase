---
title: slides-animation
target-version: 0.5.0
---

# Slides Motion — Transitions & Object Animations

## Summary

Slides currently renders statically: presentation mode does hard cuts
between slides and elements never move. This adds **motion** parity with
Google Slides / PowerPoint in two layers:

- **Slide transitions** — an effect played when advancing from one slide
  to the next (fade, dissolve, slide/push, wipe, flip, cube).
- **Object animations** — per-element entrance / exit / emphasis effects
  (fade, fly, zoom, spin, …) sequenced within a slide with PowerPoint-style
  start conditions (on click / with previous / after previous).

The data model follows Google Slides' **flat sequence** shape (simple to
edit and CRDT-friendly) while the schema carries OOXML preset/path
**preservation fields** so PPTX import is lossless even for effects we
don't yet play. A single pure animation engine drives playback in both
presentation mode and an editor **Play** preview; the existing Canvas
renderer stays stateless and receives per-element transforms as an
optional argument.

Prior design notes (`slides.md`, `slides-presentation-mode.md`) listed
animations/transitions as explicit non-goals ("cuts only"). This document
supersedes those non-goals.

### Goals

- Author slide transitions (per-slide + "apply to all") and object
  animations (add / reorder / remove / configure) from a right-side
  **Motion** panel.
- Play animations in presentation mode (keyboard / click advance, with
  PowerPoint-style on-click / with-previous / after-previous timing) and
  in an editor **Play** preview, driven by one shared engine.
- Support entrance / exit / emphasis effects and by-paragraph text reveal.
- Import PPTX `<p:transition>` and `<p:timing>` best-effort, mapping known
  effect presets and **preserving** unmapped presets / motion paths for
  lossless round-trip (preview-only when unplayable).
- Keep the static render path byte-identical when no animation state is
  supplied (zero regression for existing decks).

Success = a deck with transitions + multi-step object animations authored
in-app plays correctly in presentation mode; a PPTX with animations
imports without dropping effect data; existing decks render unchanged.

### Non-Goals

- **Motion path authoring.** Motion paths are *preserved* on import but
  not user-authored in v1 (matches Google Slides).
- **Authoring triggers, media and Morph.** They come with a PPTX, play, and are
  exported again ([Imported slideshows](#imported-slideshows)); the Motion
  panel does not make them.
- **PPTX export.** *(No longer a non-goal — shipped.)* A full DrawingML
  PPTX serializer now lives in `packages/slides/src/export/pptx/`, including
  `packages/slides/src/export/pptx/animation.ts` (`transitionToXml` /
  `animationsToTimingXml`) which round-trips these transitions and object
  animations back to `<p:transition>` / `<p:timing>`.
- **Presence-synced playback.** Playback is local to each viewer, like the
  existing presenter.

## Proposal Details

### Architecture overview

```
  Motion panel (frontend) ──Store ops──▶ CRDT (Slide.transition, Slide.animations)
                                              │
                                              ▼
                              src/anim/  (pure, no DOM / no time)
                              ├─ timeline.ts  compile flat list → Step[]
                              ├─ effects.ts   effect → (progress)→Partial<AnimState>
                              ├─ easing.ts    linear/easeIn/easeOut/easeInOut
                              ├─ sample.ts    Step + elapsed → Map<id, AnimState>
                              ├─ transition.ts transition type → cross-paint
                              └─ player.ts    RAF state machine (advance/tick)
                                              │ onFrame(states)
                          ┌───────────────────┴───────────────────┐
                          ▼                                       ▼
              presenter.ts (present mode)            Motion panel ▶ Play (editor)
                          │                                       │
                          └──────── forceRender(slide, doc, ghosts?, animStates?) ┘
                                              │
                            view/canvas/slide-renderer + element-renderer
                                  (stateless; animStates injected at paint)
```

The renderer stays pure. The `src/anim/` engine is pure and
deterministic (no DOM, time injected). Only `presenter.ts` and the panel's
Play control own a RAF loop, and both use the same `AnimationPlayer`.

### Data model & CRDT schema

`src/model/element.ts` — animation value types (no field added to
`Element` itself; the sequence lives on the slide, see below):

```ts
export type AnimCategory = 'entrance' | 'exit' | 'emphasis';
export type AnimStart = 'onClick' | 'withPrev' | 'afterPrev';
export type AnimEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
export type AnimDirection = 'up' | 'down' | 'left' | 'right';

export type AnimEffect =
  | 'appear' | 'fadeIn' | 'flyIn' | 'zoomIn' | 'spin'   // entrance
  | 'disappear' | 'fadeOut' | 'flyOut' | 'zoomOut'      // exit
  | 'pulse' | 'grow';                                   // emphasis

export type ObjectAnimation = {
  id: string;
  category: AnimCategory;
  effect: AnimEffect;
  start: AnimStart;
  direction?: AnimDirection;          // fly effects
  durationMs: number;
  delayMs?: number;
  easing?: AnimEasing;                // absent ⇒ easeInOut
  byParagraph?: boolean;              // text elements only
  paragraphs?: number[];              // only these paragraphs, by index
  // The PowerPoint preset. When known it says how the animation plays, and
  // `effect` is the nearest thing for clients that do not know it.
  pptxPreset?: { class: string; id: number; subtype?: number; filter?: string };
  motionPath?: string;               // normalized <p:animMotion> path
};
```

`src/model/presentation.ts` — slide-level transition + animation sequence:

```ts
export type SlideTransition = {
  type: 'none'|'fade'|'dissolve'|'slide'|'flip'|'cube'|'wipe'|'push';
  direction?: AnimDirection;
  durationMs: number;
  advanceAfterMs?: number;             // go on by itself ↔ advTm
  advanceOnClick?: false;              // absent ⇒ a click goes on ↔ advClick
};

export type SlideAnimation = ObjectAnimation & { elementId: string };

export type Slide = {
  id: string; layoutId: string; background: Background;
  elements: Element[]; notes: Block[];
  transition?: SlideTransition;        // absent ⇒ cut (current behavior)
  animations?: SlideAnimation[];       // playback order = array order
};
```

**Why the sequence lives on the slide, not on each element.** Playback
order is a single per-slide dimension; storing animations as one ordered
slide-level list makes the array index *be* the order, so there is no
separate `order` integer to conflict on under concurrent edits. With/after
relationships are encoded relative to the previous list item, which
flattens PowerPoint's time-node tree losslessly.

**CRDT mapping (Yorkie).**

- `Slide.animations` → a slide-level `Yorkie.Array`. Concurrent appends
  merge; reorder/remove follow the array. A `SlideAnimation` whose
  `elementId` no longer resolves (element deleted) is skipped at
  queue-build time — the presenter already reconciles by ID.
- Each animation's scalar fields (`effect`, `start`, `durationMs`, …) are
  LWW. Animation editing is low-contention; this matches the slides
  "LWW-on-blur" posture (`slides-collaboration.md`).
- `Slide.transition` → an LWW object on the slide, mirroring the existing
  `background` pattern.

Both new slide fields are optional, so existing serialized decks keep
their exact JSON shape and render identically.

### Animation engine (`src/anim/`)

Pure, deterministic, separately unit-tested. No DOM, time injected.

**Timeline compilation — `timeline.ts`.** Compile `Slide.animations` into
playback steps:

```ts
type ScheduledAnim = { anim: SlideAnimation; startAtMs: number; endAtMs: number };
type Step = { items: ScheduledAnim[] };   // one onClick advance plays one Step
function compileTimeline(slide: Slide): Step[];
```

Walking the array: an `onClick` item begins a **new Step**; `withPrev`
shares the previous item's `startAtMs`; `afterPrev` starts at the previous
item's `endAtMs`. A `byParagraph` text animation is expanded at compile
time into one scheduled effect per paragraph, chained `afterPrev`.

**Effects registry — `effects.ts`.** Each effect is a pure
`(progress: number) => Partial<AnimState>`:

```ts
type AnimState = {
  opacity: number; scale: number; dx: number; dy: number;
  rotation: number; hidden: boolean;
};
```

Examples: `fadeIn: p => ({ opacity: p })`,
`flyIn(dir): p => ({ dx/dy: (1 - p) * offset, opacity: p })`,
`zoomIn: p => ({ scale: 0.3 + 0.7 * p, opacity: p })`,
`spin: p => ({ rotation: p * 2π })`. Entrance effects report `hidden:true`
before their step starts; exit effects report `hidden:true` after they
finish.

**Easing — `easing.ts`.** `linear | easeIn | easeOut | easeInOut`. OOXML
`accel`/`decel` are quantized onto these on import (PowerPoint's
trapezoidal velocity profile is approximated, not reproduced exactly).

**Sampling — `sample.ts`.** `sampleStep(step, elapsedMs, slideSize) →
Map<elementId, AnimState>`. Progress is eased, then passed to each effect.
Multiple animations on one element **compose**: opacity multiplies, dx/dy
and rotation add, scale multiplies.

**Transitions — `transition.ts`.** `(type, progress) →` a cross-paint
instruction: fade/dissolve = globalAlpha cross-fade; push/slide = offset
translate of prev+next; wipe = clip rect; flip/cube = approximation
(scaleX or fade fallback). Played *before* the slide's step queue, per
OOXML semantics ("transition always precedes slide animation").

**Player — `player.ts`.** RAF state machine shared by presenter and editor
Play:

```ts
class AnimationPlayer {
  constructor(steps: Step[], onFrame: (s: Map<string, AnimState>) => void,
              onStepBoundary?: () => void);
  advance(): void;       // next input: play next Step; if mid-step, skip-to-end
  tick(nowMs: number): void;   // RAF: sample current step → onFrame
  get isLastStep(): boolean;
  reset(): void;
}
```

`advance()` UX: while a step is animating, the next input **completes the
current step immediately** (skip-to-end) and stops; the input after that
plays the next step — matching PowerPoint / Google Slides. `withPrev` /
`afterPrev` items chain automatically inside a step (no extra input). Time
is injected via `tick(nowMs)`, so tests use a fake clock.

### Render integration (approach A)

The renderer stays stateless; animation transforms are injected via an
optional argument so the static path is untouched when absent.

- `slide-renderer.ts`: `drawSlide(ctx, slide, doc, options, onAssetLoad,
  ghosts?, animStates?)` and `forceRender(slide, doc, ghosts?,
  animStates?)`. `animStates?: Map<elementId, AnimState>` — absent ⇒
  byte-identical to today.
- `element-renderer.ts`: `drawElement(...)` takes an optional
  `anim?: AnimState`.

**Composition order (must not break rotation / groups).** `drawElement`
already applies `translate(center) → rotate → flip` in element-local
space. The animation transform wraps that in **slide-space**, reusing the
existing `GHOST_ALPHA` save/restore pattern
(`slides-multi-select-resize.md`):

```
ctx.save();
ctx.globalAlpha *= anim.opacity;                 // opacity via globalAlpha
ctx.translate(anim.dx, anim.dy);                 // position in slide space
ctx.translate(cx, cy);
ctx.scale(anim.scale, anim.scale);               // scale/rotate about element center
ctx.rotate(anim.rotation);
ctx.translate(-cx, -cy);
  /* existing drawElement body (its own local rotate/flip unchanged) */
ctx.restore();
```

`hidden:true` skips the paint. A group with an animation applies the
transform once at group level; children ride the existing group-coordinate
transform unchanged (recursive renderer needs no change).

**Dirty flag.** `SlideRenderer` pins dirty `true` while animation is
active so the player's RAF repaints every frame via `forceRender`; on stop
it returns to the "skip repaint when unchanged" optimization.

### Editing UI — Motion panel

Reuses the existing right slot. `slides-detail.tsx` `RightPanel` union
gains `"motion"` alongside `"theme"` / `"format"`; a new
**`MotionPanel`** (`packages/frontend/src/app/slides/motion-panel/`)
holds transitions + animations together (like Google Slides):

1. **Slide transition** (always shown): type dropdown, direction (when
   applicable), speed (slow/med/fast → durationMs presets), **Apply to all
   slides**.
2. **Object animation** (element selected): **+ Add animation** appends to
   `Slide.animations`; an ordered list of the slide's animations
   (drag-reorder = array reorder) with effect name / target / start icon;
   a per-row inspector (effect, category, start, duration, delay, easing,
   by-paragraph for text); a **▶ Play** button previewing the slide
   sequence on the editor canvas via the shared `AnimationPlayer`.

All edits go through the `Store` / `DocStore` interface — new ops
`setSlideTransition`, `addAnimation`, `updateAnimation`, `removeAnimation`,
`reorderAnimation` — never ad-hoc persistence (per CLAUDE.md).

The editor draws a small **order badge** on animated elements (shown when
selected), as Google Slides / PowerPoint do.

Presentation mode integrates `AnimationPlayer` into `presenter.ts`:
existing advance keys (→ / Space / click) now mean "next step"; when no
steps remain they advance to the next slide. Entering a slide plays its
`transition` then starts the step queue.

### PPTX import

The preset gives the plain fields of `ObjectAnimation`, which the Motion panel
edits and older clients play. What the preset does not say comes from the
behaviors themselves: see [Imported slideshows](#imported-slideshows).

- **Transitions — `src/import/pptx/slide.ts`.** Parse `<p:transition>`
  (sibling of `<p:cSld>`): `spd` → `durationMs` preset; child type element
  (`<p:fade>`, `<p:push dir>`, `<p:wipe>`, `<p:cut>`, `<p:dissolve>`, …) →
  `SlideTransition.type` + `direction`. A `transition-map.ts` maps basic
  types directly; p14 extensions (morph/cube/gallery/ripple) approximate
  (cube kept; others → fade fallback or none); unsupported → report.
- **Object animations — `src/import/pptx/timing.ts` (new).** Flatten the
  `<p:timing>` time-node tree at any depth. PowerPoint nests three `par`s (click,
  sequence within it, effect); our own exports before 2026-12 nested two and are
  recognized by their `evt="onNext"`. `src/anim/presets.ts` is the one table of
  presets, read by import, export and the player: class, id and subtype give the
  effect and its side, or a clip (wipe, split) or a motion. `cTn.nodeType` +
  `cond` → `start`, `cTn.dur` → `durationMs`, `accel` / `decel` → a quantized
  `easing`. `tgtEl > spTgt spid` → `elementId`; `txEl > pRg` → `paragraphs`, and
  a run of one paragraph after another becomes one `byParagraph` animation. What
  plays as something near is counted in `animationsApproximated`, an unknown
  preset in `animationPresetsUnmapped`; both keep `pptxPreset`.
- **Transitions inside `<mc:AlternateContent>`** are read from the first branch we
  can play, with `p14:dur` as the exact duration.
- **Report — `src/import/pptx/report.ts`.** New keys:
  `transition-approximated`, `animation-preset-unmapped`,
  `animation-trigger-dropped`, `animation-media-dropped`.
- **Export.** A PPTX exporter shipped after this design:
  `packages/slides/src/export/pptx/animation.ts` serializes `transition` and
  `animations` back to `<p:transition>` / `<p:timing>`, and the preservation
  fields (`pptxPreset` / `motionPath`) keep unmapped presets lossless across
  the round-trip.

### Testing strategy

- **Engine units (`src/anim/*.test.ts`)** — time/DOM-free:
  `compileTimeline` (onClick split, withPrev shared start, afterPrev
  accumulation, by-paragraph expansion, deleted-id skip); `easing`
  (boundaries, monotonicity); `sample`/`effects` (per-effect snapshots,
  composition, entrance pre-hidden / exit post-hidden); `player` (fake
  clock advance / skip-to-end, step boundaries, isLastStep).
- **Import units (`src/import/pptx/*.test.ts`)** — small synthetic
  transition/timing XML fixtures → mapping; unmapped presetID →
  `pptxPreset` preserved + report; what cannot play → report.
- **Render regression** — `drawSlide` with no `animStates` is pixel-equal
  to current output (proves the optional arg leaves the static path
  untouched); injected AnimState snapshots verify composition order
  (rotated shape + dx + scale).
- **Browser/interaction (`pnpm verify:browser:docker`)** — presentation
  step advance + skip-to-end + transition playback; Motion panel
  add/reorder/remove, Play preview, Apply-to-all.
- **Collaboration** — two clients editing one slide's animation array
  converge (reorder/append), reusing slides collaboration test patterns.
- **Gate** — every commit `pnpm verify:fast` green; manual `pnpm dev`
  smoke before merge (UI change).

### Implementation phasing

One design, delivered in stages (each its own commit / verify-green):

- **P0** — data model + CRDT + Store ops + Motion panel authoring (no
  playback; editor shows static state + order badges).
- **P1** — `src/anim/` engine + render integration; presentation-mode
  playback for transitions + entrance effects (onClick); editor Play.
- **P2** — with/after-previous, by-paragraph, exit + emphasis effects.
- **P3** — PPTX import of `<p:transition>` / `<p:timing>`, preset mapping,
  preservation of unmapped presets + motion paths.

## Implementation status (v0.5.0)

All four phases shipped on the `slides-animation-design` branch. Object
animations and slide transitions play in both presentation mode and the
editor **Play** preview; the Motion panel authors transitions + object
animations (category/effect/start/direction/delay/easing/by-paragraph);
PPTX `<p:transition>` and `<p:timing>` import best-effort. A PPTX exporter
has since shipped (`packages/slides/src/export/pptx/animation.ts`) that
serializes transitions + object animations back to `<p:transition>` /
`<p:timing>`, so motion round-trips rather than being PDF-export-only.

Known limitations / deviations (tracked for follow-up):

- **Unknown presets** play as `effect` says, usually `appear`, and round-trip.
- **Transition direction** plays for push, slide and wipe on all four sides, and
  the Motion panel exposes it. Corner directions are stored as left or right.
- **Motion paths** play (`src/anim/motion-path.ts`, bounded) but are not
  authored.
- **Automatic start.** A slide whose first animation is "with" or "after
  previous" starts by itself on entry, as in PowerPoint. `advanceAfterMs` counts
  from the entry and waits for the animations.
- **Transition directions of our exports before 2026-12** were written reversed.
  Nothing marks such a file, so importing one again turns them around.
- Grow (130%), pulse (120%) and zoom (from 30%) use this engine's own amounts.

## Imported slideshows

New precision is stored **beside** the closed lists older clients switch over,
as one checked string each, and counts only while the simple value beside it is
the one it was written for. So an edit in the Motion panel, or by an older
client, wins, and an older client plays the nearest simple effect.

| Field | Holds | Read through |
|---|---|---|
| `ObjectAnimation.timing` | The behaviors of the effect, as JSON | `readTiming` (`anim/behaviors.ts`) |
| `SlideTransition.effect` | `name;attr=value`, e.g. `wheel;spokes=8` | `transitionEffect` (`anim/transition-effects.ts`) |
| `Slide.triggers` | `{ elementId, animations }[]` ↔ `interactiveSeq` | `slideTriggers` |
| `ImageElement.data.media` | Video or sound the picture is the poster of | `readMedia` (`model/media.ts`) |
| `ElementBase.morphKey` | What Morph matches: a `!!` name, or the shape id and name | `morphPairs` |
| `Meta.customShows` | Named lists of slides | `normalizeCustomShows` |
| `hoverLink`, `hoverHref` | `hlinkHover` on an element, `hlinkMouseOver` on text | `readLink` |
| `SlideTransition.sound`, `.soundLoop` | `<p:sndAc>` | `readSound` (`model/media.ts`) |
| `ObjectAnimation.sound`, `.soundVolume` | The sound in the effect's `<p:subTnLst>` | `readSound` |
| `linkSound`, `hoverSound` on elements, `hrefSound`, `hoverSound` on text | `<a:snd>`, `endSnd` | `readSound` |

- **Behaviors.** `anim`, `animEffect`, `animMotion`, `animRot`, `animScale`,
  `animClr`, `set` and `cmd` play as written: key times, `tmFilter`, `accel` /
  `decel`, repeat, auto-reverse, rewind, "until next click", after-effects and
  builds by paragraph, word and letter. Formulas (`#ppt_w*sin(2.5*pi*$)`) go
  through a parser of our own with bounds on length, depth and count
  (`anim/formula.ts`); nothing is evaluated as code.
- **Triggers.** Each is a sequence apart from the main one. A click on its
  object plays it and does not go on to the next slide. Clicking again plays it
  again.
- **Pointer.** The topmost of a link, a trigger and a medium under the pointer
  gets the click. Areas are recorded while the slide is drawn
  (`slidePointerAreas`), so they follow turned and animated shapes. A hover link
  is followed once when the pointer comes over it, not when a slide appears
  under a resting pointer, and never to a web page: that takes a click.
- **Transitions.** Every `p`, `p14` and `p15` effect has a painter
  (`view/present/transition-paint.ts`) that works from pictures of the two
  slides: the old one as it was left, the new one before its first step.
  PowerPoint publishes no numbers for the look of the `p14` and `p15` ones.
  Ours follow what they are called; glitter, honeycomb, ripple, shred, vortex
  and all `prstTrans` are still counted in `transitionsApproximated`.
- **Morph.** Pairs are matched by `!!` name, then by id and name. Both slides are
  drawn in every frame with their pairs part-way, and blended. Text is stretched,
  not laid out anew. By word and by character, equal words of a pair, taken in
  order and each once, go from one place to the other and the rest fades. Up to
  800 pieces a transition do so; text past that, in groups and tables, and bent
  or vertical text moves with its object.
- **Reduced motion.** Transitions are cuts and effects go to their end, as
  before. Media play, since they were asked for.

### Video and sound

A medium is a picture element, its poster, with `media`. Every surface but the
slideshow draws the poster, and so do older clients. The presenter makes a
hidden `<video>` or `<audio>` when one is first asked to play, and the renderer
draws its frame where the poster would be (`livePicture`), so crops, turns,
groups and effects apply.

The file goes through `POST /files` with its limits, and is stored as
`/media/<file id>`. `readMedia` accepts nothing else, so no document can make a
viewer load an outside address. It is read through its deck,
`GET /documents/:id/media/:fileId` (member or share link; `/api/v1/...` for the
CLI): audio and video types only, pinned by the extension, with byte ranges, and
never a blob that is a document of its own. As with images, there is no record
of which deck shows which file, so whoever may read one deck and knows an id of
another can read that file. The id is an unguessable UUID.

A medium plays once, `repeat` times, for `repeatMs` in all, or until stopped.

Sounds of transitions, links and effects are stored the same way, as one string:
the `src`, then `#` and the name it had, or `stop`. They play one at a time, over
slide changes, until they end, another starts, a `stop` or the end of the show;
a `stop` also ends the audio elements that play. A transition's sound comes with
a cut and with reduced motion too, but not on the way back. A click or a hover
may have a sound and lead nowhere.

Not played, and counted in `animationMediaDropped`: media and sounds linked from
outside the file, formats browsers have no player for, and embedded objects.
`linksDropped` counts programs, macros, local files and unknown custom shows.

### Frame cost

Measured in headless Chromium at 1280 × 720 on `interact.pptx` (45 slides, few
shapes each): animations and triggers 0.4–0.6 ms a frame, Morph 2–3 ms, by word
or character 3–7 ms (worst 13 ms),
transitions 1–11 ms, vortex, ripple and window 13–16 ms at their worst.

## Risks and Mitigation

- **Render regression for existing decks.** Optional `animStates` arg
  leaves the static path untouched; a pixel-equality snapshot test guards
  it.
- **Transform composition breaking rotated / grouped elements.** Animation
  transform is applied in slide-space *outside* the element-local
  rotate/flip, reusing the proven ghost save/restore pattern; snapshot
  tests cover rotated + translated + scaled composition.
- **PPTX fidelity gaps.** Some effects play as something near.
  Mitigation: preserve `pptxPreset` / `motionPath` for
  lossless round-trip and surface every gap in the import report rather
  than silently dropping.
- **CRDT ordering conflicts.** Order is the array index (no separate
  integer); reorder/append merge through `Yorkie.Array`; stale
  `elementId`s are skipped at queue build.
- **RAF performance on large slides.** Dirty flag pins repaint only while
  animating; the engine samples a `Map` once per frame and reuses the
  existing single-paint path.
- **Scope creep (triggers, motion-path authoring).**
  Explicit non-goals; import preserves trigger/path *data* without building
  authoring or playback for them.
