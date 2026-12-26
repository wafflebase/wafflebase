import type { Slide, SlidesDocument } from '../../model/presentation';
import { SLIDE_WIDTH, deckSlideHeight } from '../../model/presentation';
import { SlideRenderer } from '../canvas/slide-renderer';
import { slidesPresentMessages } from './messages';
import { PresenterTouchControls } from './touch-controls';
import {
  AnimationPlayer,
  autoAdvanceMs,
  buildParagraphCounts,
  buildUnitCounter,
  compileTimeline,
  compileTriggers,
  isMorph,
  isPlayedTransition,
  morphFrame,
  morphShare,
  morphPairs,
  morphText,
  transitionEffect,
  type AnimState,
  type Step,
} from '../../anim';
import { flattenElements } from '../../model/group';
import { onFontsLoaded } from '../font-loads';
import { linkedSlideIndex, normalizeCustomShows, type SlideLinkTarget } from '../../model/links';
import { areaAt, slidePointerAreas } from '../canvas/link-areas';
import type { LinkArea, PointerAreas } from '../canvas/link-recorder';
import { MediaPlayer, picturesOnEntry } from './media-player';
import type { LivePicture } from '../canvas/image-renderer';
import { blend, movesContent, transitionPainter, type SlideLayers } from './transition-paint';
import { isImeKeyEvent, matchesAny } from '@wafflebase/core/keymap';

/**
 * Options for `startPresenter`. The presenter mounts a canvas inside
 * `container`, listens for input, and tears everything down on
 * `dispose`. v1 is local-only — no Yorkie presence broadcast.
 */
/**
 * The slideshow's plain-key bindings — Google Slides' set, plus N / P and
 * B / W screens. Matched through `@wafflebase/core/keymap`, so a letter
 * follows the physical key on a Korean or Cyrillic layout. Shift may be
 * held (the presenter owns plain keys; Shift+N still advances). The
 * shortcut catalog's slideshow rows are checked against this table.
 */
export const PRESENTER_KEYS = {
  next: ['ArrowRight', 'ArrowDown', 'Space', 'Enter', 'PageDown', 'N'],
  prev: ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'P'],
  first: ['Home'],
  last: ['End'],
  blackScreen: ['B'],
  whiteScreen: ['W'],
  exit: ['Escape'],
} as const satisfies Record<string, ReadonlyArray<string>>;

export type PresenterKeyAction = keyof typeof PRESENTER_KEYS;

/** Whether `ev` is one of `action`'s keys, with or without Shift. */
function matchesPresenterKey(ev: KeyboardEvent, action: PresenterKeyAction): boolean {
  const keys = PRESENTER_KEYS[action];
  return matchesAny(ev, ev.shiftKey ? keys.map((k) => `Shift+${k}`) : keys);
}

export interface PresenterOptions {
  container: HTMLElement;
  doc: SlidesDocument;
  startSlideId: string;
  onExit: () => void;
  /**
   * Whether the viewer asked the OS for reduced motion. Defaults to the
   * `prefers-reduced-motion: reduce` media query; injectable so tests and
   * non-browser hosts decide it directly. Read at each navigation, not
   * once at mount, so toggling the setting mid-show applies on the next
   * click. When true, slide transitions are cuts and object animations
   * land on their final state (see `AnimationPlayerOptions`).
   */
  prefersReducedMotion?: () => boolean;
  /**
   * Where the file behind the stored `src` of a video or sound is; asked only
   * for files of the document. Absent ⇒ none plays and posters stay.
   */
  mediaUrl?: (src: string) => string | Promise<string>;
}

function mediaMatches(query: string): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia(query).matches;
}

const mediaPrefersReducedMotion = (): boolean =>
  mediaMatches('(prefers-reduced-motion: reduce)');

/**
 * Public handle returned by `startPresenter`. The methods exposed
 * here are the only ones safe to call from the React shell. Internal
 * navigation methods (`next` / `prev` / `goToFirst` / `goToLast`)
 * are not part of the public surface — they're driven by the
 * presenter's own input handlers in later tasks.
 */
export interface Presenter {
  setDocument(doc: SlidesDocument): void;
  getCurrentSlideId(): string | null;
  isAtEndScreen(): boolean;
  dispose(): void;
}

interface CustomShowRun {
  id: string;
  /** Where the slideshow goes on after its last slide, inside the show that was on. */
  returnsTo?: { slideId: string; position: number; show: CustomShowRun | null };
}

interface PresenterState {
  doc: SlidesDocument;
  slides: readonly Slide[];
  /** The custom show that is on; `slides` are its slides then. */
  show: CustomShowRun | null;
  /** `null` only when `atEndScreen` is true. */
  currentSlideId: string | null;
  atEndScreen: boolean;
}

/** End-screen font size as a fraction of the host canvas height. */
const END_SCREEN_FONT_RATIO = 0.04;
/** How often what a pointer may meet is worked out again while things move. */
const AREAS_EVERY_MS = 200;
/** Milliseconds of mousemove inactivity before the cursor is hidden. */
const CURSOR_HIDE_DELAY_MS = 3_000;

/** `<p:cMediaNode vol>` when it is not given. */
const EFFECT_VOLUME = 0.5;

/** Horizontal travel that turns a touch drag into a slide change. */
const SWIPE_THRESHOLD_PX = 50;
/** Above this the gesture was a slow drag, not a swipe. */
const SWIPE_MAX_DURATION_MS = 600;
/** Travel below which a touch counts as a tap on a zone. */
const TAP_MAX_DISTANCE_PX = 10;
/**
 * Share of the screen width, measured from the left edge, where a tap
 * goes backwards. A third is the common choice across slide and reader
 * apps; the remaining two thirds advance.
 */
const BACK_TAP_ZONE_RATIO = 1 / 3;
/** Downward travel that leaves the slideshow. */
const EXIT_SWIPE_PX = 80;
/**
 * Height of the strip along the top edge where a tap shows or hides the
 * touch controls instead of changing slide. It is where the controls are,
 * and it is mostly letterbox when a phone is held upright.
 */
const CONTROLS_TAP_ZONE_PX = 64;
const MAX_ZOOM = 4;
/** Below this a pinch is let go back to the whole slide. */
const MIN_ZOOM = 1.05;
/**
 * A zoomed slide is repainted at up to this many times its resting
 * density, within what iOS allows one canvas (4096 x 4096).
 */
const MAX_ZOOM_DENSITY = 2;
const MAX_CANVAS_PIXELS = 4096 * 4096;

/** z-index for the overlay fallback when fullscreen is unavailable. */
const OVERLAY_Z_INDEX = 9999;

/**
 * Pick the largest box that fits inside `availWidth × availHeight`
 * while preserving the deck's slide aspect (`SLIDE_WIDTH / deck height`;
 * 16:9 for a default deck, 4:3 for a 10"×7.5" import). Duplicated from
 * `packages/frontend/src/app/slides/slides-view.tsx` on purpose — the
 * slides package can't depend on the frontend, and the math is small.
 */
function computeFitSize(availWidth: number, availHeight: number, aspect: number): {
  width: number;
  height: number;
} {
  const widthFit = { width: availWidth, height: availWidth / aspect };
  if (widthFit.height <= availHeight) return widthFit;
  return { width: availHeight * aspect, height: availHeight };
}

export function startPresenter(options: PresenterOptions): Presenter {
  const { container } = options;
  // Fail-fast on an empty deck. The React shell's empty-deck guard
  // (slides-detail.tsx) is the host-side gate, but `startPresenter`
  // is public API — a future caller (CLI, test, embed) might bypass
  // it. Without this throw we'd index into an empty `slides` array
  // below and crash with an opaque `undefined.id`.
  if (options.doc.slides.length === 0) {
    throw new Error(
      'startPresenter: doc.slides must be non-empty. The host is ' +
        'responsible for guarding the empty-deck case before mounting.',
    );
  }
  // Per-deck logical height / aspect. Fixed for the deck's lifetime, so
  // capture once rather than re-reading meta on every fit/animation build.
  // Per-deck logical height / aspect. Mutable: a collaborator can change
  // the deck size mid-presentation, which arrives via `setDocument`.
  let slideH = deckSlideHeight(options.doc.meta);
  let slideAspect = SLIDE_WIDTH / slideH;
  // Validate startSlideId against the live doc. A peer can delete that
  // slide between the host computing the id and startPresenter
  // running; without this fallback, the presenter would mount on a
  // phantom id, paint() would no-op, and navigation would look broken.
  const resolvedStartId = options.doc.slides.some(
    (s) => s.id === options.startSlideId,
  )
    ? options.startSlideId
    : options.doc.slides[0].id;
  const state: PresenterState = {
    doc: options.doc,
    slides: options.doc.slides,
    show: null,
    currentSlideId: resolvedStartId,
    atEndScreen: false,
  };

  const prefersReducedMotion = options.prefersReducedMotion ?? mediaPrefersReducedMotion;

  let disposed = false;
  let lastPaintKind: 'slide' | 'end' | null = null;

  // Animation state — one player per slide, built fresh on slide entry.
  let animPlayer: AnimationPlayer | null = null;
  const media = options.mediaUrl && new MediaPlayer({ url: options.mediaUrl, onChange: onMediaChange });
  /** What `animPlayer` was made for, as `playerKey` writes it. */
  let playing = '';
  let rafHandle: number | null = null;

  // Transition RAF handle — separate from the object-animation handle so
  // the two loops can be cancelled independently. Both must be cancelled
  // on dispose() and before any slide change.
  let transitionRafHandle: number | null = null;

  // Repaint RAF handle — a static (non-animated) slide has no render loop,
  // so an async-loaded background/element image would otherwise stay blank
  // until the next navigation. Coalesces asset-load repaints; cancelled on
  // dispose.
  let repaintRafHandle: number | null = null;

  // Current CSS size of the canvas slot. Updated by applyFit() and read
  // by playTransition() to build offscreen SlideRenderers at the same
  // scale as the main renderer.
  let currentCssWidth = 0;
  let currentCssHeight = 0;

  // Remember the container's inline styles so Task 6's dispose() can
  // restore them — the React shell hands us a host element it expects
  // to look unchanged once presentation ends.
  const prevCssText = container.style.cssText;

  // Letterbox layout: black backdrop, center the canvas inside the
  // container so non-16:9 viewports show black bars rather than
  // stretching the slide.
  container.style.background = '#000';
  container.style.display = 'flex';
  container.style.alignItems = 'center';
  container.style.justifyContent = 'center';
  // Swipe navigation owns horizontal touch here. Without this the
  // browser claims the drag as a scroll and fires `pointercancel`,
  // which `onTouchCancel` swallows silently — so the swipe would simply
  // not work, most reliably in the non-fullscreen overlay fallback
  // where the page behind is genuinely scrollable. `prevCssText` is
  // restored on dispose, so this reverts with everything else.
  container.style.touchAction = 'none';

  const canvas = document.createElement('canvas');
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d')!;
  const screenDpr = window.devicePixelRatio || 1;
  /** Canvas pixels per CSS pixel: more than the screen's while zoomed in. */
  let dpr = screenDpr;

  // SlideRenderer is bound to specific host dimensions, so it's
  // rebuilt whenever the fit size changes. The constructor is cheap
  // and ResizeObserver only fires on real size changes — not per
  // frame — so re-instantiating here is fine.
  let renderer = new SlideRenderer(ctx, {
    hostWidth: 0,
    hostHeight: 0,
    dpr,
  });

  /** Pinch zoom of the slide about the middle of the screen; `x`, `y` in CSS px. */
  let zoom = { scale: 1, x: 0, y: 0 };

  function applyZoom(next: { scale: number; x: number; y: number }): void {
    const { scale } = next;
    // The slide never leaves a gap it could have filled.
    const reachX = Math.max(0, (currentCssWidth * scale - window.innerWidth) / 2);
    const reachY = Math.max(0, (currentCssHeight * scale - window.innerHeight) / 2);
    zoom = {
      scale,
      x: Math.min(reachX, Math.max(-reachX, next.x)),
      y: Math.min(reachY, Math.max(-reachY, next.y)),
    };
    canvas.style.transform =
      scale === 1 ? '' : `translate(${zoom.x}px, ${zoom.y}px) scale(${scale})`;
  }

  function resetZoom(): void {
    if (zoom.scale === 1) return;
    applyZoom({ scale: 1, x: 0, y: 0 });
    if (dpr !== screenDpr) applyFit();
  }

  /** Repaint at the density the zoom asks for, once the fingers are up. */
  function settleZoom(): void {
    if (zoom.scale < MIN_ZOOM) return resetZoom();
    const room = Math.sqrt(
      MAX_CANVAS_PIXELS / (currentCssWidth * currentCssHeight * screenDpr ** 2),
    );
    const wanted = screenDpr * Math.max(1, Math.min(zoom.scale, MAX_ZOOM_DENSITY, room));
    // A transition composites layers of the canvas's present size.
    if (wanted === dpr || transitionRafHandle !== null) return;
    applyFit(wanted);
  }

  function applyFit(density = screenDpr): void {
    dpr = density;
    const fit = computeFitSize(window.innerWidth, window.innerHeight, slideAspect);
    const cssWidth = Math.round(fit.width);
    const cssHeight = Math.round(fit.height);
    canvas.width = Math.round(fit.width * dpr);
    canvas.height = Math.round(fit.height * dpr);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    // Persist so playTransition() can build offscreen renderers at the
    // same scale without needing a scale accessor on SlideRenderer.
    currentCssWidth = cssWidth;
    currentCssHeight = cssHeight;
    renderer = new SlideRenderer(ctx, {
      hostWidth: cssWidth,
      hostHeight: cssHeight,
      dpr,
      onAssetLoad: scheduleRepaint,
      livePicture: (id) => media?.picture(id),
    });
    renderer.markDirty();
    paint();
  }

  // Schedule a coalesced repaint when the renderer reports an async asset
  // load (e.g. a background image that finished decoding after the initial
  // paint). Only fires when the slide is otherwise static: a running
  // object-animation loop (rafHandle) already re-draws every frame via
  // forceRender (re-querying the image cache), and a running transition
  // (transitionRafHandle) composites frozen offscreen bitmaps and settles
  // with its own onDone paint() — forcing a settled paint() on top of
  // either would flash the resting/next slide over the in-progress
  // animation for one frame.
  function scheduleRepaint(): void {
    if (disposed || repaintRafHandle !== null) return;
    if (rafHandle !== null || transitionRafHandle !== null) return;
    repaintRafHandle = requestAnimationFrame(() => {
      repaintRafHandle = null;
      // A navigation may have started a transition or animation loop between
      // scheduling and now (nav paths cancel rafHandle/transitionRafHandle but
      // not this one). Re-check: that loop already repaints every frame, and a
      // transition settles via its own onDone paint(), so a settled paint()
      // here would flash the resting/next slide over the in-progress animation.
      if (disposed || rafHandle !== null || transitionRafHandle !== null) return;
      paint();
    });
  }

  // Same contract as the editor: a face that arrives after the first paint
  // invalidates the cached widths and repaints a static slide.
  const offFontsLoaded = onFontsLoaded(scheduleRepaint);

  // observe documentElement as a viewport proxy — it works pre-fullscreen and post-overlay-fallback alike
  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      applyZoom({ scale: 1, x: 0, y: 0 });
      applyFit();
    });
    resizeObserver.observe(document.documentElement);
  }

  /** Made for a touch screen, or by the first touch on a hybrid. */
  let controls: PresenterTouchControls | null = null;
  function touchControls(): PresenterTouchControls {
    controls ??= new PresenterTouchControls(container, () => options.onExit());
    updateCount();
    return controls;
  }
  function updateCount(): void {
    controls?.setCount(
      state.atEndScreen ? '' : `${indexOfCurrent() + 1} / ${state.slides.length}`,
    );
  }

  function paint(): void {
    if (disposed) return;
    updateCount();
    if (state.atEndScreen) {
      paintEndScreen();
      return;
    }
    const slide = state.slides.find((s) => s.id === state.currentSlideId);
    if (!slide) return;
    // SlideRenderer's dirty flag is per-slide-state, so it would skip
    // the repaint after a slide switch without an explicit markDirty.
    renderer.markDirty();
    // Paint with the player's resting state so entrance elements are hidden
    // until their step plays. This covers mount, prev, goToFirst/Last,
    // setDocument, and resize — all paths that call paint() directly.
    // Slides with no animation steps fall through to the normal render path so
    // existing render-spy tests and non-animated slides are unaffected.
    paintSlide(slide, animPlayer?.hasSteps ? animPlayer.restingState() : undefined);
  }

  function paintSlide(slide: Slide, states: ReadonlyMap<string, AnimState> | undefined): void {
    if (states) renderer.forceRender(slide, state.doc, undefined, states);
    else renderer.render(slide, state.doc);
    const video = media?.fullScreen;
    if (video) paintFullScreen(video);
    lastPaintKind = 'slide';
  }

  function paintFullScreen(video: HTMLVideoElement): void {
    const { width: w, height: h } = canvas;
    const scale = Math.min(w / video.videoWidth, h / video.videoHeight);
    const [vw, vh] = [video.videoWidth * scale, video.videoHeight * scale];
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(video, (w - vw) / 2, (h - vh) / 2, vw, vh);
    ctx.restore();
  }

  /** A video started, stopped or has a picture now. */
  function onMediaChange(): void {
    if (disposed || transitionRafHandle !== null) return;
    if (media?.isMoving && rafHandle === null) startRafLoop();
    else scheduleRepaint();
  }

  function paintEndScreen(): void {
    const hostWidth = canvas.width / dpr;
    const hostHeight = canvas.height / dpr;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, hostWidth, hostHeight);
    ctx.fillStyle = '#fff';
    ctx.font = `${Math.round(hostHeight * END_SCREEN_FONT_RATIO)}px system-ui`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(slidesPresentMessages().endScreen, hostWidth / 2, hostHeight / 2);
    ctx.restore();
    lastPaintKind = 'end';
  }

  /**
   * Cancel the object-animation RAF loop. Safe to call when no loop is
   * running (handle is already null) or after dispose.
   */
  function cancelRaf(): void {
    if (rafHandle !== null) {
      cancelAnimationFrame(rafHandle);
      rafHandle = null;
    }
  }

  /**
   * Cancel any in-flight transition RAF loop. Safe to call when no
   * transition is running.
   */
  function cancelTransitionRaf(): void {
    if (transitionRafHandle !== null) {
      cancelAnimationFrame(transitionRafHandle);
      transitionRafHandle = null;
    }
  }

  /**
   * Play `transition` from `fromSlide`, in the state it was left in, to
   * `toSlide` before its first step. The two are painted once, and each frame
   * is made of their pictures; only Morph, which moves what is on them, paints
   * them anew. `onDone` settles the new slide.
   */
  function playTransition(
    fromSlide: Slide,
    fromStates: ReadonlyMap<string, AnimState>,
    toSlide: Slide,
    transition: import('../../model/presentation').SlideTransition,
    /** What the media of `fromSlide` showed when it was left. */
    leftPictures: ReadonlyMap<string, LivePicture>,
    onDone: () => void,
  ): void {
    const pictures = new Map([...picturesOnEntry(toSlide), ...leftPictures]);
    const [w, h] = [canvas.width, canvas.height];
    const toStates = createPlayer(toSlide, () => undefined).restingState();
    const picture = (layer?: 'background' | 'content') => {
      const image = document.createElement('canvas');
      image.width = w;
      image.height = h;
      // The same CSS size as on screen, so that text and elements match.
      const painter = new SlideRenderer(image.getContext('2d')!, {
        hostWidth: currentCssWidth, hostHeight: currentCssHeight, dpr, ...(layer && { layer }),
        livePicture: (id) => pictures.get(id),
      });
      return { image, paint: (slide: Slide, states: ReadonlyMap<string, AnimState>) => painter.forceRender(slide, state.doc, undefined, states) };
    };
    const painted = (slide: Slide, states: ReadonlyMap<string, AnimState>, layer?: 'background' | 'content'): HTMLCanvasElement => {
      const { image, paint: draw } = picture(layer);
      draw(slide, states);
      return image;
    };
    const layers = (slide: Slide, states: ReadonlyMap<string, AnimState>): SlideLayers => ({
      background: painted(slide, states, 'background'),
      content: painted(slide, states, 'content'),
    });

    const effect = transitionEffect(transition);
    let paintFrame: (progress: number) => void;
    if (isMorph(transition)) {
      const pairs = morphPairs(fromSlide.elements, toSlide.elements);
      const text = morphText(pairs, effect?.attrs.get('option'));
      const [prevPicture, nextPicture] = [picture(), picture()];
      if (text) {
        // Painted once to learn where each word or letter is.
        prevPicture.paint(fromSlide, text.measured('prev', fromStates));
        nextPicture.paint(toSlide, text.measured('next', toStates));
      }
      paintFrame = (progress) => {
        const share = morphShare(progress);
        const at = morphFrame(pairs, share, { slide: fromSlide, states: fromStates }, { slide: toSlide, states: toStates }, text);
        prevPicture.paint(at.prev.slide, at.prev.states);
        nextPicture.paint(at.next.slide, at.next.states);
        blend(ctx, prevPicture.image, nextPicture.image, share);
      };
    } else {
      const scene = {
        ctx, w, h,
        prev: painted(fromSlide, fromStates),
        next: painted(toSlide, toStates),
        ...(effect && movesContent(effect) && {
          prevLayers: layers(fromSlide, fromStates),
          nextLayers: layers(toSlide, toStates),
        }),
      };
      const painter = transitionPainter(effect, transition);
      paintFrame = (progress) => {
        ctx.clearRect(0, 0, w, h);
        painter(scene, progress);
      };
    }

    const startMs = performance.now();
    const durationMs = transition.durationMs > 0 ? transition.durationMs : 1;

    function transitionFrame(): void {
      if (disposed) {
        transitionRafHandle = null;
        return;
      }
      const progress = Math.min(1, (performance.now() - startMs) / durationMs);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      paintFrame(progress);
      if (progress < 1) {
        transitionRafHandle = requestAnimationFrame(transitionFrame);
      } else {
        transitionRafHandle = null;
        onDone();
      }
    }

    transitionRafHandle = requestAnimationFrame(transitionFrame);
  }

  /**
   * Build an AnimationPlayer for the given slide and bind it to the
   * renderer's forceRender so each tick repaints with animStates.
   */
  function stepsOf(slide: Slide): { steps: Step[]; triggers: Map<string, Step[][]> } {
    const compileOptions = {
      existingElementIds: new Set(flattenElements(slide.elements).map((e) => e.id)),
      paragraphCounts: buildParagraphCounts(slide),
      unitCounter: buildUnitCounter(slide),
    };
    return { steps: compileTimeline(slide, compileOptions), triggers: compileTriggers(slide, compileOptions) };
  }

  const playerKey = ({ steps, triggers }: ReturnType<typeof stepsOf>): string =>
    JSON.stringify([slideH, steps, [...triggers]]);

  function createPlayer(slide: Slide, onFrame: (states: Map<string, AnimState>) => void): AnimationPlayer {
    const { steps, triggers } = stepsOf(slide);
    return new AnimationPlayer(steps, { w: SLIDE_WIDTH, h: slideH }, onFrame, {
      reducedMotion: prefersReducedMotion,
      triggers,
      onMedia: (id, command, at) => media?.command(id, command, at),
      onSound: (sound, volume) => media?.playSound(sound, { volume: volume ?? EFFECT_VOLUME }),
    });
  }

  function buildPlayerFor(entered: Slide): AnimationPlayer {
    return createPlayer(entered, (states) => {
      const slide = state.slides[indexOfCurrent()];
      if (disposed || !slide) return;
      paintSlide(slide, states);
    });
  }

  /**
   * Tick the current player for as long as anything moves: the step a click
   * started, a trigger, an effect without an end or a video. It stops then, so
   * that nothing spins between steps; the next click starts it again.
   */
  function startRafLoop(): void {
    cancelRaf();
    function frame(): void {
      rafHandle = null;
      if (disposed || animPlayer === null) return;
      const player = animPlayer;
      const animated = player.isAnimating || player.isMoving;
      media?.tick();
      if (animated) player.tick(performance.now());
      else if (media?.isMoving) paint();
      if (player.isAnimating || player.isMoving || media?.isMoving) rafHandle = requestAnimationFrame(frame);
      // The step has settled; this may leave the slide, and the loop with it.
      if (!player.isAnimating) autoNext();
    }
    rafHandle = requestAnimationFrame(frame);
  }

  // "Advance after" (`SlideTransition.advanceAfterMs`): the delay in force on
  // this slide, its timer while it runs, and whether it ran out. Once it has,
  // the steps left play one after the other and the slideshow moves on.
  let autoMs: number | undefined;
  let autoTimer: ReturnType<typeof setTimeout> | null = null;
  let autoDue = false;
  /** The black / white screen, while one is up. */
  let blank: HTMLDivElement | null = null;

  function cancelAutoAdvance(): void {
    if (autoTimer !== null) clearTimeout(autoTimer);
    autoTimer = null;
    autoDue = false;
    autoMs = undefined;
  }

  function armAutoAdvance(slide: Slide): void {
    const ms = autoAdvanceMs(slide.transition);
    // A peer's edit re-enters the slide; it must not start the wait over.
    if (ms === autoMs) return autoNext();
    cancelAutoAdvance();
    if (ms === undefined) return;
    autoMs = ms;
    autoTimer = setTimeout(() => {
      autoTimer = null;
      autoDue = true;
      autoNext();
    }, ms);
  }

  /** Go on, unless a running step or a black / white screen holds the slide. */
  function autoNext(): void {
    if (autoDue && !disposed && !blank && !animPlayer?.isAnimating) next();
  }

  /** Stop everything that belongs to the slide being left. */
  function leaveSlide(): void {
    cancelRaf();
    cancelTransitionRaf();
    cancelAutoAdvance();
    resetZoom();
    animPlayer = null;
    media?.leave();
    hoverKey = null;
  }

  /** Show `slide` before its first step, and play that step if it waits for no click. */
  function enterSlide(slide: Slide): void {
    if (slide.id !== shownId) [viewedId, shownId] = [shownId, slide.id];
    playing = playerKey(stepsOf(slide));
    animPlayer = buildPlayerFor(slide);
    media?.enter(slide);
    paint();
    if (animPlayer.startsOnEntry && animPlayer.advance()) startRafLoop();
    armAutoAdvance(slide);
  }

  /** What is heard as `slide` comes: with a cut too, but not on the way back. */
  function playEntrySound({ transition }: Slide): void {
    media?.playSound(transition?.sound, { loop: transition?.soundLoop === true });
  }

  /** The slide that is or was last on screen, and the one before it. */
  let shownId: string | null = null;
  let viewedId: string | null = null;
  /** Where in `state.slides` the slide is: a custom show may have it more than once. */
  let position = -1;

  function indexOfCurrent(): number {
    if (state.currentSlideId === null) return -1;
    if (state.slides[position]?.id === state.currentSlideId) return position;
    return state.slides.findIndex((s) => s.id === state.currentSlideId);
  }

  /** Where slide `id` is in `state.slides`, closest to where it was; or -1. */
  function nearestTo(id: string | null, was: number): number {
    let best = -1;
    state.slides.forEach((s, i) => {
      if (s.id === id && (best < 0 || Math.abs(i - was) < Math.abs(best - was))) best = i;
    });
    return best;
  }

  /**
   * Nearest slide from `from` in direction `step` that is not hidden, or -1.
   * Hidden slides are only reached on purpose: started on, or by number.
   */
  function visibleIndex(from: number, step: 1 | -1): number {
    for (let i = from; i >= 0 && i < state.slides.length; i += step) {
      if (!state.slides[i].hidden) return i;
    }
    return -1;
  }

  function next(): void {
    if (disposed) return;
    if (state.atEndScreen) return;
    const idx = indexOfCurrent();
    if (idx < 0) return;

    // If the current slide has a player, try to consume an animation step
    // first. advance() returns true if a step was consumed (we stay on
    // this slide and let the RAF loop play it). advance() returns false
    // when there are no more steps — fall through to slide navigation.
    if (animPlayer !== null) {
      const consumed = animPlayer.advance();
      if (consumed) {
        startRafLoop();
        return;
      }
    }

    // No more animation steps — advance to the next slide.
    const nextIdx = visibleIndex(idx + 1, 1);
    if (nextIdx !== -1) {
      const fromSlide = state.slides[idx];
      const nextSlide = state.slides[nextIdx];
      const left = animPlayer?.restingState() ?? new Map<string, AnimState>();
      const t = nextSlide.transition;
      const played = isPlayedTransition(t) && !prefersReducedMotion();
      // Before `leaveSlide` lets go of the videos.
      const leftPictures = played ? media?.stills() : undefined;
      state.currentSlideId = nextSlide.id;
      position = nextIdx;
      leaveSlide();
      playEntrySound(nextSlide);

      // Reduced motion turns every transition into the cut below: a push
      // or slide moves the whole viewport, the motion the OS setting is
      // there to stop, and even a fade is replaced rather than kept so the
      // slide change lands on the click.
      if (played && t) {
        // Play the cross-paint transition, then settle on the new slide
        // and arm its object-animation player.
        playTransition(fromSlide, left, nextSlide, t, leftPictures ?? new Map(), () => {
          if (disposed) return;
          enterSlide(nextSlide);
        });
      } else {
        // No transition (or reduced motion) — instant cut.
        enterSlide(nextSlide);
      }
    } else if (state.show?.returnsTo !== undefined) {
      const { slideId, position: was, show } = state.show.returnsTo;
      setShow(show);
      const at = nearestTo(slideId, was);
      goToSlide(state.slides[Math.max(at, 0)], at);
    } else {
      state.atEndScreen = true;
      state.currentSlideId = null;
      leaveSlide();
      media?.stop();
      paint();
    }
  }

  function prev(): void {
    if (disposed) return;
    leaveSlide();
    if (state.atEndScreen) {
      state.atEndScreen = false;
      const last = state.slides.length - 1;
      position = Math.max(visibleIndex(last, -1), 0);
      const targetSlide = state.slides[position];
      state.currentSlideId = targetSlide.id;
      enterSlide(targetSlide);
      return;
    }
    const idx = indexOfCurrent();
    if (idx < 0) return;
    const prevIdx = visibleIndex(idx - 1, -1);
    position = prevIdx === -1 ? idx : prevIdx;
    const targetSlide = state.slides[position];
    state.currentSlideId = targetSlide.id;
    // The slide starts over: going forward from here plays its steps in order.
    enterSlide(targetSlide);
  }

  function goToFirst(): void {
    if (disposed) return;
    if (state.slides.length === 0) return;
    leaveSlide();
    position = Math.max(visibleIndex(0, 1), 0);
    const targetSlide = state.slides[position];
    state.currentSlideId = targetSlide.id;
    state.atEndScreen = false;
    playEntrySound(targetSlide);
    enterSlide(targetSlide);
  }

  function goToLast(): void {
    if (disposed) return;
    if (state.slides.length === 0) return;
    leaveSlide();
    position = Math.max(visibleIndex(state.slides.length - 1, -1), 0);
    const targetSlide = state.slides[position];
    state.currentSlideId = targetSlide.id;
    state.atEndScreen = false;
    playEntrySound(targetSlide);
    enterSlide(targetSlide);
  }

  /** A click or a tap: a slide may take it for its own steps only. */
  function nextByClick(): void {
    const slide = state.slides[indexOfCurrent()];
    if (slide?.transition?.advanceOnClick === false && (animPlayer?.done ?? true)) return;
    next();
  }

  function setDocument(doc: SlidesDocument): void {
    if (disposed) return;
    // Capture the old index BEFORE rebinding — the reindex fallback
    // for a deleted current slide needs the position the user was on
    // in the previous snapshot.
    const oldIndex = indexOfCurrent();

    state.doc = doc;
    state.slides = doc.slides;
    // A show that is gone leaves the whole deck.
    if (state.show) setShow(state.show);
    position = nearestTo(state.currentSlideId, oldIndex);

    // Empty deck → hand control back to the shell; it surfaces a
    // toast and unmounts. Checked first so subsequent branches never
    // index into an empty array.
    if (state.slides.length === 0) {
      options.onExit();
      return;
    }

    // A collaborator may have changed the deck's size. Recompute the fit
    // aspect and re-fit the canvas so the letterbox matches the slides the
    // renderer now paints (which already read the new `doc.meta`).
    const newH = deckSlideHeight(doc.meta);
    if (newH !== slideH) {
      slideH = newH;
      slideAspect = SLIDE_WIDTH / slideH;
      applyFit(); // resizes the canvas + rebuilds the renderer, then paints
    }

    // End-screen survives any structural change short of emptying the
    // deck — the presentation is still "over". paint() re-paints the
    // end-screen with no slide lookup, so this is safe regardless of
    // what was removed.
    if (state.atEndScreen) {
      paint();
      return;
    }

    // Same id still present — fast path. Avoids the reindex round-trip
    // and prevents a spurious currentSlideId change on the common case
    // of a theme or element edit on a slide that wasn't deleted.
    const stillThere =
      state.currentSlideId !== null &&
      state.slides.some((s) => s.id === state.currentSlideId);
    if (stillThere) {
      const currentSlide = state.slides.find((s) => s.id === state.currentSlideId)!;
      // An edit that leaves the steps of this slide alone, on it or on another
      // one, leaves the viewer at the step they are at.
      if (animPlayer && playerKey(stepsOf(currentSlide)) === playing) {
        media?.enter(currentSlide);
        if (!animPlayer.isAnimating) paint();
        armAutoAdvance(currentSlide);
        return;
      }
      // Otherwise start the slide over. Cancel any in-flight RAF (including transition) first to avoid a
      // stale-player tick or stale transition onDone firing.
      cancelRaf();
      cancelTransitionRaf();
      enterSlide(currentSlide);
      return;
    }

    // Current slide is gone — fall back to the slide at the old
    // index, clamped to the new tail. `oldIndex` is guaranteed >= 0
    // here because `stillThere` was false and a null currentSlideId
    // only occurs in the end-screen branch handled above.
    const targetIndex = Math.min(
      Math.max(0, oldIndex),
      state.slides.length - 1,
    );
    state.currentSlideId = state.slides[targetIndex].id;
    leaveSlide();
    enterSlide(state.slides[targetIndex]);
  }

  function getCurrentSlideId(): string | null {
    return state.currentSlideId;
  }

  function isAtEndScreen(): boolean {
    return state.atEndScreen;
  }

  const keyActions: ReadonlyArray<[PresenterKeyAction, () => void]> = [
    ['next', next],
    ['prev', prev],
    ['first', goToFirst],
    ['last', goToLast],
    ['blackScreen', () => toggleBlank('black')],
    ['whiteScreen', () => toggleBlank('white')],
    ['exit', () => options.onExit()],
  ];
  /** Actions that leave a black / white screen up. */
  const KEEPS_BLANK = new Set<PresenterKeyAction>(['blackScreen', 'whiteScreen', 'exit']);

  // Digits typed before Enter: "3 Enter" jumps to slide 3 (Google
  // Slides). Any other key drops them.
  let typedNumber = '';

  // A black / white screen over the slide (B / W), for pausing a talk.
  // Any navigation key, or a click, brings the slide back.
  function clearBlank(): void {
    blank?.remove();
    blank = null;
  }
  function toggleBlank(color: 'black' | 'white'): void {
    const same = blank?.dataset.blank === color;
    clearBlank();
    if (same) return autoNext();
    blank = document.createElement('div');
    blank.dataset.blank = color;
    blank.style.cssText =
      `position:fixed;inset:0;z-index:1;background:${color === 'black' ? '#000' : '#fff'}`;
    // A tap on the blank screen only lifts it; it must not also reach
    // the container's touch navigation and change slide.
    blank.addEventListener('pointerdown', (e) => e.stopPropagation());
    blank.addEventListener('pointerup', (e) => e.stopPropagation());
    blank.addEventListener('click', () => {
      clearBlank();
      autoNext();
    });
    container.appendChild(blank);
  }

  function goToNumber(n: number): void {
    if (disposed || state.slides.length === 0) return;
    const at = Math.min(Math.max(n, 1), state.slides.length) - 1;
    goToSlide(state.slides[at], at);
  }

  /** Play the slides of a custom show, or with `null` of the deck. */
  function setShow(show: PresenterState['show']): boolean {
    const slides = show ? slidesOfShow(show.id) : state.doc.slides;
    state.show = slides.length > 0 ? show : null;
    state.slides = slides.length > 0 ? slides : state.doc.slides;
    position = -1;
    return slides.length > 0;
  }

  function slidesOfShow(id: string): Slide[] {
    const show = normalizeCustomShows(state.doc.meta.customShows).find((s) => s.id === id);
    const byId = new Map(state.doc.slides.map((s) => [s.id, s]));
    return (show?.slideIds ?? []).flatMap((slideId) => byId.get(slideId) ?? []);
  }

  /** `at` is its place in `state.slides`, for a show that has it more than once. */
  function goToSlide(target: Slide, at = -1): void {
    leaveSlide();
    position = at;
    state.currentSlideId = target.id;
    state.atEndScreen = false;
    playEntrySound(target);
    enterSlide(target);
  }

  function onKeyDown(ev: KeyboardEvent): void {
    if (disposed) return;
    // Capture-phase + stopImmediatePropagation means editor key rules
    // never see these events while the presenter is mounted — e.g.
    // Cmd+Z must not undo the live deck.
    ev.stopImmediatePropagation();
    if (isImeKeyEvent(ev)) return;
    // Browser chords (Mod+R reload, Mod+= zoom, Alt+Tab, F5, F11) keep
    // their default: the presenter owns plain keys only.
    if (ev.metaKey || ev.ctrlKey || ev.altKey || /^F\d+$/.test(ev.key)) {
      typedNumber = '';
      return;
    }
    // Every other plain key is the presenter's, so Tab cannot walk
    // focus through the page hidden behind the slide.
    ev.preventDefault();
    if (/^[0-9]$/.test(ev.key)) {
      typedNumber += ev.key;
      return;
    }
    if (ev.key === 'Enter' && typedNumber !== '') {
      const n = Number(typedNumber);
      typedNumber = '';
      clearBlank();
      goToNumber(n);
      return;
    }
    typedNumber = '';
    const hit = keyActions.find(([name]) => matchesPresenterKey(ev, name));
    if (!hit) return;
    if (!KEEPS_BLANK.has(hit[0])) clearBlank();
    hit[1]();
  }
  document.addEventListener('keydown', onKeyDown, { capture: true });

  /**
   * Set when a touch gesture has already been acted on, so the
   * synthetic `click` the browser emits afterwards does not advance a
   * second time — a swipe back to the previous slide would otherwise
   * immediately advance to the one it came from.
   */
  let touchHandledClick = false;

  /** What the current slide shows is what it links to: worked out per state. */
  let areaCache: {
    slide: Slide; doc: SlidesDocument; player?: AnimationPlayer; revision?: number; areas: PointerAreas;
  } | null = null;

  /** What is under a pointer; nothing on the end screen or mid-transition. */
  function under(ev: { clientX: number; clientY: number }, roughly = false): {
    link?: LinkArea;
    hover?: LinkArea;
    /** An element that plays something when it is clicked. */
    elementId?: string;
  } {
    if (state.atEndScreen || transitionRafHandle !== null) return {};
    const slide = state.slides[indexOfCurrent()];
    const rect = canvas.getBoundingClientRect();
    if (!slide || rect.width === 0) return {};
    const player = animPlayer?.hasSteps ? animPlayer : undefined;
    const revision = player?.revision;
    const same = areaCache?.slide === slide && areaCache.doc === state.doc && areaCache.player === player;
    // While something moves, a cursor may be a little late.
    const late = roughly && !!player?.isMoving && performance.now() < areasDue;
    if (!areaCache || !same || (areaCache.revision !== revision && !late)) {
      const wanted = new Set([...(animPlayer?.triggerIds ?? []), ...(media?.ids ?? [])]);
      areaCache = { slide, doc: state.doc, player, revision, areas: slidePointerAreas(slide, state.doc, player?.restingState(), wanted) };
      areasDue = performance.now() + AREAS_EVERY_MS;
    }
    const { links, hovers, elements } = areaCache.areas;
    const scale = SLIDE_WIDTH / rect.width;
    const p = { x: (ev.clientX - rect.left) * scale, y: (ev.clientY - rect.top) * scale };
    return { link: areaAt(links, p), hover: areaAt(hovers, p), elementId: areaAt(elements, p)?.id };
  }
  let areasDue = 0;

  function follow(target: SlideLinkTarget): void {
    if (target.kind === 'url') {
      // `readLink` has let only safe schemes through.
      window.open(target.url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (target.kind === 'show') {
      const returnsTo = target.returns && state.currentSlideId !== null
        ? { slideId: state.currentSlideId, position: indexOfCurrent(), show: state.show }
        : undefined;
      const before = state.show;
      if (setShow({ id: target.showId, ...(returnsTo !== undefined && { returnsTo }) })) goToFirst();
      else setShow(before);
      return;
    }
    if (target.kind === 'jump' && target.jump === 'end') {
      options.onExit();
      return;
    }
    const slideId =
      target.kind === 'slide' ? target.slideId : target.jump === 'viewed' ? viewedId : undefined;
    if (slideId !== undefined) {
      // A slide may be named that the custom show does not have.
      if (!state.slides.some((s) => s.id === slideId) && state.doc.slides.some((s) => s.id === slideId)) setShow(null);
      const named = state.slides.find((s) => s.id === slideId);
      if (named) goToSlide(named);
      return;
    }
    const at = linkedSlideIndex(target, state.slides, indexOfCurrent());
    if (state.slides[at]) goToSlide(state.slides[at], at);
  }

  /** Follow the link or play the sequence or medium under the pointer. False when there is none. */
  function act(ev: { clientX: number; clientY: number }): boolean {
    const { link, elementId } = under(ev);
    media?.playSound(link?.sound);
    if (link?.target) {
      follow(link.target);
      return true;
    }
    if (elementId === undefined) return !!link;
    if (!animPlayer?.trigger(elementId)) media?.command(elementId, 'toggle');
    startRafLoop();
    return true;
  }

  function onCanvasClick(ev: MouseEvent): void {
    if (disposed) return;
    if (touchHandledClick) {
      touchHandledClick = false;
      return;
    }
    if (state.atEndScreen) {
      options.onExit();
      return;
    }
    if (!act(ev)) nextByClick();
  }
  canvas.addEventListener('click', onCanvasClick);

  // --- touch navigation ---
  //
  // Click-to-advance works under a finger, but it is the whole of what
  // does: every way back to the previous slide is a key, so a deck
  // presented from a tablet could only ever go forwards. A swipe and a
  // left-edge tap are what every slide app on a touch screen offers,
  // and both are reachable with the device held in one hand.
  //
  // Bound to `container`, not `canvas`: at most aspect ratios the slide
  // is letterboxed, and a tap on the bar beside it is still a tap on
  // the presentation.
  let touchStart: { id: number; x: number; y: number; t: number } | null = null;
  /**
   * A second finger joined this gesture. Ignoring it is not enough: the
   * anchored finger is still tracked, so releasing it would read as a
   * tap or a swipe and change slide — turning a pinch, or any two-finger
   * rest, into navigation. The flag survives until the anchor lifts,
   * including when the second finger is the one released first.
   */
  let multiTouch = false;
  /** Where the second finger is, and what both had under them when it landed. */
  let second: { id: number; x: number; y: number } | null = null;
  let pinchFrom: { apart: number; x: number; y: number; zoom: typeof zoom } | null = null;
  /** Where the first finger is now, and the zoom when it landed. */
  let at = { x: 0, y: 0 };
  let panFrom = zoom;

  /** The two fingers' distance and midpoint, the latter from mid-screen. */
  function pinchNow(b: { x: number; y: number }) {
    return {
      apart: Math.max(1, Math.hypot(at.x - b.x, at.y - b.y)),
      x: (at.x + b.x) / 2 - window.innerWidth / 2,
      y: (at.y + b.y) / 2 - window.innerHeight / 2,
    };
  }

  function onTouchMove(e: PointerEvent): void {
    if (disposed || e.pointerType !== 'touch' || touchStart === null) return;
    if (e.pointerId === touchStart.id) at = { x: e.clientX, y: e.clientY };
    else if (e.pointerId === second?.id) second = { ...second, x: e.clientX, y: e.clientY };
    else return;
    if (second !== null && pinchFrom !== null) {
      const now = pinchNow(second);
      const from = pinchFrom.zoom;
      const scale = Math.min(MAX_ZOOM, Math.max(1, (from.scale * now.apart) / pinchFrom.apart));
      // What was between the fingers stays between them.
      const k = scale / from.scale;
      applyZoom({
        scale,
        x: now.x - (pinchFrom.x - from.x) * k,
        y: now.y - (pinchFrom.y - from.y) * k,
      });
    } else if (!multiTouch && zoom.scale > 1) {
      applyZoom({
        scale: zoom.scale,
        x: panFrom.x + at.x - touchStart.x,
        y: panFrom.y + at.y - touchStart.y,
      });
    }
  }

  /** The pinch is over as soon as either finger lifts. */
  function endPinch(): void {
    second = null;
    if (pinchFrom === null) return;
    pinchFrom = null;
    settleZoom();
  }

  /** Every finger on the glass. */
  const fingers = new Set<number>();

  function onTouchDown(e: PointerEvent): void {
    if (disposed) return;
    // Any fresh press proves the click owed by the previous one is not
    // coming, so the suppression flag can never outlive one gesture.
    // It latches otherwise, in two routine ways: a swipe travels past
    // the browser's tap slop and emits no compatibility click at all,
    // and a tap on the letterbox bar emits one on `container` rather
    // than on `canvas`, where the only reset lives. Either leaves the
    // next genuine MOUSE click swallowed on a hybrid device.
    touchHandledClick = false;
    if (e.pointerType !== 'touch') return;
    // The primary finger lands on an empty screen, whatever went unreported.
    if (e.isPrimary) fingers.clear();
    // One finger of a pinch may lift and land again while the other stays.
    const joins = fingers.size > 0;
    fingers.add(e.pointerId);
    // Ignore a second finger — a pinch is not navigation, and letting
    // it overwrite the anchor would turn the gesture into nonsense.
    if (touchStart !== null) {
      multiTouch = true;
      // The end screen has nothing to look closer at.
      if (second === null && !state.atEndScreen) {
        second = { id: e.pointerId, x: e.clientX, y: e.clientY };
        pinchFrom = { ...pinchNow(second), zoom };
      }
      return;
    }
    multiTouch = joins;
    at = { x: e.clientX, y: e.clientY };
    panFrom = zoom;
    touchStart = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
  }

  function onTouchUp(e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    if (disposed) return;
    fingers.delete(e.pointerId);
    if (second?.id === e.pointerId) endPinch();
    const start = touchStart;
    if (start === null || start.id !== e.pointerId) return;
    touchStart = null;
    endPinch();
    if (disposed) return;
    touchHandledClick = true;
    if (multiTouch) {
      multiTouch = false;
      return;
    }

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    // A drag moved the zoomed slide; only a tap goes further.
    if (zoom.scale > 1 && Math.hypot(dx, dy) >= TAP_MAX_DISTANCE_PX) return;

    if (
      Math.abs(dx) >= SWIPE_THRESHOLD_PX &&
      Math.abs(dx) > Math.abs(dy) &&
      e.timeStamp - start.t <= SWIPE_MAX_DURATION_MS
    ) {
      // Content follows the finger: swiping left brings the next slide
      // in from the right.
      if (dx < 0) next();
      else prev();
      touchControls().show();
      return;
    }
    if (
      dy >= EXIT_SWIPE_PX &&
      dy > Math.abs(dx) &&
      e.timeStamp - start.t <= SWIPE_MAX_DURATION_MS
    ) {
      options.onExit();
      return;
    }

    if (Math.hypot(dx, dy) >= TAP_MAX_DISTANCE_PX) return;

    if (state.atEndScreen) {
      options.onExit();
      return;
    }
    if (act(e)) return;
    if (e.clientY < CONTROLS_TAP_ZONE_PX) {
      const bar = touchControls();
      if (bar.shown) bar.hide();
      else bar.show();
      return;
    }
    // Tap zones. The back zone is deliberately the smaller share: going
    // forward is the gesture a presenter makes hundreds of times, and
    // it should be reachable anywhere the thumb lands.
    const rect = container.getBoundingClientRect();
    const relative =
      rect.width > 0 ? (e.clientX - rect.left) / rect.width : 1;
    if (relative < BACK_TAP_ZONE_RATIO) prev();
    else nextByClick();
  }

  function onTouchCancel(e: PointerEvent): void {
    if (e.pointerType !== 'touch' || disposed) return;
    fingers.delete(e.pointerId);
    if (second?.id === e.pointerId) endPinch();
    if (touchStart !== null && touchStart.id === e.pointerId) {
      touchStart = null;
      multiTouch = false;
      endPinch();
    }
  }

  container.addEventListener('pointerdown', onTouchDown);
  container.addEventListener('pointermove', onTouchMove);
  container.addEventListener('pointerup', onTouchUp);
  container.addEventListener('pointercancel', onTouchCancel);
  // Say how to leave before the first tap has to guess.
  if (mediaMatches('(pointer: coarse)')) touchControls().show();

  // Cursor auto-hide: any `mousemove` restores the cursor and re-arms
  // a single setTimeout. While the timer is dormant we set
  // `cursor: 'none'` directly on the container so the canvas (which
  // doesn't have its own cursor style) inherits it.
  let cursorHideTimer: ReturnType<typeof setTimeout> | null = null;
  function armCursorHide(): void {
    if (cursorHideTimer !== null) clearTimeout(cursorHideTimer);
    cursorHideTimer = setTimeout(() => {
      if (disposed) return;
      container.style.cursor = 'none';
      canvas.style.cursor = '';
    }, CURSOR_HIDE_DELAY_MS);
  }
  /** The hover link the pointer is on, `''` for none, `null` while that is unknown. */
  let hoverKey: string | null = null;
  function onMouseMove(ev: MouseEvent): void {
    if (disposed) return;
    container.style.cursor = '';
    const { link, hover, elementId } = under(ev, true);
    canvas.style.cursor = link || elementId !== undefined ? 'pointer' : '';
    armCursorHide();
    // Once each time the pointer comes over it, and not for a slide that
    // appears under a resting pointer. A web page never opens without a click.
    const key = hover && JSON.stringify([hover.target, hover.sound]);
    const entered = key !== undefined && hoverKey === '';
    hoverKey = key ?? '';
    if (!hover || !entered) return;
    media?.playSound(hover.sound);
    if (hover.target && hover.target.kind !== 'url') {
      follow(hover.target);
      hoverKey = null;
    }
  }
  container.addEventListener('mousemove', onMouseMove);
  armCursorHide();

  // Fullscreen + overlay fallback. `requestFullscreen` returns a
  // Promise that rejects on iframe-sandbox / permission-denied. We
  // discard the Promise with `void` — the side effects (entering
  // fullscreen, or applying overlay on rejection) are sufficient. The
  // optional-call handles environments that lack the API entirely.
  //
  // `mountMode` drives overlay-vs-fullscreen styling for dispose() in
  // Task 6. `enteredFullscreen` is a separate axis describing whether
  // the browser-level fullscreen bridge is armed — it only flips true
  // inside the `.then` of our own requestFullscreen, so a stray
  // `fullscreenchange` before our Promise resolves, or one triggered
  // by a sibling element exiting fullscreen, cannot misfire onExit.
  let mountMode: 'fullscreen' | 'overlay' = 'fullscreen';
  let enteredFullscreen = false;
  function applyOverlayStyles(): void {
    container.style.position = 'fixed';
    container.style.top = '0';
    container.style.left = '0';
    container.style.right = '0';
    container.style.bottom = '0';
    container.style.zIndex = String(OVERLAY_Z_INDEX);
  }
  if (container.requestFullscreen) {
    void container.requestFullscreen().then(() => {
      if (disposed) {
        // We tore down before the browser entered fullscreen. Reverse
        // it — without this, the page sits in fullscreen with no canvas,
        // no listeners, no way out except the browser's native Esc.
        document.exitFullscreen?.().catch(() => { /* already exited */ });
        return;
      }
      enteredFullscreen = true;
    }).catch(() => {
      if (disposed) return;
      mountMode = 'overlay';
      applyOverlayStyles();
    });
  } else {
    // Environment lacks the Fullscreen API entirely (some embed
    // contexts, very old browsers). Optional-chaining only protects
    // the call itself — calling `.then` on the resulting `undefined`
    // would throw TypeError. Feature-detect explicitly and skip
    // directly to overlay mode.
    mountMode = 'overlay';
    applyOverlayStyles();
  }

  // Bridge the browser's own Esc (which exits fullscreen without
  // firing our keydown handler) back to options.onExit. We gate on
  // `enteredFullscreen` so events before our own requestFullscreen
  // resolves are ignored, and on identity (`fullscreenElement ===
  // container`) so a sibling element transitioning in or out of
  // fullscreen does not exit the presenter. If our container is no
  // longer the fullscreen element — whether the user left fullscreen
  // entirely or some other element took over — the presenter is no
  // longer driving fullscreen, so exit cleanly.
  function onFullscreenChange(): void {
    if (disposed) return;
    if (!enteredFullscreen) return;
    if (document.fullscreenElement === container) return;
    enteredFullscreen = false;
    options.onExit();
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);

  function dispose(): void {
    if (disposed) return;
    disposed = true;

    // Cancel any in-flight animation RAF before cleaning up other
    // resources. The disposed flag guards in frame() and transitionFrame()
    // ensure no further ticks fire even if cancelAnimationFrame races.
    leaveSlide();
    media?.stop();
    if (repaintRafHandle !== null) {
      cancelAnimationFrame(repaintRafHandle);
      repaintRafHandle = null;
    }
    offFontsLoaded();

    // Detach the fullscreenchange listener FIRST so the
    // exitFullscreen() call below can't loop back into our handler
    // → onExit → caller dispose → infinite recursion.
    document.removeEventListener('fullscreenchange', onFullscreenChange);

    // Capture-phase listener: the options object is part of the
    // listener identity for removal. Without { capture: true } here
    // removeEventListener is a silent no-op and the listener leaks.
    document.removeEventListener('keydown', onKeyDown, { capture: true });
    canvas.removeEventListener('click', onCanvasClick);
    clearBlank();
    container.removeEventListener('pointerdown', onTouchDown);
    container.removeEventListener('pointermove', onTouchMove);
    container.removeEventListener('pointerup', onTouchUp);
    container.removeEventListener('pointercancel', onTouchCancel);
    container.removeEventListener('mousemove', onMouseMove);

    if (cursorHideTimer !== null) clearTimeout(cursorHideTimer);
    resizeObserver?.disconnect();

    // Exit fullscreen only if WE put the page there. exitFullscreen()
    // throws when not currently in fullscreen, so the identity check
    // plus try/catch guards against both browser-initiated exits and
    // dispose-after-exit races.
    if (enteredFullscreen && document.fullscreenElement === container) {
      try {
        void document.exitFullscreen();
      } catch {
        /* already exited */
      }
    }

    controls?.dispose();
    canvas.remove();
    container.style.cssText = prevCssText;
  }

  // Seed the initial paint after all closures are set up.
  // Also build the animation player for the starting slide so the first
  // next() is already wired up. The starting slide is always a real slide
  // (the empty-deck guard above ensures this).
  const startSlide = state.slides.find((s) => s.id === state.currentSlideId);
  if (startSlide) animPlayer = buildPlayerFor(startSlide);
  applyFit();
  if (startSlide) {
    playEntrySound(startSlide);
    enterSlide(startSlide);
  }

  const presenter: Presenter = {
    setDocument,
    getCurrentSlideId,
    isAtEndScreen,
    dispose,
  };

  // Internal-only handle so unit tests can exercise navigation
  // without going through DOM events. Not part of the public type;
  // not enumerable. Later tasks (input wiring, remote-change tests)
  // still want to drive navigation directly, so this stays.
  //
  // Also exposes:
  //   - `getCanvas` so tests can inspect the mounted element.
  //   - `getLastPaintKind` so tests can verify which paint branch ran
  //     without depending on jsdom's stubbed canvas pixel state.
  //   - `getResources` for Task 6's dispose teardown verification.
  Object.defineProperty(presenter, '__test', {
    enumerable: false,
    value: {
      next,
      prev,
      goToFirst,
      goToLast,
      getCanvas: () => canvas,
      getLastPaintKind: () => lastPaintKind,
      getResources: () => ({ canvas, ctx, prevCssText, resizeObserver, mountMode }),
      getAnimPlayer: () => animPlayer,
      getTransitionRafHandle: () => transitionRafHandle,
      scheduleRepaint,
      getRepaintRafHandle: () => repaintRafHandle,
    },
  });

  return presenter;
}
