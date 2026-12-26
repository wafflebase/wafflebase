---
title: document-zoom
target-version: 0.6.24
---

# Document Zoom

## Summary

Every Wafflebase document zooms the same way on desktop and phone. One
shared kit (`packages/frontend/src/app/shared/zoom/`) owns the ladder, the
controller, the dropdown, the keyboard shortcuts, ctrl/⌘+wheel and trackpad
pinch, touch pinch, persistence and the transient readout. Each editor and
viewer plugs its own scale model into that kit.

Before this, zoom was a per-editor accident: the board had a complete model,
slides had a desktop dropdown only, the sheets engine had a zoom that only a
phone pinch could reach, docs only shrank to fit, notes had a fixed 14px
font, the PDF viewer had none and the image viewer clipped. The same
keystroke or gesture did a different thing in each, and in the Tauri desktop
app `Cmd+=` did nothing outside the board. A usability critique scored the
system 19/40 (findings F1–F20, P-1–P-8, recorded in the task file).

### Goals

- **One rule per input, everywhere.** On every editor / viewer route:
  `Mod+=` / `Mod++` zoom in, `Mod+-` zoom out, `Mod+0` returns to the
  opening view; ctrl/⌘+wheel and trackpad pinch zoom the document about the
  cursor; a two-finger touch pinch zooms the document about the pinch
  midpoint. None of them ever scales the app chrome.
- **One ladder.** Steps land on the same rungs in every type; each type only
  clamps the ladder to its own range.
- **Status is always visible.** The trigger shows the level, Fit shows the
  effective percentage, gesture / shortcut zooms flash a transient readout
  that is also announced to assistive tech.
- **Browser / OS zoom is never cancelled** (WCAG 1.4.4): a desktop document
  opens at an absolute size, so page zoom enlarges content. The iOS app is the
  exception, with a text size of its own
  ([mobile-experience.md](mobile-experience.md) §1).
- **Remembered per viewer.** Zoom is restored per user, per document, per
  device class. It is never written to the Yorkie document.

### Non-Goals

- Moving slides from scroll-based zoom to the board's camera model.
- Typed percentage entry.
- Syncing zoom across devices or collaborators.

## Proposal Details

### Ladder and ranges (`zoom-ladder.ts`)

```ts
export const ZOOM_LADDER = [0.1, 0.25, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4, 8] as const;
export interface ZoomRange { min: number; max: number }
export const ZOOM_RANGES = {
  board:  { min: 0.1,  max: 8 },
  slides: { min: 0.25, max: 4 },
  sheet:  { min: 0.5,  max: 2 },
  doc:    { min: 0.5,  max: 3 },
  notes:  { min: 0.75, max: 2 },
  pdf:    { min: 0.5,  max: 4 },
  image:  { min: 0.1,  max: 8 },
} as const satisfies Record<string, ZoomRange>;
export function presetsFor(range: ZoomRange): number[];      // ladder ∩ [min,max]
export function clampZoom(value: number, range: ZoomRange): number; // FIT_ZOOM passes through
export function stepZoom(current: number, dir: 1 | -1, range: ZoomRange): number;
```

Slides narrows its range by device (`slidesZoomRange`): a phone's floor
drops to 10%, since its Fit is about 20%, and a touch host caps the ceiling
at iOS's 16.7-megapixel canvas budget (about 82% on a 3× phone, 123% on a
2× tablet), because the slide canvas is backed at device pixels.

`stepZoom` moves to the next rung strictly past `current` (epsilon 1e-6), so
a wheel-zoomed 137% steps to 150% / 125%. It clamps at the range ends. The
caller passes the *effective* scale when the controller is at Fit.

### Controller (`zoom-controller.ts`)

```ts
export const FIT_ZOOM = 0;
export type ZoomSource = "menu" | "shortcut" | "wheel" | "pinch" | "tap" | "restore" | "program";
export interface ZoomController {
  readonly range: ZoomRange;
  readonly presets: readonly number[];
  readonly supportsFit: boolean;
  readonly resetTo: number;              // the opening view reset() returns to
  get(): number;                         // FIT_ZOOM or an absolute factor
  set(value: number, source?: ZoomSource): void; // clamps; no-op when equal
  getSource(): ZoomSource;               // source of the last change
  getFitScale(): number | null;          // effective scale while at Fit (host reports it)
  setFitScale(scale: number | null): void; // notifies only when it changes
  effective(): number;                   // get() at absolute, else getFitScale() ?? 1
  zoomIn(source?: ZoomSource): void;     // stepZoom from effective()
  zoomOut(source?: ZoomSource): void;
  reset(source?: ZoomSource): void;      // back to the opening view (`resetTo`)
  subscribe(cb: () => void): () => void;
}
export function createZoomController(opts: {
  range: ZoomRange; initial?: number; resetTo?: number; supportsFit?: boolean;
}): ZoomController;
```

The controller is an intent and label channel. Each host keeps its own scale
as the source of truth and writes back with `source: "program"` (or the
originating gesture's source) when a gesture changes it. `set(FIT_ZOOM)` on a
controller without Fit, and non-finite or negative values, are ignored.

The input hooks each have an imperative twin for hosts that wire input in a
mount effect (the board): `attachWheelZoom(el, onZoom, { wheel?, gestures? })`
and `attachPinchZoom(el, opts)`, each returning a detach function.

### Opening view and `Mod+0`

| Type | Opening view = `resetTo` | Fit |
|---|---|---|
| board | Fit (frame all content) | yes |
| slides | Fit | yes |
| doc, on pages | desktop: 100%; phone (`useIsMobile`): Fit width | yes ("Fit width") |
| doc, reflowed (a phone's default) | 100% text scale | no |
| sheet | 100% | no |
| notes | 100% | no |
| pdf | Fit width | yes |
| image | Fit | yes (100% = natural pixels) |

A restored (persisted) zoom becomes the initial value; `reset()` still goes to
the opening view above.

### Dropdown (`zoom-control.tsx`)

`ZoomControl` moves from `app/slides/toolbar/` to the kit; slides and board
import it from there.

- Trigger: visible label `Fit` or `N%`; accessible name
  `Zoom, Fit (43%)` / `Zoom, 150%`; tooltip `Zoom (⌘+ / ⌘−)` (Ctrl on
  non-Apple). On a coarse pointer the hit area is at least 44px.
- Menu: `Zoom in ⌘+`, `Zoom out ⌘−` items with shortcut hints, a separator,
  then a radio group: `Fit` (rendered `Fit · 43%` when the fit scale is
  known; label overridable, e.g. `Fit width`) when `supportsFit`, then the
  presets. The checked radio is the current value; a wheel value between
  rungs checks nothing.

### Shortcuts (`use-zoom-shortcuts.ts`)

`useZoomShortcuts(controller, { enabled })` listens on `window` (capture)
while the editor route is mounted — ownership is per route, never per focus.
It ignores an event whose target is a text-entry element (`input`,
`textarea`, `[contenteditable]`) **outside** any `[data-zoom-surface]`
element, so a title field, comment box or chat composer keeps the browser
behaviour, while the editors' own hidden inputs (docs IME textarea, sheet
cell input, CodeMirror) sit inside the surface and zoom. Handled keys call
`preventDefault()`, except `Mod+0` when the document is already at its
opening view: there is nothing of ours to reset, so the browser gets the key
and can reset a page zoom (a ctrl+scroll over the toolbar zooms the app). `Mod` is ⌘ on Apple platforms, Ctrl elsewhere;
`Mod+Shift+=` and numpad `+`/`-` are accepted.

### Wheel and trackpad pinch (`use-wheel-zoom.ts`)

`wheelZoomFactor(e)` is the board's mapping (`exp(-Δ·0.01)`, |Δ| capped at
10px, line/page delta modes) extracted from `board-wheel.ts`, which now
imports it. `useWheelZoom(ref, onZoom, { enabled })` attaches a
`passive: false` wheel listener that handles only ctrl/⌘+wheel
(`preventDefault()` + `onZoom(factor, { clientX, clientY })`), and Safari /
WKWebView `gesturestart` / `gesturechange` / `gestureend` (the Tauri macOS
app's trackpad pinch, which never sends ctrl+wheel) as incremental
`scale / lastScale` factors anchored at the gesture point. Mobile Safari and
the iOS app also report a two-finger *touch* pinch as gesture events; the
gesture stream ignores them while any finger is down, so the touch pinch
alone applies it instead of every frame zooming twice.

### Touch pinch (`use-pinch-zoom.ts`)

`usePinchZoom(ref, { onPinch(factor, mid, pan), onPinchEnd, enabled })`
tracks touches on the surface. When exactly two touches are down it calls
`preventDefault()` on `touchmove` and reports the incremental distance ratio,
the midpoint in client px, and the midpoint's movement since the last event
(so a host can pan with two fingers). One-finger touches are never consumed.
Hosts that scroll natively set `touch-action: pan-x pan-y` on the surface so
the browser keeps one-finger scrolling but leaves pinch to us; hosts that own
all touches (board, slides edit canvas) keep `touch-action: none`. The board
keeps its own press-time gesture machine, which already pinches.

### Persistence (`zoom-persistence.ts`)

`usePersistedZoom(controller, { docType, docId })` restores on mount and saves
on change (debounced 300ms) under
`wafflebase:zoom:v2:<docType>:<digest(docId)>:<phone|desktop>` (`useIsMobile`'s
breakpoint, read synchronously at mount: the hook reports `false` on its
first render). Every
storage access is wrapped in try/catch; failure means "no saved zoom". Fit is
stored as `fit`. Shared-link viewers use the share token as `docId`; the key
carries only a one-way digest of it, because the token is a bearer credential
and localStorage outlives the visit.

### Readout (`zoom-toast.tsx`)

`<ZoomToast controller={…} />` renders a small pill (`bg-popover`, `border`,
`text-xs`, popover elevation) centred near the bottom of its positioned
parent showing the effective `N%` (or `Fit · N%`) for 1s after any level
change whose source is `shortcut`, `wheel`, `pinch` or `tap` (a double-tap
toggle). A fit-scale report alone (a relayout) never starts it, and a menu,
restore or program change clears a showing readout so it cannot contradict
the trigger. It is a `role="status"`
`aria-live="polite"` region, so keyboard zooms are announced, as "Zoom
125%" (a visually hidden prefix; a bare percentage reads as data in a
sheet). A shortcut, wheel or pinch step stopped by the range end changes
nothing but still notifies (`getLimit()`), and the readout says `400% · max`
or `25% · min`, so the key does not look dead. It is pointer-transparent and
respects `prefers-reduced-motion`.

### Per-type integration

- **Board** — migrates to the kit: `createZoomController({ range: board,
  resetTo: FIT_ZOOM })`, `stepZoom` replaces `stepZoomPreset`, `Mod+0` now
  returns to Fit (Shift+1 stays Fit, the menu's `100%` stays 100%),
  `wheelZoomFactor` shared, Safari gesture events handled. The zoom chords
  go through `useZoomShortcuts` like every other type (route-wide, with a
  `shouldHandle` gate that stands them down during an image crop), not the
  board's focus-gated tool-key handler, which let `Mod+=` page-zoom the app
  whenever focus sat in the header or a side panel.
- **Slides** — kit shortcuts / wheel / pinch on the desktop view; on a
  coarse pointer a two-finger gesture pinches and pans the scrolled canvas
  (one finger stays with the editor), and an on-canvas `Fit` chip appears
  while zoomed past Fit. `MobileSlidesView` gains pinch zoom in view and edit
  mode (double-tap toggles Fit / 200% in view mode) plus a zoom entry in its
  overflow menu. Share-link controller persists under the token.
- **Sheets** — `ZoomControl` in the sheet toolbar's view zone, shortcuts,
  ctrl+wheel anchored at the cursor (engine `setZoom(zoom, anchor?)` keeps
  the cell under the anchor fixed), the phone pinch anchors at the midpoint
  and reports through the controller, the cell editor font and every DOM
  overlay (autocomplete, link and comment popovers, validation dropdown)
  follow zoom, and the engine emits a zoom-change event for React layers.
  The scroll offset stays in unzoomed sheet px, so the scroll area is
  `content − viewport / zoom + viewport` (not `content × zoom`, which left
  half the sheet unreachable at 50%); a zoom rewrites the scroll after
  resizing that area, since past the 10M px scroll cap the offset is
  remapped through it. Wheel and tablet pinch listen on the box holding the
  grid and the charts, images and popovers over it. A tablet's touch pinch
  uses the kit hook with `touch-action: pan-x pan-y`; the phone keeps its
  own gesture machine, which pinches through the same controller. Every
  pointer hit test takes CSS px and divides by the zoom (header bands via
  `headerZoneAt` / `isInsideGrid`, resize edges, hidden-row buttons, freeze
  handles, the fill handle and the selection edge), with hit tolerances
  scaled so they stay the same size on screen.
- **Docs** — engine scale = user zoom when absolute, fit-width factor at
  Fit; the `≤ 1` clamp applies only at Fit. Rulers scale with the page and
  are hidden only at Fit below 1 on phone. Caret, IME textarea, selection,
  comment markers, link popover and drag guides follow the scale. The slides
  text-box editor's use of `getScaleFactor` keeps its current meaning. On a
  phone the zoom is by default the text's scale; see "Docs on a phone".
- **Notes** — zoom scales the CodeMirror font size through a Compartment
  (14px × zoom) so text reflows, and the rendered preview's type by the
  same factor (`--note-zoom` on the preview, multiplied into its prose
  font size), so reading mode zooms too; dropdown without Fit, pinned with
  the view modes so it survives read-only and phone layouts. Page zoom
  stays the browser's and multiplies on top (P-4): the kit owns `Mod+=` on
  the route, the Tauri View menu and browser menu keep page zoom.
- **PDF** — Fit is today's layout (container width, capped at 1000px); an
  absolute zoom sets the page width to the page's natural CSS width (PDF
  points × 96/72) × zoom, reusing the existing re-render and text-layer path.
  Ctrl+wheel keeps the point under the cursor in place.
- **Image** — sized by width/height instead of `transform`, inside a scroller
  that centres with `safe` alignment so no edge is unreachable; Fit vs 100%
  natural pixels; the `%` pill resets to Fit on click.
- **Tauri desktop** — View menu Zoom In / Zoom Out get `CmdOrCtrl+Alt+=` /
  `CmdOrCtrl+Alt+-`, so page zoom has a keyboard path that never collides
  with document zoom. Actual Size keeps no accelerator: `Mod+Alt+0` is
  Docs' "Reset block to paragraph", and a menu accelerator wins over the
  page.

### Docs on a phone

A page fitted to a phone is about 43% of its size: legible only after a
pinch, and then wider than the screen. So a touch phone (`isTouchPhone`, held
either way) shows a document **reflowed** and opens it **for reading**.
Tablets and desktops keep pages and open for editing.

**Reflow** (`EditorAPI.setViewMode('reflow')`, `view/reflow.ts`) is a layout,
not a format: nothing is written to the document, and peers and exports keep
their pages.

- The page setup is a virtual one, as wide as the viewport at the current
  text scale with 16px sides. `paginateLayout(…, { continuous: true })` puts
  everything on one page as tall as its content, so hit testing, selection
  and peers' carets run through the code that serves real pages. Page breaks,
  headers, footers and rulers are not shown.
- Images and tables already lay out within the content width. An indent takes
  at most 30% of the column (`capIndents`, on copies of the blocks).
- The page is the whole document, so the canvas culls lines, not only pages.
- The zoom is the text's scale and re-wraps. It has a controller and a saved
  value of its own (`doc-text`), without Fit. A re-wrap leaves no pixel or
  line to hold on to, so the anchor is a block and how far through it.
- An image resized there is stored at the size it stands for on its page. A
  table's borders cannot be dragged, because its heights are the phone's.
- **Page view** in the overflow menu goes back to pages, remembered per device
  (`wafflebase:docs-view-mode`). Thumbnails are taken of the pages.

**Reading** (`EditorAPI.setReading`) refuses edits from the page and never
takes focus on a tap, since focus is what opens the keyboard. Links open,
a hold or a double tap selects a word, and copying and commenting work. The
Edit button calls `startEditing()` inside the tap, as iOS requires, and Done
returns. A blank document opens straight into editing. Reading mode is about
the keyboard, not permission: a viewer's editor is still built `readOnly`.

**Selection handles** (`view/touch-selection-handles.ts`) appear on every
touch screen for a selection made by touch. They are elements over the canvas,
so a drag on one does not scroll and a drag beside it does.

**The keyboard.** When it takes height from the editor, a caret that was in
view is scrolled back into view; one the reader had scrolled away from is
left alone. The hidden textarea stays within the visible area, so WebKit has
nothing to reveal.

### Risks and Mitigation

- **Slides text editing depends on docs' scale semantics.** The docs lane
  keeps `getScaleFactor()` returning the effective render scale and runs the
  slides text-box tests.
- **Visual baselines.** New toolbar controls change sheet / doc / notes
  toolbar captures. Baselines are regenerated once, in Docker, after the
  lanes merge.
- **Gesture conflicts on phones.** One-finger gestures are never consumed by
  the kit; two-finger pinch is the only new ownership.
- **Shortcut collisions.** `Mod+=`, `Mod+-`, `Mod+0` are unbound in every
  editor's shortcut catalog today; the Tauri page-zoom accelerators use
  `Alt` to stay distinct (`Mod+Alt+0` is taken by Docs, so Actual Size has
  none).
