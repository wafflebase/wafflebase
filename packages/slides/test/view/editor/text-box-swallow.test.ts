// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';
import type { Block } from '@wafflebase/docs';
import { isMac } from '@wafflebase/core/keymap';
import { mountSlidesTextBox } from '../../../src/view/editor/text-box-editor';

function para(id: string, text: string): Block {
  return { id, type: 'paragraph', inlines: [{ text, style: {} }], style: {} } as Block;
}

const mod = isMac ? { metaKey: true } : { ctrlKey: true };

function press(
  target: HTMLElement,
  key: string,
  code: string,
  extra: KeyboardEventInit = {},
): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', {
    key,
    code,
    bubbles: true,
    cancelable: true,
    ...extra,
  });
  target.dispatchEvent(ev);
  return ev;
}

describe('mountSlidesTextBox swallowed docs chords', () => {
  let overlay: HTMLDivElement;

  beforeEach(() => {
    document.body.innerHTML = '';
    overlay = document.createElement('div');
    document.body.appendChild(overlay);
  });

  function mount() {
    let committed: Block[] = [];
    const tb = mountSlidesTextBox({
      overlay,
      frame: { x: 0, y: 0, w: 400, h: 300, rotation: 0 },
      scale: 1,
      blocks: [para('p1', 'hello')],
      onCommit: (b) => {
        committed = b;
      },
      onCancel: () => {},
    });
    tb.focus();
    const textarea = tb.container.querySelector('textarea') as HTMLTextAreaElement;
    return { tb, textarea, committed: () => committed };
  }

  it('Mod+Enter does not insert a docs page break', () => {
    const { tb, textarea, committed } = mount();
    press(textarea, 'Enter', 'Enter', mod);
    tb.commit();
    expect(committed().map((b) => b.type)).not.toContain('page-break');
    expect(committed()).toHaveLength(1);
    tb.detach();
  });

  it('Mod+Shift+X does not apply strikethrough', () => {
    const { tb, textarea, committed } = mount();
    press(textarea, 'a', 'KeyA', mod);
    press(textarea, 'X', 'KeyX', { ...mod, shiftKey: true });
    tb.commit();
    const runs = committed()[0].inlines;
    expect(runs.some((r) => r.style.strikethrough)).toBe(false);
    tb.detach();
  });

  it('Mod+F falls through to the browser find (not prevented)', () => {
    const { tb, textarea } = mount();
    const ev = press(textarea, 'f', 'KeyF', mod);
    expect(ev.defaultPrevented).toBe(false);
    tb.detach();
  });

  it('find-and-replace falls through to the browser (not prevented)', () => {
    const { tb, textarea } = mount();
    const ev = isMac
      ? press(textarea, 'H', 'KeyH', { ...mod, shiftKey: true })
      : press(textarea, 'h', 'KeyH', mod);
    expect(ev.defaultPrevented).toBe(false);
    tb.detach();
  });
});
