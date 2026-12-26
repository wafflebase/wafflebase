import { textEditRevealDelta, type SlidesEditor } from "@wafflebase/slides";
import type { ZoomController } from "@/app/shared/zoom/zoom-controller";
import { getKeyboardInset, subscribeKeyboardInset } from "@/lib/keyboard-viewport";

/** A caret shorter than this on screen is text too small to type into. */
const MIN_CARET_PX = 18;
/** Filling the width with a box stops once its text is this tall. */
const COMFORTABLE_CARET_PX = 32;
/** Space kept around the text box, and either side of one that fills the width. */
const MARGIN_PX = 16;

/**
 * The zoom to type at. Never below `rest`, the scale before the keyboard took
 * its share of the view: at Fit the slide would shrink with it, on a phone to
 * a few lines of illegible text.
 */
export function typingZoom({
  rest,
  boxWidth,
  caretHeight,
  viewWidth,
  fillWidth,
}: {
  rest: number;
  /** Slide units. */
  boxWidth: number;
  caretHeight: number;
  /** CSS px. */
  viewWidth: number;
  /** A phone: bring the box up to the width of the screen. */
  fillWidth: boolean;
}): number {
  const legible = caretHeight > 0 ? MIN_CARET_PX / caretHeight : 0;
  const fill =
    fillWidth && boxWidth > 0 && caretHeight > 0
      ? Math.min((viewWidth - MARGIN_PX * 2) / boxWidth, COMFORTABLE_CARET_PX / caretHeight)
      : 0;
  return Math.max(rest, legible, fill);
}

export interface TypingViewOptions {
  editor: SlidesEditor;
  controller: ZoomController;
  /** Scrolls the slide; its box ends where the keyboard starts. */
  scroller: HTMLElement;
  fillWidth?: boolean;
  /** The keyboard came up over a text box, or that edit ended. */
  onTyping?(typing: boolean): void;
}

/**
 * Keeps the text box being edited, and its caret, in view above the software
 * keyboard: zooms to a legible scale when the keyboard comes up, scrolls after
 * the caret, and puts the zoom and scroll back when the edit ends. Nothing
 * happens without a software keyboard. Returns a detach function.
 */
export function attachTypingView({
  editor,
  controller,
  scroller,
  fillWidth = false,
  onTyping,
}: TypingViewOptions): () => void {
  let saved: { zoom: number; left: number; top: number } | null = null;
  let offCaret: (() => void) | null = null;
  // The scale while no keyboard is up. By the time a second text box opens
  // under a keyboard that stayed, Fit has already shrunk.
  let rest = controller.effective();

  const reveal = () => {
    const rects = saved && editor.getTextEditRects();
    if (!rects) return;
    const { dx, dy } = textEditRevealDelta(rects, scroller.getBoundingClientRect(), MARGIN_PX);
    if (dx !== 0) scroller.scrollLeft -= dx;
    if (dy !== 0) scroller.scrollTop -= dy;
  };

  const begin = () => {
    if (saved) return;
    const textBox = editor.getActiveTextEditor();
    const rects = editor.getTextEditRects();
    if (!textBox || !rects) return;
    const scale = controller.effective();
    const caret = rects.caret ?? rects.box;
    saved = { zoom: controller.get(), left: scroller.scrollLeft, top: scroller.scrollTop };
    onTyping?.(true);
    controller.set(
      typingZoom({
        rest,
        boxWidth: (rects.box.right - rects.box.left) / scale,
        caretHeight: (caret.bottom - caret.top) / scale,
        viewWidth: scroller.clientWidth,
        fillWidth,
      }),
      "program",
    );
    offCaret = textBox.onCursorMove(reveal);
    reveal();
  };

  const end = () => {
    if (!saved) return;
    const { zoom, left, top } = saved;
    saved = null;
    offCaret?.();
    offCaret = null;
    controller.set(zoom, "program");
    scroller.scrollLeft = left;
    scroller.scrollTop = top;
    onTyping?.(false);
  };

  const update = () => {
    // The keyboard can leave a text box open, and come back to it.
    if (editor.isTextEditing() && getKeyboardInset() > 0) begin();
    else end();
  };
  const offs = [
    // A host that relayouts on a zoom runs first: it subscribed before this.
    controller.subscribe(() => {
      if (!saved && getKeyboardInset() === 0) rest = controller.effective();
    }),
    editor.onTextEditingChange(update),
    subscribeKeyboardInset(update),
  ];
  // The scroller takes its keyboard height after the keyboard is announced.
  const resize = new ResizeObserver(reveal);
  resize.observe(scroller);
  return () => {
    resize.disconnect();
    for (const off of offs) off();
    end();
  };
}
