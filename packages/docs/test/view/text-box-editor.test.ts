// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initializeTextBox } from '../../src/view/text-box-editor.js';
import { MemDocStore } from '../../src/store/memory.js';
import type { Block } from '../../src/model/types.js';
import { normalizeBlockStyle } from '../../src/model/types.js';
import { CanvasTextMeasurer } from '../../src/view/canvas-measurer.js';
import { computeLayout } from '../../src/view/layout.js';
import { computeSelectionRects } from '../../src/view/selection.js';
import { MOD } from './_mod-keys';

/**
 * Smoke tests for `initializeTextBox`. The full slides-side
 * interaction is exercised in the slides package (T4); here we just
 * confirm the factory constructs against a jsdom canvas, returns the
 * documented API surface, and tears itself down cleanly.
 */
describe('initializeTextBox', () => {
  function mount(blocks: Block[]) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const api = initializeTextBox({
      container,
      canvas,
      blocks,
      contentWidth: 400,
      contentHeight: 200,
    });
    return { container, canvas, api };
  }

  it('returns the documented API surface and does not auto-focus', () => {
    const { api } = mount([]);
    expect(typeof api.focus).toBe('function');
    expect(typeof api.blur).toBe('function');
    expect(typeof api.detach).toBe('function');
    expect(typeof api.applyStyle).toBe('function');
    expect(typeof api.clearInlineFormatting).toBe('function');
    // The factory should not have stolen focus on construction —
    // slides callers focus explicitly after the dblclick handler runs.
    expect(document.activeElement).not.toBe(document.querySelector('textarea'));
    api.detach();
  });

  it('clearInlineFormatting is a no-op when nothing is selected', () => {
    const { api } = mount([]);
    expect(() => api.clearInlineFormatting()).not.toThrow();
    api.detach();
  });

  it('accepts an onContentHeightChange option without throwing', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const onContentHeightChange = vi.fn();
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [],
      contentWidth: 400,
      contentHeight: 200,
      onContentHeightChange,
    });
    // jsdom has no 2D context, so renderNow early-returns and the
    // callback never fires here — firing is covered in the slides
    // package under test-canvas-env. We only assert construction.
    expect(typeof api.setContentHeight).toBe('function');
    api.detach();
  });

  it('applies transformLayoutBlocks to the layout blocks (not the document)', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    // transformLayoutBlocks runs inside recomputeLayout (called at
    // construction, before the ctx check), so unlike onContentHeightChange
    // it fires even in jsdom. Empty blocks avoid text measurement.
    const transform = vi.fn((blocks: Block[]) => blocks);
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [],
      contentWidth: 400,
      contentHeight: 200,
      transformLayoutBlocks: transform,
    });
    expect(transform).toHaveBeenCalled();
    const passed = transform.mock.calls[0][0];
    expect(Array.isArray(passed)).toBe(true);
    expect(passed[0]).toHaveProperty('id'); // received live document blocks
    api.detach();
  });

  it('setContentHeight exists and does not throw', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [],
      contentWidth: 400,
      contentHeight: 200,
    });
    expect(() => api.setContentHeight(120)).not.toThrow();
    api.detach();
  });

  it('seeds an empty paragraph when blocks is empty', () => {
    const { container, api } = mount([]);
    // The hidden textarea TextEditor mounts is a child of `container`.
    const textarea = container.querySelector('textarea');
    expect(textarea).not.toBeNull();
    api.detach();
  });

  it('detach() removes the hidden textarea', () => {
    const { container, api } = mount([]);
    expect(container.querySelector('textarea')).not.toBeNull();
    api.detach();
    expect(container.querySelector('textarea')).toBeNull();
  });

  it('detach() is idempotent', () => {
    const { api } = mount([]);
    api.detach();
    expect(() => api.detach()).not.toThrow();
  });

  it('emits onCommit on blur with the current store snapshot', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    let committed: Block[] | null = null;
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [],
      contentWidth: 400,
      contentHeight: 200,
      onCommit: (blocks) => { committed = blocks; },
    });
    api.focus();
    // Focus may not be granted in jsdom for every textarea. Force the
    // focus / blur path by dispatching the events directly so the
    // onFocusChange wiring inside TextEditor fires.
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    textarea.dispatchEvent(new FocusEvent('focus'));
    textarea.dispatchEvent(new FocusEvent('blur'));
    expect(committed).not.toBeNull();
    expect(Array.isArray(committed)).toBe(true);
    expect((committed as unknown as Block[]).length).toBeGreaterThan(0);
    api.detach();
  });

  it('does NOT commit when blur moves focus to a [data-text-edit-keepalive] control', () => {
    // Repro: clicking a text-formatting toolbar control (or hovering an
    // open Radix dropdown, which focuses menu items) blurs the hidden
    // textarea. In the slides text-box that blur otherwise commits +
    // detaches, dropping the user out of edit mode before the control's
    // onClick handler runs. Controls tagged keepalive must be exempt.
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    let commitCount = 0;
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [],
      contentWidth: 400,
      contentHeight: 200,
      onCommit: () => { commitCount++; },
    });
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;

    // A toolbar button carrying the keepalive marker, and a child of a
    // keepalive container (the dropdown-menu-content / menu-item case).
    const toolbarButton = document.createElement('button');
    toolbarButton.setAttribute('data-text-edit-keepalive', '');
    document.body.appendChild(toolbarButton);
    const menuContent = document.createElement('div');
    menuContent.setAttribute('data-text-edit-keepalive', '');
    const menuItem = document.createElement('div');
    menuContent.appendChild(menuItem);
    document.body.appendChild(menuContent);

    api.focus();
    textarea.dispatchEvent(new FocusEvent('focus'));
    textarea.dispatchEvent(new FocusEvent('blur', { relatedTarget: toolbarButton }));
    expect(commitCount).toBe(0);
    // Re-focus (control handlers call api.focus()) then blur into a
    // descendant of a keepalive container — still no commit.
    textarea.dispatchEvent(new FocusEvent('focus'));
    textarea.dispatchEvent(new FocusEvent('blur', { relatedTarget: menuItem }));
    expect(commitCount).toBe(0);

    // A genuine outside blur (focus to a non-keepalive element) still commits.
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    textarea.dispatchEvent(new FocusEvent('focus'));
    textarea.dispatchEvent(new FocusEvent('blur', { relatedTarget: outside }));
    expect(commitCount).toBe(1);

    api.detach();
  });

  it('detach() flushes onCommit when the editor is still focused', () => {
    // Repro: caller (e.g. React unmount) invokes detach() while the
    // textarea is the active element. Without an explicit flush,
    // textarea.remove() inside detach() fires blur synchronously, but
    // handleBlur's `if (!detached && !committedOnce)` guard short-
    // circuits because detach() already set `detached = true` →
    // in-flight text was silently dropped.
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    let committed: Block[] | null = null;
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [],
      contentWidth: 400,
      contentHeight: 200,
      onCommit: (blocks) => { committed = blocks; },
    });
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    // Drive focus so the editor's `focused` flag is true at the moment
    // detach() is called.
    api.focus();
    textarea.dispatchEvent(new FocusEvent('focus'));
    api.detach();
    expect(committed).not.toBeNull();
    expect(Array.isArray(committed)).toBe(true);
  });

  it('commit() fires onCommit after a keepalive blur skipped it', () => {
    // Focus parked on a `data-text-edit-keepalive` control: the blur
    // skips the commit, so `blur()` can no longer close the box and the
    // host needs a commit that does not depend on focus.
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const keepalive = document.createElement('button');
    keepalive.setAttribute('data-text-edit-keepalive', '');
    document.body.appendChild(keepalive);
    let commitCount = 0;
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [],
      contentWidth: 400,
      contentHeight: 200,
      onCommit: () => { commitCount++; },
    });
    api.focus();
    keepalive.focus();
    expect(commitCount).toBe(0);

    api.blur();
    expect(commitCount).toBe(0);
    api.commit();
    expect(commitCount).toBe(1);
  });

  it('detach() does not double-fire onCommit when already blurred', () => {
    // If the user blurred (saving) and the parent then detaches, the
    // detach path must NOT fire onCommit a second time — the caller's
    // store would receive two writes for one user intent.
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    let commitCount = 0;
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [],
      contentWidth: 400,
      contentHeight: 200,
      onCommit: () => { commitCount++; },
    });
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    api.focus();
    textarea.dispatchEvent(new FocusEvent('focus'));
    textarea.dispatchEvent(new FocusEvent('blur'));
    expect(commitCount).toBe(1);
    api.detach();
    expect(commitCount).toBe(1);
  });
});

/**
 * Formatting surface tests.
 *
 * The formatting methods delegate to the internal Doc / MemDocStore / Cursor /
 * Selection closures. We verify they are present, callable, and delegate
 * correctly to the underlying model. Full integration (typing + selection +
 * style round-trip) is out of scope for unit tests — the jsdom TextEditor
 * lacks a real Canvas context; we test the model-level delegation instead.
 */
describe('TextBoxEditorAPI — formatting surface', () => {
  function mount(blocks: Block[] = []) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const api = initializeTextBox({
      container,
      canvas,
      blocks,
      contentWidth: 400,
      contentHeight: 200,
    });
    return { api };
  }

  it('exposes getSelectionStyle, applyStyle, applyBlockStyle', () => {
    const { api } = mount();
    expect(typeof api.getSelectionStyle).toBe('function');
    expect(typeof api.applyStyle).toBe('function');
    expect(typeof api.applyBlockStyle).toBe('function');
    api.detach();
  });

  it('exposes getBlockType and setBlockType', () => {
    const { api } = mount();
    expect(typeof api.getBlockType).toBe('function');
    expect(typeof api.setBlockType).toBe('function');
    const bt = api.getBlockType();
    expect(bt.type).toBe('paragraph');
    // setBlockType to heading should work without throwing.
    expect(() => api.setBlockType('heading', { headingLevel: 1 })).not.toThrow();
    api.detach();
  });

  it('exposes toggleList, indent, outdent', () => {
    const { api } = mount();
    expect(typeof api.toggleList).toBe('function');
    expect(typeof api.indent).toBe('function');
    expect(typeof api.outdent).toBe('function');
    // These are no-ops when there is no selection (cursor-only on paragraph).
    expect(() => api.toggleList('unordered')).not.toThrow();
    expect(() => api.indent()).not.toThrow();
    expect(() => api.outdent()).not.toThrow();
    api.detach();
  });

  it('exposes insertLink, removeLink, getLinkAtCursor, requestLink', () => {
    const { api } = mount();
    expect(typeof api.insertLink).toBe('function');
    expect(typeof api.removeLink).toBe('function');
    expect(typeof api.getLinkAtCursor).toBe('function');
    expect(typeof api.requestLink).toBe('function');
    // removeLink / getLinkAtCursor are no-ops when there is no link.
    expect(() => api.removeLink()).not.toThrow();
    expect(api.getLinkAtCursor()).toBeUndefined();
    api.detach();
  });

  it('exposes undo and redo', () => {
    const { api } = mount();
    expect(typeof api.undo).toBe('function');
    expect(typeof api.redo).toBe('function');
    // No-ops before any edits.
    expect(() => api.undo()).not.toThrow();
    expect(() => api.redo()).not.toThrow();
    api.detach();
  });

  it('exposes onCursorMove, registers the callback, and calling it does not throw', () => {
    // jsdom does not provide a real Canvas 2D context, so renderNow exits
    // early and the callback is never fired during the normal render path.
    // This test verifies: (1) the method exists, (2) registering does not
    // throw, and (3) calling onCursorMove multiple times replaces the handler.
    const { api } = mount();
    const cb1 = vi.fn();
    const cb2 = vi.fn();
    expect(() => api.onCursorMove(cb1)).not.toThrow();
    expect(() => api.onCursorMove(cb2)).not.toThrow();
    // Neither callback should have been called yet (canvas context is null).
    expect(cb1).not.toHaveBeenCalled();
    expect(cb2).not.toHaveBeenCalled();
    api.detach();
  });

  it('setBlockType ignores document-only block types (title, subtitle, horizontal-rule)', () => {
    const { api } = mount();
    // These should silently no-op; block type stays as paragraph.
    expect(() => api.setBlockType('title')).not.toThrow();
    expect(() => api.setBlockType('subtitle')).not.toThrow();
    expect(() => api.setBlockType('horizontal-rule')).not.toThrow();
    // Block type is unchanged (paragraph after seeding an empty block).
    expect(api.getBlockType().type).toBe('paragraph');
    api.detach();
  });

  it('applyStyle returns without mutating when there is no selection', () => {
    const { api } = mount();
    // applyStyle is a no-op when there is no selection; should not throw.
    expect(() => api.applyStyle({ bold: true })).not.toThrow();
    api.detach();
  });


  it('onLinkRequest fires when requestLink is called', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const onLinkRequest = vi.fn();
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [],
      contentWidth: 400,
      contentHeight: 200,
      onLinkRequest,
    });
    api.requestLink();
    expect(onLinkRequest).toHaveBeenCalledTimes(1);
    api.detach();
  });

});

/**
 * verticalAnchor tests.
 *
 * These tests patch `HTMLCanvasElement.prototype.getContext` to return a
 * spy ctx so `renderNow` runs its full paint path (instead of
 * early-returning on `ctx === null`). This lets us verify that
 * `paintLayout` receives a non-zero `originY` for middle/bottom anchors
 * by observing the y argument of `fillText` (run text).
 *
 * jsdom does not provide OffscreenCanvas (used by CanvasTextMeasurer), so
 * we also install a minimal OffscreenCanvas stub that returns a fake
 * measureText. This matches the pattern in slides'
 * `packages/slides/src/view/canvas/test-canvas-env.ts`.
 */
describe('initializeTextBox — verticalAnchor', () => {
  // TODO: a pointer-event hit-test spec would also catch a stale
  // currentOriginY at click time. Deferred — jsdom does not return
  // meaningful getBoundingClientRect geometry for the patched canvas.

  // Saved original getContext to restore after each test.
  let _origGetContext: HTMLCanvasElement['getContext'];

  /** A narrow spy object for the 2D context. */
  interface CtxRecorder {
    fillRect: ReturnType<typeof vi.fn>;
    fillText: ReturnType<typeof vi.fn>;
    clearRect: ReturnType<typeof vi.fn>;
    setTransform: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    restore: ReturnType<typeof vi.fn>;
    scale: ReturnType<typeof vi.fn>;
    measureText: (text: string) => { width: number };
    fillStyle: string;
    strokeStyle: string;
    lineWidth: number;
    font: string;
    textAlign: CanvasTextAlign;
    textBaseline: CanvasTextBaseline;
    globalAlpha: number;
    beginPath: ReturnType<typeof vi.fn>;
    closePath: ReturnType<typeof vi.fn>;
    moveTo: ReturnType<typeof vi.fn>;
    lineTo: ReturnType<typeof vi.fn>;
    arc: ReturnType<typeof vi.fn>;
    stroke: ReturnType<typeof vi.fn>;
  }

  function makeCtxSpy(): CtxRecorder {
    return {
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      font: '10px sans-serif',
      textAlign: 'start',
      textBaseline: 'alphabetic',
      globalAlpha: 1,
      fillRect: vi.fn(),
      fillText: vi.fn(),
      clearRect: vi.fn(),
      setTransform: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      measureText: (text: string) => ({ width: text.length * 8 }),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
    };
  }

  let currentSpy: CtxRecorder;
  let _origRAF: typeof window.requestAnimationFrame;

  beforeEach(() => {
    // Install a stub OffscreenCanvas (used by CanvasTextMeasurer).
    if (!(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas) {
      class FakeOffscreenCanvas {
        constructor(public width: number, public height: number) {}
        getContext(_type: string): unknown {
          return {
            font: '10px sans-serif',
            measureText: (text: string) => ({ width: text.length * 8 }),
          };
        }
      }
      (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = FakeOffscreenCanvas;
    }

    // Patch HTMLCanvasElement.prototype.getContext to return our spy.
    currentSpy = makeCtxSpy();
    _origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function patchedGetContext(
      contextId: string,
    ): unknown {
      if (contextId === '2d') return currentSpy;
      return null;
    } as HTMLCanvasElement['getContext'];

    // Patch requestAnimationFrame to run callbacks synchronously on the
    // next microtask, so tests can flush renderNow via `await`.
    _origRAF = window.requestAnimationFrame;
    window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
      queueMicrotask(() => cb(performance.now()));
      return 0;
    };
  });

  afterEach(() => {
    // Restore original getContext and requestAnimationFrame.
    HTMLCanvasElement.prototype.getContext = _origGetContext;
    window.requestAnimationFrame = _origRAF;
  });

  function makeBlock(text: string): Block {
    return {
      id: `b${Math.random().toString(36).slice(2, 8)}`,
      type: 'paragraph',
      inlines: [{ text, style: {} }],
      style: {},
    } as Block;
  }

  /**
   * The text-box editor is what Slides and Board mount, so it carries a
   * list item's nested children the same way the docs editor does
   * (issue #1050). Lives in this describe for its canvas stubs — a
   * non-empty mount needs a working measurer.
   */
  it('indent / outdent carry a list item\'s nested children', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const listItem = (id: string, listLevel: number): Block => ({
      id,
      type: 'list-item',
      listKind: 'unordered',
      listLevel,
      inlines: [{ text: id, style: {} }],
      style: {},
    } as Block);
    const onCommit = vi.fn();
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [listItem('a', 0), listItem('b', 1)],
      contentWidth: 400,
      contentHeight: 200,
      onCommit,
    });

    // `detach` only flushes onCommit while focused.
    api.focus();
    // Cursor-only on the parent: the child goes down with it, then back up.
    api.indent();
    api.outdent();
    api.indent();
    api.detach();

    const committed = onCommit.mock.calls.at(-1)?.[0] as Block[];
    expect(committed.map((b) => b.listLevel)).toEqual([1, 2]);
  });

  /**
   * One Cmd+Z reverses the whole subtree, not the last carried child on its
   * own — the state #1050 exists to remove.
   *
   * What this *cannot* see is the `doc.batch()` wrapper itself: this editor
   * owns its `MemDocStore`, whose undo units come from the explicit
   * `snapshot()` call rather than from the batch, so the assertion holds with
   * the batch removed (verified by removing it). The batch matters to
   * `YorkieDocStore`, where each unbatched write is its own `doc.history`
   * entry; the docs editor asserts that directly with a tracing store it can
   * be constructed with, which `initializeTextBox` takes no option for. So
   * this guards the snapshot placement and the user-visible outcome only.
   *
   * It also has to *observe the indented state* before undoing. Asserting
   * only the restored `[0, 1]` re-states the input, so it passed verbatim
   * against `origin/main` — where `indent()` moves the caret's own block
   * alone, giving `[1, 1]` and undoing to the same `[0, 1]` — and would stay
   * green if `indent()` became a no-op.
   */
  it('one undo reverses the whole indented subtree', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const listItem = (id: string, listLevel: number): Block => ({
      id,
      type: 'list-item',
      listKind: 'unordered',
      listLevel,
      inlines: [{ text: id, style: {} }],
      style: {},
    } as Block);
    const onCommit = vi.fn();
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [listItem('a', 0), listItem('b', 1)],
      contentWidth: 400,
      contentHeight: 200,
      onCommit,
    });

    api.focus();
    // Cursor on the parent only: the carried child makes this `[1, 2]`, not
    // the `[1, 1]` a caret-block-only indent would produce. `blur` is how the
    // indented state is *observed* — `onCommit` fires on the focusout path,
    // not per gesture — and it leaves `docStore`'s undo stack alone.
    api.indent();
    api.blur();
    expect(
      (onCommit.mock.calls.at(-1)?.[0] as Block[]).map((b) => b.listLevel),
    ).toEqual([1, 2]);

    // One undo, not two, puts the whole subtree back.
    api.focus();
    api.undo();
    api.detach();

    const committed = onCommit.mock.calls.at(-1)?.[0] as Block[];
    expect(committed.map((b) => b.listLevel)).toEqual([0, 1]);
  });

  /**
   * The same gesture on a block that is not a list item moves its left
   * margin instead, and that branch shares the batch with the list one.
   */
  it('indent / outdent move a non-list block by its margin', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const onCommit = vi.fn();
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [makeBlock('plain text')],
      contentWidth: 400,
      contentHeight: 200,
      onCommit,
    });

    api.focus();
    api.indent();
    api.indent();
    api.outdent();
    api.detach();

    const committed = onCommit.mock.calls.at(-1)?.[0] as Block[];
    expect(committed[0].style.marginLeft).toBe(36);
    expect(committed[0].listLevel).toBeUndefined();
  });

  /**
   * With verticalAnchor absent (default 'top'), originY = 0. The text
   * baseline y must be small — near the top of the 400×200 canvas.
   */
  it('default (top-anchored) paints text near the top of the canvas', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [makeBlock('Hi')],
      contentWidth: 400,
      contentHeight: 200,
      // No verticalAnchor — defaults to top.
    });
    // renderNow is scheduled as a microtask (jsdom path); flush it.
    await new Promise<void>((r) => queueMicrotask(r));
    const calls = currentSpy.fillText.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    // For top-anchor, text baseline must be in the top half of the 200px frame.
    const ys = calls.map((c: unknown[]) => c[2] as number);
    expect(Math.max(...ys)).toBeLessThan(100);
    api.detach();
  });

  /**
   * With verticalAnchor='bottom', originY = contentHeight - layout.totalHeight
   * (clamped to 0). For a short text in a tall frame, originY is large,
   * so fillText baseline y must be in the lower part of the canvas.
   */
  it('bottom-anchored paints text near the bottom of the canvas', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [makeBlock('Hi')],
      contentWidth: 400,
      contentHeight: 200,
      verticalAnchor: 'bottom',
    });
    await new Promise<void>((r) => queueMicrotask(r));
    const calls = currentSpy.fillText.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    // For bottom-anchor in a 200px frame with ~1 line of text (~20px),
    // the baseline y should be well above 100 (near the bottom).
    const ys = calls.map((c: unknown[]) => c[2] as number);
    expect(Math.min(...ys)).toBeGreaterThan(100);
    api.detach();
  });

  /**
   * With verticalAnchor='middle', originY = (contentHeight - totalHeight) / 2.
   * For a short text in a 200px frame, the baseline y is near the center.
   */
  it('middle-anchored paints text near the vertical center of the canvas', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [makeBlock('Hi')],
      contentWidth: 400,
      contentHeight: 200,
      verticalAnchor: 'middle',
    });
    await new Promise<void>((r) => queueMicrotask(r));
    const calls = currentSpy.fillText.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    const ys = calls.map((c: unknown[]) => c[2] as number);
    const midY = Math.min(...ys);
    // Middle-anchored in a 200px frame with ~1 line of text: baseline y
    // should be in the middle area. With the 8px-per-char measureText stub
    // and a single-line "Hi" (~16px line height), the observed value is 102.
    // Band [80, 130] is tight enough to catch a 40px formula error while
    // remaining robust to minor font-metric variation in the stub.
    expect(midY).toBeGreaterThan(80);
    expect(midY).toBeLessThan(130);
    api.detach();
  });

  /**
   * On overflow the anchor relationship is preserved (PowerPoint /
   * Google Slides parity) — bottom anchor keeps the last line at the
   * frame bottom, so the first line baseline lands above the frame
   * top (negative origin). Previously the editor clamped originY to 0
   * which broke parity with the canvas renderer and the source apps.
   */
  it('preserves the bottom anchor when content overflows the frame', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 20; // Very small frame.
    container.appendChild(canvas);
    // 10 paragraphs ensures content height >> frame height.
    const blocks = Array.from({ length: 10 }, (_, i) => makeBlock(`line ${i}`));
    const api = initializeTextBox({
      container,
      canvas,
      blocks,
      contentWidth: 400,
      contentHeight: 20,
      verticalAnchor: 'bottom',
    });
    await new Promise<void>((r) => queueMicrotask(r));
    const calls = currentSpy.fillText.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    // Bottom anchor on overflow → first line baseline is well above 0.
    const firstY = calls[0][2] as number;
    expect(firstY).toBeLessThan(0);
    api.detach();
  });

  /**
   * Regression test for the getCanvasOffsetTop formula fix.
   *
   * The old formula -(pageGap + originY)*scale double-applied the anchor
   * offset: a click on a bottom-anchored title's visible text band resolved
   * to a layout-y far past the last line, sending the cursor to the wrong
   * block. The correct formula is (originY - pageGap)*scale.
   *
   * Full pointer-event hit-test verification is limited by jsdom:
   * getBoundingClientRect always returns zeros for canvas elements that have
   * not been laid out, so the `clientY - rect.top` term in TextEditor's
   * mouse handler collapses to zero and the derived py is not meaningful.
   * A proper click-path assertion would require a headless browser with real
   * layout (Playwright / Puppeteer). Instead, we verify indirectly:
   *   1. Construction with bottom-anchor doesn't throw (formula sign-error
   *      could surface as a NaN/Infinity that breaks TextEditor init).
   *   2. The exposed `currentOriginY` used in the callback reduces correctly
   *      to `-pageGap * scale` when originY = 0 (top anchor).
   *
   * If you need to assert the exact cursor position after a click, add a
   * Playwright test in packages/slides or packages/frontend instead.
   */
  // Skipped: jsdom's getBoundingClientRect always returns { top: 0, ... }
  // for canvas elements, so a click at host-y = originY*scale collapses to
  // clientY = originY*scale with no rect offset. The TextEditor math then
  // sees a stale geometry and we can't assert that a click on the visible
  // bottom-anchored text resolves to layout-y = 0.
  //
  // The formula correctness is verified algebraically in the JSDoc on
  // getCanvasOffsetTop (text-box-editor.ts) and behaviorally by the paint
  // tests above. Move this to a Playwright spec (packages/slides or
  // packages/frontend) when end-to-end harness time is available.
  it.skip('routes a click at the visible text top to layout-y = 0 for bottom anchor', () => undefined);

  /**
   * Verify the option is accepted without throwing even when the blocks
   * array is empty (uses the seeded empty paragraph internally).
   */
  describe('with reverseLines', () => {
    // 'aa bb' wraps into two lines, then a block of one: from the bottom up
    // 'aa ', 'bb', 'cc'.
    async function mountReversed() {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const canvas = document.createElement('canvas');
      canvas.width = 30;
      canvas.height = 200;
      container.appendChild(canvas);
      const blocks = [makeBlock('aa bb'), makeBlock('cc')];
      const api = initializeTextBox({
        container, canvas, blocks, contentWidth: 30, contentHeight: 200,
        verticalAnchor: 'bottom', layoutOptions: { reverseLines: true },
      });
      let at = { blockId: '', offset: -1 };
      let range: { anchor: { offset: number }; focus: { offset: number } } | null | undefined;
      api.onCursorMove((pos, sel) => { at = pos; range = sel; });
      const flush = () => new Promise((r) => setTimeout(r, 0));
      api.focus();
      await flush();
      const y = (text: string) =>
        currentSpy.fillText.mock.calls.filter((c) => (c[0] as string).trim() === text).at(-1)![2] as number;
      const click = async (px: number, py: number) => {
        container.dispatchEvent(new MouseEvent('mousedown', { clientX: px, clientY: py, bubbles: true, cancelable: true, button: 0 }));
        document.dispatchEvent(new MouseEvent('mouseup', { clientX: px, clientY: py, bubbles: true }));
        await flush();
        return at;
      };
      const press = async (key: string, init: KeyboardEventInit = {}) => {
        container.querySelector('textarea')!.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
        );
        await flush();
        return at;
      };
      return { api, blocks, y, click, press, selection: () => range };
    }

    it('stacks the lines from the bottom up', async () => {
      const { api, y } = await mountReversed();
      expect(y('aa')).toBeGreaterThan(y('bb'));
      expect(y('bb')).toBeGreaterThan(y('cc'));
      expect(y('aa')).toBeGreaterThan(150);
      api.detach();
    });

    it('puts the caret on the line that was clicked, beyond the ends too', async () => {
      const { api, blocks, y, click } = await mountReversed();
      expect(await click(0, y('cc') - 2)).toMatchObject({ blockId: blocks[1].id, offset: 0 });
      expect(await click(0, y('bb') - 2)).toMatchObject({ blockId: blocks[0].id, offset: 3 });
      expect(await click(0, y('aa') - 2)).toMatchObject({ blockId: blocks[0].id, offset: 0 });
      expect(await click(0, 5)).toMatchObject({ blockId: blocks[1].id });
      expect(await click(0, 199)).toMatchObject({ blockId: blocks[0].id, offset: 0 });
      api.detach();
    });

    it('moves down to the next line, which is above', async () => {
      const { api, blocks, y, click, press } = await mountReversed();
      await click(0, y('aa') - 2);
      expect(await press('ArrowDown')).toMatchObject({ blockId: blocks[0].id, offset: 3 });
      expect(await press('ArrowDown')).toMatchObject({ blockId: blocks[1].id, offset: 0 });
      expect(await press('ArrowDown')).toMatchObject({ blockId: blocks[1].id, offset: 2 });
      await press('ArrowUp');
      expect(await press('ArrowUp')).toMatchObject({ blockId: blocks[0].id });
      await press('ArrowUp');
      expect(await press('ArrowUp')).toMatchObject({ blockId: blocks[0].id, offset: 0 });
      api.detach();
    });

    it('highlights every selected line of a paragraph once', async () => {
      const { api, blocks } = await mountReversed();
      const { layout } = computeLayout(
        [{ ...blocks[0], inlines: [{ text: 'aa bb dd', style: {} }], style: normalizeBlockStyle({}) }],
        new CanvasTextMeasurer(), 30, undefined, undefined, undefined, undefined, { reverseLines: true },
      );
      const pages = {
        pages: [{ pageIndex: 0, width: 30, height: 200, lines: layout.blocks[0].lines.map((line, lineIndex) => ({
          blockIndex: 0, lineIndex, line, x: 0, y: layout.blocks[0].y + line.y, pageIndex: 0,
        })) }],
        pageSetup: { paperSize: { name: 'x', width: 30, height: 200 }, orientation: 'portrait' as const, margins: { top: 0, bottom: 0, left: 0, right: 0 } },
      };
      const rects = computeSelectionRects(
        { anchor: { blockId: blocks[0].id, offset: 0 }, focus: { blockId: blocks[0].id, offset: 8 } },
        pages, layout, new CanvasTextMeasurer(), 30,
      );
      expect(rects).toHaveLength(3);
      expect(new Set(rects.map((r) => r.y)).size).toBe(3);
      expect(rects.every((r) => r.width > 0)).toBe(true);
      api.detach();
    });

    it('keeps the cached lines in reading order', () => {
      const blocks = [makeBlock('aa bb')].map((b) => ({ ...b, style: normalizeBlockStyle({}) }));
      const m = new CanvasTextMeasurer();
      const opts = { reverseLines: true };
      const first = computeLayout(blocks, m, 30, undefined, undefined, undefined, undefined, opts);
      const again = computeLayout(blocks, m, 30, new Set(), first.cache, undefined, undefined, opts);
      expect(again.layout.blocks[0].lines.map((l) => l.y)).toEqual(first.layout.blocks[0].lines.map((l) => l.y));
      expect(first.layout.blocks[0].lines[0].y).toBeGreaterThan(first.layout.blocks[0].lines[1].y);
    });
  });

  it('accepts verticalAnchor without throwing when blocks is empty', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    expect(() => {
      const api = initializeTextBox({
        container,
        canvas,
        blocks: [],
        contentWidth: 400,
        contentHeight: 200,
        verticalAnchor: 'bottom',
      });
      api.detach();
    }).not.toThrow();
  });

  /**
   * Regression test for the slides FontSizePicker bug.
   *
   * Toolbar pickers (FontSizePicker, format toggles) refresh their
   * value off `onCursorMove`. A style apply doesn't move the caret or
   * selection, so `renderNow`'s dedupe key stayed the same and the
   * callback never fired. The picker's `value` then stayed pinned to
   * the pre-mutation size; the second + click re-issued the same size
   * and the user saw no further growth.
   *
   * After the fix, every style-mutating path also calls
   * `notifyStyleApplied()` so subscribers see each apply. Reuses this
   * describe's canvas shim (real-ish ctx + measureText stub) because
   * the regression requires non-empty content to acquire a real
   * selection range.
   */
  it('fires onCursorMove after applyStyle so toolbar pickers refresh (regression: slides font-size +)', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [makeBlock('hello')],
      contentWidth: 400,
      contentHeight: 200,
    });
    const cb = vi.fn();
    api.onCursorMove(cb);
    // Cmd/Ctrl+A on the textarea selects all so applyStyle has a real range.
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    api.focus();
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'a',
        ...MOD,
        bubbles: true,
        cancelable: true,
      }),
    );
    await new Promise<void>((r) => queueMicrotask(r));
    const before = cb.mock.calls.length;
    api.applyStyle({ fontSize: 12 });
    expect(cb.mock.calls.length).toBeGreaterThan(before);
    api.detach();
  });

  /**
   * Collapsed-caret font-size stepping (issue #343). `applyStyleImpl`
   * no-ops without a selection, so the step stages the clamped size on
   * the pending style instead; the summary merges pending so the toolbar
   * reflects it immediately, and repeated steps accumulate off the
   * staged value rather than re-reading the base run. Uses this
   * describe's canvas shim so `initializeTextBox` can lay out real text.
   */
  it('stepSelectionFontSize at a collapsed caret stages the stepped size (issue #343)', () => {
    // `clamp` is test-local (mirroring the frontend FONT_SIZE_MIN/MAX
    // values) — this package has no dependency on the frontend catalog.
    const clamp = (n: number) => Math.max(1, Math.min(400, Math.round(n)));
    const block: Block = {
      id: 'b1',
      type: 'paragraph',
      inlines: [{ text: 'abc', style: { fontSize: 11 } }],
      style: {},
    } as Block;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [block],
      contentWidth: 400,
      contentHeight: 200,
    });
    // Collapsed caret (no selection): the summary merges the staged
    // pending size, so the toolbar sees the stepped value immediately.
    api.stepSelectionFontSize(1, clamp);
    expect(api.getRangeStyleSummary().fontSize).toBe(12);
    // A second step accumulates off the staged value, not the base run.
    api.stepSelectionFontSize(1, clamp);
    expect(api.getRangeStyleSummary().fontSize).toBe(13);
    api.detach();
  });

  /**
   * `TextEditor.insertText()` — slides' type-to-edit entry, which forwards
   * the printable key that opened the text-box — is the programmatic twin of
   * typing, and it replaces a selection the same way: delete N blocks, then
   * write. That is the #1045 shape, so it carries the same `withUndoUnit`,
   * and the unit has to be observable from a host that never touches a
   * keyboard.
   *
   * Pinned at the `DocStore.batch()` seam rather than on `MemDocStore`'s undo
   * stack, because that stack cannot tell the two apart: `deleteSelection()`
   * batches itself and `insertText()` snapshots before opening its unit, so
   * this store answers one undo either way. The store that *does* lose data
   * without the outer unit is `YorkieDocStore` (one undo unit per
   * `doc.update()`, capped at 50 entries), and what makes the two agree is
   * that every write of the action lands inside ONE outermost batch. So that
   * is what is asserted here — plus the round-trip, so the unit is not
   * vacuously empty.
   */
  function textOf(blocks: Block[]): string[] {
    return blocks.map((b) => b.inlines.map((i) => i.text).join(''));
  }

  function mountForInsertText(blocks: Block[]) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    let committed: Block[] = [];
    const api = initializeTextBox({
      container,
      canvas,
      blocks,
      contentWidth: 400,
      contentHeight: 200,
      onCommit: (next) => {
        committed = next;
      },
    });
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    api.focus();
    // Cmd/Ctrl+A, with the platform's modifier.
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'a',
        ...MOD,
        bubbles: true,
        cancelable: true,
      }),
    );
    // `detach()` flushes a final `onCommit` while focused, which is how the
    // resulting blocks are read back out of the internal store.
    return { api, read: (): string[] => (api.detach(), textOf(committed)) };
  }

  /**
   * Count outermost `batch()` calls, and any write that escapes one. A write
   * seen at depth 0 is a write that would be its own undo unit on
   * `YorkieDocStore`.
   */
  function watchBatches(): {
    outermost: () => number;
    writesOutsideABatch: () => number;
    restore: () => void;
  } {
    const proto = MemDocStore.prototype;
    const realBatch = proto.batch;
    const writeNames = [
      'insertText', 'deleteText', 'deleteBlock', 'deleteBlockByIndex',
      'mergeBlock', 'updateBlock', 'splitBlock', 'insertBlock', 'insertBlockAfter',
      // The block-level writers the indent / outdent / list-toggle loops use,
      // one call per selected block.
      'setBlockType', 'applyBlockStyle',
    ] as const;
    const reals = new Map<string, unknown>();
    let depth = 0;
    let outermost = 0;
    let escaped = 0;
    proto.batch = function patchedBatch(fn: () => void): void {
      if (depth === 0) outermost++;
      depth++;
      try {
        realBatch.call(this, fn);
      } finally {
        depth--;
      }
    };
    for (const name of writeNames) {
      const real = proto[name] as (...args: unknown[]) => unknown;
      reals.set(name, real);
      (proto as unknown as Record<string, unknown>)[name] = function patchedWrite(
        this: MemDocStore,
        ...args: unknown[]
      ) {
        if (depth === 0) escaped++;
        return real.apply(this, args);
      };
    }
    return {
      outermost: () => outermost,
      writesOutsideABatch: () => escaped,
      restore: () => {
        proto.batch = realBatch;
        for (const [name, real] of reals) {
          (proto as unknown as Record<string, unknown>)[name] = real;
        }
      },
    };
  }

  it('insertText over a multi-block selection is one undo unit', () => {
    const mounted = mountForInsertText([makeBlock('alpha'), makeBlock('beta')]);
    const watch = watchBatches();
    try {
      mounted.api.insertText('X');
      // The delete and the insert share ONE outermost batch — that is the
      // unit. Without it the delete would batch alone and the insert would
      // be a second write, i.e. a second `doc.update()` on the Yorkie store.
      expect(watch.outermost()).toBe(1);
      expect(watch.writesOutsideABatch()).toBe(0);
    } finally {
      watch.restore();
    }
    // And one undo returns the whole replaced body.
    mounted.api.undo();
    expect(mounted.read()).toEqual(['alpha', 'beta']);
  });

  it('insertText really writes what it was given', () => {
    const mounted = mountForInsertText([makeBlock('alpha'), makeBlock('beta')]);
    mounted.api.insertText('X');
    // The unit is not vacuously empty — the undo above had something to undo.
    expect(mounted.read()).toEqual(['X']);
  });

  /**
   * The block-level trio (`indent` / `outdent` / `toggleList`) is the third
   * copy of the logic `TextEditor` and `editor.ts`'s `EditorAPI` also carry,
   * and it writes once per selected block through the same
   * `forEachBlockInSelection` loop. Measured at the batch seam rather than on
   * `MemDocStore`'s undo stack for the reason stated above: this store answers
   * one undo either way, and what makes the three copies agree — and what
   * would bound the cost on a capped Yorkie stack — is that every write lands
   * inside ONE outermost batch.
   */
  function mountForBlockOps(blocks: Block[]) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    let committed: Block[] = [];
    const api = initializeTextBox({
      container,
      canvas,
      blocks,
      contentWidth: 400,
      contentHeight: 200,
      onCommit: (next) => {
        committed = next;
      },
    });
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    api.focus();
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'a',
        ...MOD,
        bubbles: true,
        cancelable: true,
      }),
    );
    const press = (init: KeyboardEventInit): void => {
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { ...MOD, bubbles: true, cancelable: true, ...init }),
      );
    };
    return { api, press, read: (): Block[] => (api.detach(), committed) };
  }

  function listBlock(text: string): Block {
    return { ...makeBlock(text), type: 'list-item', listKind: 'unordered', listLevel: 1 };
  }

  for (const op of ['indent', 'outdent', 'toggleList'] as const) {
    it(`${op} over a multi-block selection is one undo unit`, () => {
      const mounted = mountForBlockOps([listBlock('alpha'), listBlock('beta')]);
      const watch = watchBatches();
      try {
        if (op === 'toggleList') mounted.api.toggleList('ordered');
        else mounted.api[op]();
        expect(watch.outermost()).toBe(1);
        expect(watch.writesOutsideABatch()).toBe(0);
      } finally {
        watch.restore();
      }
    });
  }

  /**
   * The block-type commands share `model/block-commands.ts` with the docs
   * editor, so in a text box (what Slides and Board mount) the toolbar's
   * `setBlockType` / `applyBlockStyle` and the `TextEditor` chords give the
   * same answer for the same selection: every selected block, one unit.
   */
  function headingBlock(text: string, headingLevel: 1 | 2): Block {
    return { ...makeBlock(text), type: 'heading', headingLevel };
  }
  const kinds = (blocks: Block[]): string[] =>
    blocks.map((b) =>
      b.type === 'heading' ? `h${b.headingLevel}` : b.type === 'list-item' ? `${b.listKind}` : b.type,
    );

  it('setBlockType heads every selected block in one undo unit', () => {
    const mounted = mountForBlockOps([makeBlock('alpha'), makeBlock('beta')]);
    const watch = watchBatches();
    try {
      mounted.api.setBlockType('heading', { headingLevel: 2 });
      expect(watch.outermost()).toBe(1);
      expect(watch.writesOutsideABatch()).toBe(0);
    } finally {
      watch.restore();
    }
    expect(kinds(mounted.read())).toEqual(['h2', 'h2']);
  });

  it('setBlockType is undone in one step', () => {
    const mounted = mountForBlockOps([makeBlock('alpha'), headingBlock('beta', 1)]);
    mounted.api.setBlockType('heading', { headingLevel: 2 });
    mounted.api.undo();
    expect(kinds(mounted.read())).toEqual(['paragraph', 'h1']);
  });

  it('applyBlockStyle aligns every selected block in one undo unit', () => {
    const mounted = mountForBlockOps([makeBlock('alpha'), makeBlock('beta')]);
    const watch = watchBatches();
    try {
      mounted.api.applyBlockStyle({ alignment: 'center' });
      expect(watch.outermost()).toBe(1);
      expect(watch.writesOutsideABatch()).toBe(0);
    } finally {
      watch.restore();
    }
    expect(mounted.read().map((b) => b.style.alignment)).toEqual(['center', 'center']);
  });

  it('Mod+Shift+E and Mod+Shift+8 act on every selected block in one unit each', () => {
    const mounted = mountForBlockOps([makeBlock('alpha'), makeBlock('beta')]);
    const watch = watchBatches();
    try {
      mounted.press({ key: 'E', code: 'KeyE', shiftKey: true });
      mounted.press({ key: '*', code: 'Digit8', shiftKey: true });
      expect(watch.outermost()).toBe(2);
      expect(watch.writesOutsideABatch()).toBe(0);
    } finally {
      watch.restore();
    }
    const blocks = mounted.read();
    expect(blocks.map((b) => b.style.alignment)).toEqual(['center', 'center']);
    expect(kinds(blocks)).toEqual(['unordered', 'unordered']);
  });

  it('Mod+Alt+2 heads a mixed selection, and toggles off only when all are Heading 2', () => {
    const mixed = mountForBlockOps([headingBlock('alpha', 2), makeBlock('beta')]);
    const watch = watchBatches();
    try {
      mixed.press({ key: '2', code: 'Digit2', altKey: true });
      expect(watch.outermost()).toBe(1);
      expect(watch.writesOutsideABatch()).toBe(0);
    } finally {
      watch.restore();
    }
    expect(kinds(mixed.read())).toEqual(['h2', 'h2']);

    const all = mountForBlockOps([headingBlock('alpha', 2), headingBlock('beta', 2)]);
    all.press({ key: '2', code: 'Digit2', altKey: true });
    expect(kinds(all.read())).toEqual(['paragraph', 'paragraph']);
  });

  it('indent really moves every selected block', () => {
    const mounted = mountForBlockOps([listBlock('alpha'), listBlock('beta')]);
    mounted.api.indent();
    // Not a vacuously empty unit: both blocks moved a level in.
    expect(mounted.read().map((b) => b.listLevel)).toEqual([2, 2]);
  });
});

/**
 * The text-box formatting reads report the *effective* style — the block's
 * named-style inline defaults (`resolveStyleInline`) layered under each run's
 * explicit style — so the toolbar answers with what the renderer paints.
 *
 * This matters for every editor built on `initializeTextBox`: the docs text
 * box and the slides shape / text-box / table-cell editors. `heading-6`'s
 * built-in definition supplies `italic: true` (plus `fontSize: 11` and
 * `color: '#666666'`), so a heading-6 run carrying no explicit `italic` is
 * painted italic. Reading raw run style answered "not italic", the Italic
 * toggle then applied italic — a permanent visual no-op — while the keyboard
 * path, which layers the same defaults, removed it: the issue #715 shape,
 * one caret apart.
 */
describe('initializeTextBox — named-style defaults in the style reads', () => {
  let _origGetContext: HTMLCanvasElement['getContext'];
  let _origRAF: typeof window.requestAnimationFrame;

  beforeEach(() => {
    const ctx = new Proxy({}, {
      get(_t, prop) {
        if (prop === 'measureText') {
          return (text: string) => ({
            width: typeof text === 'string' ? text.length * 6 : 0,
            actualBoundingBoxAscent: 8,
            actualBoundingBoxDescent: 2,
          });
        }
        if (prop === 'canvas') return null;
        if (prop === 'font') return '12px sans-serif';
        return () => {};
      },
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    _origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function patched(id: string): unknown {
      return id === '2d' ? ctx : null;
    } as HTMLCanvasElement['getContext'];
    _origRAF = window.requestAnimationFrame;
    window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
      queueMicrotask(() => cb(performance.now()));
      return 0;
    };
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = _origGetContext;
    window.requestAnimationFrame = _origRAF;
    document.body.innerHTML = '';
  });

  /** One heading-6 block whose single run carries `style`. */
  function mountHeading6(style: Record<string, unknown> = {}) {
    const block = {
      id: 'h6',
      type: 'heading',
      headingLevel: 6,
      inlines: [{ text: 'abc', style }],
      style: {},
    } as unknown as Block;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const api = initializeTextBox({
      container,
      canvas,
      blocks: [block],
      contentWidth: 400,
      contentHeight: 200,
    });
    return { api, container };
  }

  /** Cmd/Ctrl+A on the hidden textarea — the only way in to a real range. */
  async function selectAll(container: HTMLElement, api: { focus(): void }) {
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    api.focus();
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'a', ...MOD, bubbles: true, cancelable: true,
      }),
    );
    await new Promise<void>((r) => queueMicrotask(r));
  }

  it('reports a range as italic when only the named style supplies it', async () => {
    const { api, container } = mountHeading6();
    await selectAll(container, api);
    expect(api.getRangeStyleSummary().italic).toBe(true);
    expect(api.getRangeStyleSummary().fontSize).toBe(11);
    expect(api.getRangeStyleSummary().color).toBe('#666666');
    api.detach();
  });

  it('lets an explicit run style win over the named-style default', async () => {
    const { api, container } = mountHeading6({ italic: false, fontSize: 20 });
    await selectAll(container, api);
    expect(api.getRangeStyleSummary().italic).toBe(false);
    expect(api.getRangeStyleSummary().fontSize).toBe(20);
    api.detach();
  });

  it('reports the same value at a collapsed caret as over the range', () => {
    // The caret branch used to return raw `inline.style`, so it disagreed
    // with the range branch — and with the keyboard — for this very block.
    const { api } = mountHeading6();
    expect(api.getRangeStyleSummary().italic).toBe(true);
    expect(api.getSelectionStyle().italic).toBe(true);
    api.detach();
  });

  /**
   * The collapsed-caret half of the same rule, which the range test above
   * cannot reach (it selects all first). The branch reads the size it steps
   * from the *effective* style but stages a *raw* base, and heading-3 tells
   * the two apart: it supplies `fontSize: 14` (so a raw read would step the
   * 11pt fallback to 12) and `color: '#434343'` (which must not be baked into
   * the run the next keystroke writes, or the run stops tracking the style
   * when it is redefined).
   */
  it('steps a collapsed caret from the named-style size and stages a raw base', async () => {
    const clamp = (n: number) => Math.max(1, Math.min(400, Math.round(n)));
    const block = {
      id: 'h3',
      type: 'heading',
      headingLevel: 3,
      inlines: [{ text: 'abc', style: {} }],
      style: {},
    } as unknown as Block;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const committed: Block[][] = [];
    const api = initializeTextBox({
      container, canvas, blocks: [block], contentWidth: 400, contentHeight: 200,
      onCommit: (blocks) => committed.push(blocks),
    });

    // No selectAll — the caret stays collapsed at the start of the run.
    api.stepSelectionFontSize(1, clamp);
    expect(api.getRangeStyleSummary().fontSize).toBe(15);

    // Type, so the staged pending style is written into a real run.
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    api.focus();
    textarea.value = 'X';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    api.detach();

    const blocks = committed.at(-1);
    expect(blocks).toBeDefined();
    const typed = blocks![0].inlines.find((inline) => inline.text.includes('X'));
    expect(typed).toBeDefined();
    // The stepped value is written explicitly...
    expect(typed!.style.fontSize).toBe(15);
    // ...but nothing heading-3 merely supplies is.
    expect(typed!.style.color).toBeUndefined();
    expect(typed!.style.italic).toBeUndefined();
  });

  it('steps the font size from the named-style default, not the 11pt fallback', async () => {
    const clamp = (n: number) => Math.max(1, Math.min(400, Math.round(n)));
    // heading-1 supplies fontSize 20; the run carries none.
    const block = {
      id: 'h1',
      type: 'heading',
      headingLevel: 1,
      inlines: [{ text: 'abc', style: {} }],
      style: {},
    } as unknown as Block;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    container.appendChild(canvas);
    const api = initializeTextBox({
      container, canvas, blocks: [block], contentWidth: 400, contentHeight: 200,
    });
    await selectAll(container, api);
    api.stepSelectionFontSize(1, clamp);
    expect(api.getRangeStyleSummary().fontSize).toBe(21);
    api.detach();
  });

  describe('a host that zooms', () => {
    /** A context that records its scale and text calls; jsdom has none. */
    function mountPainted(opts: Partial<Parameters<typeof initializeTextBox>[0]> = {}) {
      const calls: Array<[string, ...unknown[]]> = [];
      const ctx = new Proxy({} as Record<string, unknown>, {
        get: (target, key: string) =>
          key in target
            ? target[key]
            : (...args: unknown[]) => {
                calls.push([key, ...args]);
                return key === 'measureText' ? { width: String(args[0]).length * 8 } : undefined;
              },
        set: (target, key: string, value) => {
          target[key] = value;
          return true;
        },
      });
      const container = document.createElement('div');
      document.body.appendChild(container);
      const canvas = document.createElement('canvas');
      canvas.getContext = (() => ctx) as never;
      container.appendChild(canvas);
      const api = initializeTextBox({
        container,
        canvas,
        blocks: [{ id: 'b', type: 'paragraph', inlines: [{ text: 'abc', style: {} }], style: {} } as unknown as Block],
        contentWidth: 400,
        contentHeight: 200,
        dpr: 1,
        scale: 1,
        ...opts,
      });
      return { api, calls };
    }

    it('setScale repaints at the new scale before it returns', () => {
      const { api, calls } = mountPainted();
      calls.length = 0;
      api.setScale(0.5, 3);
      expect(calls).toContainEqual(['scale', 3, 3]);
      expect(calls.some(([name]) => name === 'fillText')).toBe(true);
      api.detach();
    });

    it('getCaretRect is in logical pixels, whatever the scale', () => {
      const { api } = mountPainted();
      const before = api.getCaretRect();
      expect(before).toBeDefined();
      expect(before!.y).toBeGreaterThanOrEqual(0);
      expect(before!.y + before!.height).toBeLessThan(100);
      api.setScale(0.25, 0.25);
      expect(api.getCaretRect()).toEqual(before);
      api.detach();
    });

    it('getCaretRect includes the vertical anchor', () => {
      const top = mountPainted();
      const bottom = mountPainted({ verticalAnchor: 'bottom' });
      expect(bottom.api.getCaretRect()!.y).toBeGreaterThan(top.api.getCaretRect()!.y + 100);
      top.api.detach();
      bottom.api.detach();
    });
  });
});
