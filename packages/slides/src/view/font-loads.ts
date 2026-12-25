import { clearMeasureCache } from '@wafflebase/docs';
import { clearFontBitmaps } from './canvas/pixel-cache';

/**
 * Run `repaint` with fresh text widths and bitmaps whenever web fonts finish loading.
 * Returns the teardown.
 *
 * Text widths are cached by (font, text) without the font's load state, so
 * what was laid out in a fallback face stays that way until the cache drops.
 *
 * Safari fires `loading` but never `loadingdone` (measured on iOS 27), so every
 * load seen starting is also followed through `document.fonts.ready`, which the
 * browser replaces for each new load. The check waits a microtask
 * because surfaces subscribe before their first paint, and it is that paint
 * which asks for the faces. Where both signals arrive the surface repaints
 * twice, which is harmless.
 */
export function onFontsLoaded(repaint: () => void): () => void {
  const fonts = typeof document === 'undefined' ? undefined : document.fonts;
  if (!fonts?.addEventListener) return () => {};
  let stopped = false;
  let following: Promise<unknown> | undefined;

  const settle = (): void => {
    if (stopped) return;
    clearMeasureCache();
    clearFontBitmaps();
    repaint();
  };
  const follow = (): void => {
    if (stopped || fonts.status !== 'loading' || fonts.ready === following) return;
    const ready = fonts.ready;
    following = ready;
    void ready.then(settle, () => {});
  };

  fonts.addEventListener('loadingdone', settle);
  fonts.addEventListener('loading', follow);
  queueMicrotask(follow);
  return () => {
    stopped = true;
    fonts.removeEventListener('loadingdone', settle);
    fonts.removeEventListener('loading', follow);
  };
}
