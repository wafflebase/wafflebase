// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SLIDES_LAYOUT_OPTIONS } from '@wafflebase/docs';
import type { AutofitMode, Frame } from '../../src/model/element';

// Capture the options the wrapper passes to docs `initializeTextBox` so we
// can assert which autofit hooks get wired per mode. `vi.hoisted` makes the
// spy available to the hoisted `vi.mock` factory below.
const { initSpy } = vi.hoisted(() => ({ initSpy: vi.fn() }));

vi.mock('@wafflebase/docs', async (importActual) => {
  const actual = await importActual<typeof import('@wafflebase/docs')>();
  return {
    ...actual,
    // Record opts, return a no-op API (the wrapper only stores it and
    // delegates lazily; nothing is invoked during mount).
    initializeTextBox: (opts: unknown) => {
      initSpy(opts);
      return new Proxy({}, { get: () => () => undefined });
    },
  };
});

// Import AFTER the mock so the wrapper binds the mocked initializeTextBox.
import { mountSlidesTextBox } from '../../src/view/editor/text-box-editor';

type InitOpts = {
  transformLayoutBlocks?: (blocks: unknown[]) => unknown[];
  onContentHeightChange?: unknown;
  layoutOptions?: unknown;
};

function mountWith(
  autofit: AutofitMode | undefined,
  outerOnContentHeightChange?: (h: number) => void,
  autofitLimit?: () => number,
): InitOpts {
  initSpy.mockClear();
  const overlay = document.createElement('div');
  document.body.appendChild(overlay);
  const frame: Frame = { x: 0, y: 0, w: 200, h: 100, rotation: 0 };
  mountSlidesTextBox({
    overlay,
    frame,
    scale: 1,
    blocks: [],
    onCommit: () => {},
    onCancel: () => {},
    autofit,
    autofitLimit,
    onContentHeightChange: outerOnContentHeightChange,
  });
  return initSpy.mock.calls[0][0] as InitOpts;
}

describe('mountSlidesTextBox autofit hook gating', () => {
  beforeEach(() => initSpy.mockClear());

  it('lays out with the options the committed canvas uses', () => {
    expect(mountWith('grow').layoutOptions).toBe(SLIDES_LAYOUT_OPTIONS);
  });

  const expectUnscaled = (opts: InitOpts) => {
    const blocks = [{ id: 'b', type: 'paragraph', inlines: [{ text: 'a', style: { fontSize: 20 } }], style: {} }];
    expect(opts.transformLayoutBlocks!(blocks)).toBe(blocks);
  };

  it("'shrink' wires transformLayoutBlocks and NOT onContentHeightChange", () => {
    const opts = mountWith('shrink');
    expect(typeof opts.transformLayoutBlocks).toBe('function');
    expect(opts.onContentHeightChange).toBeUndefined();
  });

  it("'shrink' leaves text at its limit unscaled, like the committed canvas", () => {
    expectUnscaled(mountWith('shrink', undefined, () => 1));
  });

  it("'grow' wires onContentHeightChange and does not scale the blocks", () => {
    const opts = mountWith('grow');
    expect(typeof opts.onContentHeightChange).toBe('function');
    expectUnscaled(opts);
  });

  it("absent autofit behaves like grow (auto-grow, no font scale)", () => {
    const opts = mountWith(undefined);
    expect(typeof opts.onContentHeightChange).toBe('function');
    expectUnscaled(opts);
  });

  it("'none' wires onContentHeightChange (to grow the editing surface) but does not scale the blocks", () => {
    const opts = mountWith('none');
    expect(typeof opts.onContentHeightChange).toBe('function');
    expectUnscaled(opts);
  });

  it("'grow' propagates the new height to the outer onContentHeightChange callback", () => {
    const outer = vi.fn();
    const opts = mountWith('grow', outer);
    (opts.onContentHeightChange as (h: number) => void)(123);
    expect(outer).toHaveBeenCalledWith(123);
  });

  it("'none' does NOT propagate the new height — the editing surface grows but frame.h stays put", () => {
    const outer = vi.fn();
    const opts = mountWith('none', outer);
    (opts.onContentHeightChange as (h: number) => void)(123);
    expect(outer).not.toHaveBeenCalled();
  });
});

describe('room for the descenders of tight lines', () => {
  const canvasHeight = (style: object, autofit: AutofitMode, editedSize?: number, fontBaseline?: boolean) => {
    initSpy.mockClear();
    const overlay = document.createElement('div');
    const editor = mountSlidesTextBox({
      overlay,
      frame: { x: 0, y: 0, w: 200, h: 100, rotation: 0 },
      scale: 1,
      blocks: [{ id: 'b', type: 'paragraph', inlines: [{ text: 'gyp', style: { fontSize: 75 } }], style } as never],
      onCommit: () => {},
      onCancel: () => {},
      autofit,
      fontBaseline,
    });
    expect(editor).toBeDefined();
    const box = overlay.querySelector<HTMLElement>('.wfb-slides-text-box-editor')!;
    const canvas = overlay.querySelector('canvas')!;
    const mounted = canvas.style.height;
    const opts = initSpy.mock.calls[0][0] as InitOpts;
    if (editedSize) {
      opts.transformLayoutBlocks!([
        { id: 'b', type: 'paragraph', inlines: [{ text: 'gyp', style: { fontSize: editedSize } }], style },
      ]);
    }
    (opts.onContentHeightChange as ((h: number) => void) | undefined)?.(120);
    return [mounted, canvas.style.height, box.style.height];
  };

  it('makes the canvas, not the box, taller than the text', () => {
    // 100 px text at 0.84: the baseline is at 82 and descenders end at 107.
    expect(canvasHeight({ lineHeight: 0.84, tightLines: true }, 'grow')).toEqual(['123px', '143px', '120px']);
  });

  it('follows the font size as it is edited', () => {
    expect(canvasHeight({ lineHeight: 0.84, tightLines: true }, 'grow', 150)).toEqual(['123px', '166px', '120px']);
  });

  it('keeps a canvas when the stored line height is unusable', () => {
    for (const lineHeight of [undefined, NaN]) {
      expect(canvasHeight({ lineHeight, tightLines: true }, 'grow')).toEqual(['100px', '120px', '120px']);
    }
  });

  it('gives it above the text when that is where tight lines are cut', () => {
    // The baseline is at 84 - 25; an accented capital starts 41 px over the box.
    expect(canvasHeight({ lineHeight: 0.84, tightLines: true }, 'grow', undefined, true)).toEqual(['141px', '161px', '120px']);
    expect(initSpy.mock.calls[0][0]).toMatchObject({ paintOriginY: 41, layoutOptions: { fontBaseline: true } });
    expect(canvasHeight({ lineHeight: 1.8 }, 'grow', undefined, true)).toEqual(['100px', '120px', '120px']);
  });

  it('leaves every other box as it was', () => {
    expect(canvasHeight({ lineHeight: 0.84, lineHeightPt: 60, tightLines: true }, 'grow')).toEqual(['100px', '120px', '120px']);
    expect(canvasHeight({ lineHeight: 0.84 }, 'grow')).toEqual(['100px', '120px', '120px']);
    expect(canvasHeight({ lineHeight: 0.84, tightLines: true }, 'shrink')).toEqual(['100px', '100px', '100px']);
  });
});
