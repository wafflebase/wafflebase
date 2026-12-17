import {
  type SlidesStore,
  type Viewport,
  type Point,
  type Slide,
  type SlidesDocument,
  renderThumbnail,
} from '@wafflebase/slides';
import { palette } from '@wafflebase/core/tokens';
import {
  sceneBounds, fitScene, miniToWorld, worldToMini, viewportRectInMini, clipToMini, type MiniFit,
} from './minimap-geometry';
import { PHONE_MEDIA_QUERY } from '@/lib/breakpoints';
import { BOARD_OVERLAY_ATTR } from './fit-insets';
import { boardMessages } from "./messages";

const MINI_W = 200;
const MINI_H = 150;
const PAD = 80; // world-px breathing room around the scene bounds
const VIEWPORT_STROKE = 1.5;

/*
 * Surfaces come from the app tokens (index.css / @wafflebase/core tokens.css)
 * so the overlay follows light and dark with the rest of the chrome. The
 * fallbacks only matter where tokens.css is absent (unit tests, a bare host).
 * The border colour is a longhand because jsdom rejects a whole cssText
 * whose `border` shorthand carries a var().
 */
const TOGGLE_CSS = [
  'display:inline-flex', 'align-items:center', 'justify-content:center', 'gap:4px',
  // The same floating-control surface as the Download button and the tool
  // dock (`bg-background text-foreground border rounded-lg shadow-md`), so
  // the controls over the plane read as one family. 32px tall like the
  // Download button; coarse pointers get 44px below.
  'min-height:32px', 'box-sizing:border-box',
  'font:500 12px/16px var(--font-body, system-ui, sans-serif)',
  'padding:0 8px 0 10px', 'border-radius:var(--radius, 4.8px)',
  'background:var(--background, oklch(1 0 0))', 'color:var(--foreground, oklch(0.141 0.005 285.823))',
  'border:1px solid', 'border-color:var(--border, oklch(0.92 0.004 286.32))',
  'box-shadow:0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  'cursor:pointer',
].join(';');

const PANEL_CSS = [
  `width:${MINI_W}px`, `height:${MINI_H}px`,
  // The app's reset makes everything border-box, which would fit the 1px
  // border INSIDE the 200×150 box and crop the canvas's last 2px on each
  // axis — and with them the bottom and right edges of the viewport frame.
  'box-sizing:content-box',
  'border-radius:var(--radius, 4.8px)', 'overflow:hidden',
  'background:var(--card, oklch(1 0 0))',
  'border:1px solid', 'border-color:var(--border, oklch(0.92 0.004 286.32))',
  'box-shadow:0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
].join(';');

/*
 * A fingertip target for the toggle. Inline styles cannot carry the
 * `pointer: coarse` media query, so the mount decides once and passes it in.
 */
const TOGGLE_COARSE_CSS = ['min-height:44px', 'min-width:44px', 'padding:0 12px 0 14px'].join(';');

/*
 * The viewport rectangle is a selection-like frame over the scene, so it is
 * drawn in the ring color: syrup in light, bright syrup in dark — the same
 * stops `--ring` resolves to (packages/core/src/tokens/semantic.ts). Canvas
 * takes the palette hex directly (DESIGN.md, the Canvas Hex Rule).
 */
export function viewportStrokeColor(theme: 'light' | 'dark'): string {
  return theme === 'dark' ? palette.syrupBright : palette.syrup;
}

/**
 * Whether the minimap starts open. On a phone the 200×150 panel covers about
 * a quarter of the screen and sits over content the user came to see, so a
 * narrow viewport or a coarse primary pointer starts it collapsed; the Map
 * toggle still opens it. Falls back to open where `matchMedia` is missing
 * (jsdom, SSR), which is the desktop default.
 */
export function defaultMinimapVisible(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return true;
  return !window.matchMedia(`${PHONE_MEDIA_QUERY}, (pointer: coarse)`).matches;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Tabler `chevron-down` at its 16px / stroke-2 size, in the toggle text
 * colour. One direction in both states: it marks the toggle as a disclosure,
 * and `aria-expanded` plus the panel itself say which way it is. Switching to
 * a right chevron while collapsed (the old drawing) made the same control
 * look like two different ones on desktop, where it starts open, and on a
 * phone, where it starts closed.
 */
function chevron(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({
    width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', 'stroke-width': '2',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  })) svg.setAttribute(k, v);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M6 9l6 6l6 -6');
  svg.appendChild(path);
  return svg;
}

export interface BoardMinimapDeps {
  store: SlidesStore;
  getHostSize: () => { w: number; h: number };
  onNavigate: (worldCenter: Point) => void;
  dpr: number;
  initialVisible?: boolean;
  /** Grow the toggle to a 44px touch target. */
  coarsePointer?: boolean;
  /** Current resolved theme, read at each paint. Defaults to light. */
  getTheme?: () => 'light' | 'dark';
  /**
   * The plane colour the scene is drawn on. The panel is a miniature of
   * the plane, so when the host pins its plane (board-plane.ts) the panel
   * has to match it, or a light-themed scene sits on a dark card. Defaults
   * to the theme's `--card`.
   */
  planeBackground?: string;
  /**
   * Host paint pass over the scene, in world coordinates at minimap scale
   * `zoom` (the board covers hidden sections here).
   */
  paintAfterElements?: (ctx: CanvasRenderingContext2D, slide: Slide, zoom: number) => void;
}

export interface BoardMinimap {
  element: HTMLElement;
  repaintScene(): void;
  repaintViewport(vp: Viewport): void;
  /**
   * Collaborators as coloured dots at their world positions (peer
   * cursors v2). A dot outside the scene bounds is pinned to the panel
   * edge, so a peer working off the map still shows which way they are.
   */
  setPeers(dots: readonly MinimapPeerDot[]): void;
  /** Match the panel to the plane when the host's plane colour changes. */
  setPlaneBackground(color: string): void;
  dispose(): void;
}

export interface MinimapPeerDot {
  x: number;
  y: number;
  color: string;
}

const PEER_DOT_RADIUS = 3.5;

/**
 * Bottom-right minimap overlay for the board. Vanilla DOM (mounted by
 * board-view alongside the main canvas). Scene snapshot via
 * `renderThumbnail` with a fitted viewport (no slide-rect background);
 * viewport rectangle + drag-to-pan via the pure minimap geometry.
 */
export function createBoardMinimap(deps: BoardMinimapDeps): BoardMinimap {
  const { store, getHostSize, onNavigate, dpr } = deps;
  const getTheme = deps.getTheme ?? (() => 'light' as const);
  let visible = deps.initialVisible ?? true;

  const root = document.createElement('div');
  root.style.cssText = [
    'position:absolute', 'right:12px', 'bottom:12px', 'z-index:5',
    'display:flex', 'flex-direction:column', 'align-items:flex-end', 'gap:4px',
  ].join(';');
  // A fit keeps content out from under it (see `fit-insets.ts`).
  root.setAttribute(BOARD_OVERLAY_ATTR, '');

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.setAttribute('aria-label', boardMessages().toggleMinimap);
  toggle.style.cssText = deps.coarsePointer
    ? `${TOGGLE_CSS};${TOGGLE_COARSE_CSS}`
    : TOGGLE_CSS;

  const panel = document.createElement('div');
  panel.style.cssText = PANEL_CSS;
  if (deps.planeBackground) panel.style.background = deps.planeBackground;

  const canvas = document.createElement('canvas');
  // Chrome, not content: it sits inside the board container, so without this
  // the template gallery's capture would composite a picture-in-picture of the
  // minimap into the bottom-right of every board thumbnail
  // (packages/frontend/src/lib/thumbnail-capture.ts).
  canvas.dataset.canvasChrome = 'true';
  canvas.width = Math.round(MINI_W * dpr);
  canvas.height = Math.round(MINI_H * dpr);
  canvas.style.width = `${MINI_W}px`;
  canvas.style.height = `${MINI_H}px`;
  canvas.style.display = 'block';
  canvas.style.cursor = 'pointer';
  panel.appendChild(canvas);

  root.appendChild(toggle);
  root.appendChild(panel);

  const ctx = canvas.getContext('2d');
  // Offscreen cache of the last scene paint so repaintViewport (called
  // every pan/zoom frame) blits instead of re-reading the whole store.
  const snapshot = document.createElement('canvas');
  snapshot.width = canvas.width;
  snapshot.height = canvas.height;
  const snapCtx = snapshot.getContext('2d');

  let lastFit: MiniFit | null = null;
  let lastVp: Viewport = { panX: 0, panY: 0, zoom: 1 };
  let peerDots: readonly MinimapPeerDot[] = [];
  // Set in dispose(); guards the async `onAssetLoad` repaint path (and the
  // rAF callback) from touching torn-down canvas/store state after teardown.
  let disposed = false;

  const applyVisibility = () => {
    panel.style.display = visible ? 'block' : 'none';
    toggle.replaceChildren(document.createTextNode(boardMessages().minimap), chevron());
    toggle.setAttribute('aria-expanded', String(visible));
  };

  const paintScene = () => {
    if (disposed || !snapCtx) return;
    const doc = store.read() as SlidesDocument;
    const slide = doc.slides[0] as Slide;
    const frames = slide.elements.map((e) => e.frame);
    snapCtx.setTransform(1, 0, 0, 1, 0, 0);
    snapCtx.clearRect(0, 0, snapshot.width, snapshot.height);
    const bounds = sceneBounds(frames, PAD);
    if (!bounds) {
      lastFit = null;
      blit();
      return;
    }
    const fit = fitScene(bounds, { w: MINI_W, h: MINI_H });
    lastFit = fit;
    renderThumbnail(snapCtx, slide, doc, {
      hostWidth: MINI_W,
      hostHeight: MINI_H,
      dpr,
      viewport: { zoom: fit.scale, panX: fit.offsetX, panY: fit.offsetY },
      cull: false,
      paintAfterElements: deps.paintAfterElements
        ? (c, s) => deps.paintAfterElements!(c, s, fit.scale)
        : undefined,
    }, () => scheduleScene());
    blit();
  };

  const blit = () => {
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(snapshot, 0, 0);
    // viewport rectangle (device px)
    if (lastFit) {
      // Clipped to the panel (half the stroke width in), so a viewport
      // larger than the scene frames the panel instead of drawing its
      // edges off-canvas.
      const r = clipToMini(
        viewportRectInMini(lastVp, getHostSize(), lastFit),
        { w: MINI_W, h: MINI_H },
        VIEWPORT_STROKE / 2,
      );
      if (r) {
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.strokeStyle = viewportStrokeColor(getTheme());
        ctx.lineWidth = VIEWPORT_STROKE;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.restore();
      }
      if (peerDots.length > 0) {
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#fff';
        const m = PEER_DOT_RADIUS + 1;
        for (const dot of peerDots) {
          const p = worldToMini(lastFit, dot);
          const x = Math.min(Math.max(p.x, m), MINI_W - m);
          const y = Math.min(Math.max(p.y, m), MINI_H - m);
          ctx.beginPath();
          ctx.arc(x, y, PEER_DOT_RADIUS, 0, Math.PI * 2);
          ctx.fillStyle = dot.color;
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  };

  // rAF-coalesced scene repaint.
  let sceneRaf = 0;
  const scheduleScene = () => {
    // `renderThumbnail` registers this as its `onAssetLoad`, and the global
    // image cache fires those callbacks after the initial paint — possibly
    // after `dispose()` has torn down the canvas/store. Bail once disposed so
    // a late image load can't schedule a paint against a detached context.
    if (disposed || sceneRaf) return;
    sceneRaf = requestAnimationFrame(() => {
      sceneRaf = 0;
      paintScene();
    });
  };

  // --- drag-to-navigate ---
  let dragging = false;
  const navigateFromEvent = (e: PointerEvent) => {
    if (!lastFit) return;
    const rect = canvas.getBoundingClientRect();
    const world = miniToWorld(lastFit, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    onNavigate(world);
  };
  const onPointerDown = (e: PointerEvent) => {
    dragging = true;
    // `setPointerCapture` can throw (e.g. InvalidPointerId); guard it like
    // the `releasePointerCapture` below so a throw can't escape the handler
    // and strand `dragging = true` without capture.
    try { canvas.setPointerCapture(e.pointerId); } catch { /* noop */ }
    navigateFromEvent(e);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (dragging) navigateFromEvent(e);
  };
  const onPointerUp = (e: PointerEvent) => {
    dragging = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* noop */ }
  };
  const onToggle = () => {
    visible = !visible;
    applyVisibility();
    if (visible) scheduleScene();
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  toggle.addEventListener('click', onToggle);

  applyVisibility();

  return {
    element: root,
    repaintScene: () => { if (visible) scheduleScene(); },
    repaintViewport: (vp: Viewport) => {
      lastVp = vp;
      if (visible) blit();
    },
    setPeers: (dots: readonly MinimapPeerDot[]) => {
      peerDots = dots;
      if (visible) blit();
    },
    setPlaneBackground: (color: string) => {
      panel.style.background = color;
    },
    dispose: () => {
      disposed = true;
      if (sceneRaf) cancelAnimationFrame(sceneRaf);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      toggle.removeEventListener('click', onToggle);
      root.remove();
    },
  };
}
