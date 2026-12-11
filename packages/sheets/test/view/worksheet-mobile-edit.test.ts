// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Worksheet } from '../../src/view/worksheet';

/**
 * A foldable phone crosses the phone breakpoint on every fold, so the host
 * flips the phone-only chrome on a live engine with `setMobileMode` and sets
 * or clears the mobile edit callback, rather than remounting the grid.
 */
type MobileInternals = {
  hideFormulaBar: boolean;
  hideAutofillHandle: boolean;
  showMobileHandles: boolean;
  sheet: unknown;
  formulaBar: { getContainer(): HTMLDivElement };
  gridContainer: { getContainer(): HTMLDivElement };
  handleDblClick(e: MouseEvent): void;
  handleDblClickAt(x: number, y: number): void;
  finishEditing(): Promise<boolean>;
  focusGrid(): void;
  render(): void;
  primeCellInputForSelection(preventFocus?: boolean): void;
  cleanup(): void;
};

describe('Worksheet mobile mode', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    vi.unstubAllGlobals();
  });

  const internals = (ws: Worksheet) => ws as unknown as MobileInternals;

  it('shows and hides the formula bar above the grid', async () => {
    const ws = new Worksheet(container, 'light', false, true, true, true);
    const w = internals(ws);
    const bar = w.formulaBar.getContainer();
    const grid = w.gridContainer.getContainer();
    expect(container.contains(bar)).toBe(false);
    expect(grid.style.height).toBe('100%');

    await ws.setMobileMode(false);

    expect(container.contains(bar)).toBe(true);
    // The bar sits above the grid, as a desktop mount lays it out.
    expect(bar.nextSibling).toBe(grid);
    expect(grid.style.height).not.toBe('100%');
    expect(w.hideFormulaBar).toBe(false);
    expect(w.hideAutofillHandle).toBe(false);
    expect(w.showMobileHandles).toBe(false);

    await ws.setMobileMode(true);

    expect(container.contains(bar)).toBe(false);
    expect(grid.style.height).toBe('100%');
    expect(w.hideAutofillHandle).toBe(true);
    expect(w.showMobileHandles).toBe(true);

    w.cleanup();
  });

  it('commits an edit in progress and re-primes for the new mode', async () => {
    const ws = new Worksheet(container, 'light', false);
    const w = internals(ws);
    w.sheet = {};
    const order: string[] = [];
    vi.spyOn(w, 'finishEditing').mockImplementation(async () => {
      order.push('finish');
      return true;
    });
    vi.spyOn(w, 'focusGrid').mockImplementation(() => order.push('focus'));
    vi.spyOn(w, 'render').mockImplementation(() => order.push('render'));
    vi.spyOn(w, 'primeCellInputForSelection').mockImplementation(() =>
      order.push('prime'),
    );

    await ws.setMobileMode(true);
    expect(order).toEqual(['finish', 'focus', 'render', 'prime']);

    // Already in that mode: nothing to commit, nothing to repaint.
    order.length = 0;
    await ws.setMobileMode(true);
    expect(order).toEqual([]);

    w.sheet = undefined;
    w.cleanup();
  });

  it('settles on the last mode asked for when a fold overlaps calls', async () => {
    const ws = new Worksheet(container, 'light', false);
    const w = internals(ws);
    w.sheet = {};
    // A slow commit: the second and third resize land while it is pending.
    let release!: () => void;
    const finish = vi.spyOn(w, 'finishEditing').mockImplementation(
      () => new Promise<boolean>((resolve) => (release = () => resolve(true))),
    );
    vi.spyOn(w, 'focusGrid').mockImplementation(() => {});
    vi.spyOn(w, 'render').mockImplementation(() => {});
    vi.spyOn(w, 'primeCellInputForSelection').mockImplementation(() => {});

    const calls = [
      ws.setMobileMode(true),
      ws.setMobileMode(false),
      ws.setMobileMode(true),
    ];
    await vi.waitFor(() => expect(finish).toHaveBeenCalled());
    release();
    await Promise.all(calls);

    expect(w.hideFormulaBar).toBe(true);
    expect(w.hideAutofillHandle).toBe(true);
    expect(w.showMobileHandles).toBe(true);
    expect(container.contains(w.formulaBar.getContainer())).toBe(false);

    w.sheet = undefined;
    w.cleanup();
  });

  it('re-primes the input when overlapping calls end on the start mode', async () => {
    const ws = new Worksheet(container, 'light', false);
    const w = internals(ws);
    w.sheet = {};
    let release!: () => void;
    const finish = vi.spyOn(w, 'finishEditing').mockImplementation(
      () => new Promise<boolean>((resolve) => (release = () => resolve(true))),
    );
    const focusGrid = vi.spyOn(w, 'focusGrid').mockImplementation(() => {});
    vi.spyOn(w, 'render').mockImplementation(() => {});
    const prime = vi
      .spyOn(w, 'primeCellInputForSelection')
      .mockImplementation(() => {});

    // Desktop → phone → desktop while the first commit is pending.
    const toPhone = ws.setMobileMode(true);
    await vi.waitFor(() => expect(finish).toHaveBeenCalled());
    const toDesktop = ws.setMobileMode(false);
    release();
    await Promise.all([toPhone, toDesktop]);

    expect(w.hideFormulaBar).toBe(false);
    expect(focusGrid).toHaveBeenCalledTimes(1);
    // `focusGrid` hid the primed input; it must come back.
    expect(prime).toHaveBeenCalledTimes(1);
    expect(prime).toHaveBeenCalledWith(false);

    w.sheet = undefined;
    w.cleanup();
  });

  it('keeps focus on a control outside the sheet across a mode change', async () => {
    const ws = new Worksheet(container, 'light', false, true, true, true);
    const w = internals(ws);
    w.sheet = {};
    vi.spyOn(w, 'finishEditing').mockResolvedValue(true);
    vi.spyOn(w, 'focusGrid').mockImplementation(() => {});
    vi.spyOn(w, 'render').mockImplementation(() => {});
    const prime = vi
      .spyOn(w, 'primeCellInputForSelection')
      .mockImplementation(() => {});

    // A FindBar-like query field outside the sheet holds focus on unfold.
    const query = document.createElement('input');
    document.body.appendChild(query);
    query.focus();
    expect(document.activeElement).toBe(query);

    await ws.setMobileMode(false);
    expect(prime).toHaveBeenLastCalledWith(true);

    // With nothing else focused, desktop takes focus so typing edits.
    query.blur();
    await ws.setMobileMode(true);
    await ws.setMobileMode(false);
    expect(prime).toHaveBeenLastCalledWith(false);

    query.remove();
    w.sheet = undefined;
    w.cleanup();
  });

  it('routes double-click to the inline editor once the callback clears', () => {
    const ws = new Worksheet(container, 'light', false, true, true, true);
    const w = internals(ws);
    const dblClickAt = vi
      .spyOn(w, 'handleDblClickAt')
      .mockImplementation(() => {});
    const event = () =>
      ({ preventDefault: vi.fn(), offsetX: 5, offsetY: 7 }) as unknown as MouseEvent;

    ws.setMobileEditCallback(() => {});
    w.handleDblClick(event());
    expect(dblClickAt).not.toHaveBeenCalled();

    ws.setMobileEditCallback(null);
    w.handleDblClick(event());
    expect(dblClickAt).toHaveBeenCalledWith(5, 7);

    w.cleanup();
  });
});
