import { slidesPresentMessages } from './messages';

/** How long the bar stays without a touch. */
const HIDE_DELAY_MS = 3_000;

/**
 * The slideshow's way out under a finger: a bar with Close and the slide
 * number. There is no Escape key on a phone, and every tap on the slide is
 * already spoken for, so the bar comes by itself (see `presenter.ts` for
 * when) and leaves after a few seconds.
 *
 * The bar lets presses through to the slide; only the button takes them.
 */
export class PresenterTouchControls {
  private readonly bar = document.createElement('div');
  private readonly count = document.createElement('span');
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(container: HTMLElement, onClose: () => void) {
    const { bar, count } = this;
    bar.dataset.presenterControls = '';
    // Above the B / W screen, which is z-index 1.
    bar.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:2;box-sizing:border-box;' +
      'display:flex;align-items:center;justify-content:space-between;' +
      'padding:max(8px,env(safe-area-inset-top)) max(12px,env(safe-area-inset-right)) 8px ' +
      'max(12px,env(safe-area-inset-left));pointer-events:none;' +
      'font:500 15px system-ui,sans-serif;transition:opacity 150ms';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = slidesPresentMessages().close;
    const pill =
      'display:inline-flex;align-items:center;justify-content:center;min-height:44px;' +
      'padding:0 16px;border:0;border-radius:22px;background:rgba(32,33,36,0.85);color:#fff;font:inherit;';
    close.style.cssText = `${pill}min-width:44px;cursor:pointer;touch-action:manipulation`;
    count.style.cssText = `${pill}font-variant-numeric:tabular-nums`;
    // The press must not also change the slide behind the button.
    for (const type of ['pointerdown', 'pointerup'] as const) {
      close.addEventListener(type, (e) => e.stopPropagation());
    }
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      onClose();
    });
    bar.append(close, count);
    this.hide();
    container.appendChild(bar);
  }

  get shown(): boolean {
    return this.bar.style.visibility !== 'hidden';
  }

  show(): void {
    this.bar.style.visibility = 'visible';
    this.bar.style.opacity = '1';
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.hide(), HIDE_DELAY_MS);
  }

  hide(): void {
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    // Not only transparent: an invisible button must not take a tap.
    this.bar.style.visibility = 'hidden';
    this.bar.style.opacity = '0';
  }

  /** `text` is "3 / 12", or empty where there is no slide. */
  setCount(text: string): void {
    this.count.textContent = text;
    this.count.style.visibility = text === '' ? 'hidden' : 'inherit';
  }

  dispose(): void {
    if (this.hideTimer !== null) clearTimeout(this.hideTimer);
    this.bar.remove();
  }
}
