import { Theme } from './theme.js';

export type SelectionEdge = 'start' | 'end';

/** One end of the selection, in container content px. */
export interface EdgePoint {
  x: number;
  y: number;
  height: number;
}

/** Hit area, in CSS px: the smallest a fingertip reliably lands on. */
const HIT = 44;
const KNOB = 12;
/** How far the hit area reaches into the selected text from its edge. */
const INSET = 8;

/**
 * The two draggable ends of a touch selection. DOM elements over the canvas
 * rather than paint: they need `touch-action: none` so a drag on one does not
 * scroll, while a drag anywhere else still does. They sit in the scrolled
 * content, so native scrolling carries them along with the text.
 */
export class TouchSelectionHandles {
  /** Clips the hit areas, which would otherwise widen the scroll range. */
  private layer = document.createElement('div');
  private handles: [HTMLElement, HTMLElement];
  private dragged: HTMLElement | null = null;
  /** From the finger to the middle of the text line it is moving. */
  private grab = { x: 0, y: 0 };

  constructor(
    container: HTMLElement,
    private host: {
      /** Starts a drag; the client point of that end, or null to refuse. */
      begin(edge: SelectionEdge): { x: number; y: number } | null;
      move(clientX: number, clientY: number): void;
      end(clientX: number, clientY: number): void;
    },
  ) {
    this.layer.style.cssText =
      'position:absolute;left:0;top:0;overflow:hidden;pointer-events:none;z-index:1;display:none;';
    this.handles = [this.createHandle(), this.createHandle()];
    this.layer.append(...this.handles);
    container.appendChild(this.layer);
  }

  /**
   * Place both handles, or hide them. `focus` is the end a drag is moving:
   * once it crosses the other one, the finger holds the opposite end.
   */
  update(
    edges: { start: EdgePoint; end: EdgePoint } | null,
    size: { width: number; height: number },
    focus: SelectionEdge,
  ): void {
    if (!edges) {
      this.layer.style.display = 'none';
      return;
    }
    this.layer.style.display = '';
    this.layer.style.width = `${size.width}px`;
    this.layer.style.height = `${size.height}px`;
    const other: SelectionEdge = focus === 'start' ? 'end' : 'start';
    for (const el of this.handles) {
      const edge = this.dragged
        ? (el === this.dragged ? focus : other)
        : (el === this.handles[0] ? 'start' : 'end');
      this.place(el, edge, edges[edge], size.width);
    }
  }

  dispose(): void {
    this.layer.remove();
  }

  private createHandle(): HTMLElement {
    const el = document.createElement('div');
    el.dataset.role = 'selection-handle';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText =
      `position:absolute;width:${HIT}px;touch-action:none;pointer-events:auto;`;
    const stem = document.createElement('div');
    stem.style.cssText = 'position:absolute;width:2px;';
    const knob = document.createElement('div');
    knob.style.cssText =
      `position:absolute;width:${KNOB}px;height:${KNOB}px;border-radius:50%;`;
    el.append(stem, knob);

    // The editor reads a touch here as a press on the text.
    el.addEventListener('touchstart', (e) => {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    el.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      e.preventDefault();
    });
    el.addEventListener('pointerdown', (e) => {
      if (this.dragged) return;
      const at = this.host.begin(el.dataset.edge as SelectionEdge);
      if (!at) return;
      this.dragged = el;
      this.grab = { x: at.x - e.clientX, y: at.y - e.clientY };
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (this.dragged !== el) return;
      this.host.move(e.clientX + this.grab.x, e.clientY + this.grab.y);
    });
    const end = (e: PointerEvent) => {
      if (this.dragged !== el) return;
      this.dragged = null;
      this.host.end(e.clientX, e.clientY);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    return el;
  }

  /** The start's knob is above its line and the end's below, as on iOS. */
  private place(el: HTMLElement, edge: SelectionEdge, at: EdgePoint, width: number): void {
    const start = edge === 'start';
    el.dataset.edge = edge;
    const height = Math.max(HIT, at.height + KNOB * 2);
    const left = Math.min(
      Math.max(0, start ? at.x - HIT + INSET : at.x - INSET),
      Math.max(0, width - HIT),
    );
    const top = start ? at.y + at.height - height : at.y;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.height = `${height}px`;
    const [stem, knob] = el.children as unknown as [HTMLElement, HTMLElement];
    stem.style.background = knob.style.background = Theme.objectSelectionColor;
    stem.style.left = `${at.x - left - 1}px`;
    stem.style.top = `${at.y - top}px`;
    stem.style.height = `${at.height}px`;
    knob.style.left = `${at.x - left - KNOB / 2}px`;
    knob.style.top = `${start ? at.y - top - KNOB + 2 : at.y - top + at.height - 2}px`;
  }
}
