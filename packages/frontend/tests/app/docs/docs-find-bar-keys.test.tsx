import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { useRef } from 'react';
import { isMac } from '@wafflebase/core/keymap';
import { DocsFindBar } from '@/app/docs/docs-find-bar';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { EditorAPI } from '@wafflebase/docs';

/**
 * The find chords pressed inside the bar's inputs never reach the editor's
 * keymap, so the bar answers them itself instead of letting the browser's
 * own find open.
 */

const MOD = isMac ? { metaKey: true } : { ctrlKey: true };

function makeEditor(): EditorAPI {
  return {
    getDoc: vi.fn(() => ({ searchText: vi.fn(() => []), batch: vi.fn() })),
    getStore: vi.fn(() => ({ snapshot: vi.fn() })),
    setSearchMatches: vi.fn(),
    clearSearchMatches: vi.fn(),
    focus: vi.fn(),
  } as unknown as EditorAPI;
}

function Wrapper({ onShowReplace }: { onShowReplace: () => void }) {
  const containerRef = useRef<HTMLDivElement>(null);
  return (
    <TooltipProvider>
      <div ref={containerRef} />
      <DocsFindBar
        editor={makeEditor()}
        showReplace={false}
        onShowReplace={onShowReplace}
        onClose={vi.fn()}
        containerRef={containerRef}
      />
    </TooltipProvider>
  );
}

describe('DocsFindBar chords', () => {
  it('keeps Mod+F in the bar', () => {
    const onShowReplace = vi.fn();
    render(<Wrapper onShowReplace={onShowReplace} />);
    const input = screen.getByLabelText('Find');
    const notCancelled = fireEvent.keyDown(input, { key: 'f', code: 'KeyF', ...MOD });
    expect(notCancelled).toBe(false);
    expect(onShowReplace).not.toHaveBeenCalled();
  });

  it('opens the replace row on the platform find & replace chord', () => {
    const onShowReplace = vi.fn();
    render(<Wrapper onShowReplace={onShowReplace} />);
    const input = screen.getByLabelText('Find');
    fireEvent.keyDown(input, {
      key: 'h',
      code: 'KeyH',
      ...MOD,
      shiftKey: isMac,
    });
    expect(onShowReplace).toHaveBeenCalledTimes(1);
  });
});

/** An editor whose document has two matches for any query. */
function makeSearchableEditor() {
  const setSearchMatches = vi.fn();
  const editor = {
    getDoc: vi.fn(() => ({
      searchText: vi.fn(() => [
        { blockId: 'b1', startOffset: 0, endOffset: 1 },
        { blockId: 'b1', startOffset: 2, endOffset: 3 },
      ]),
      batch: vi.fn(),
    })),
    getStore: vi.fn(() => ({ snapshot: vi.fn() })),
    setSearchMatches,
    clearSearchMatches: vi.fn(),
    focus: vi.fn(),
  } as unknown as EditorAPI;
  /** The active index the bar last painted. */
  const active = () => setSearchMatches.mock.calls.at(-1)?.[1];
  return { editor, active };
}

function SearchWrapper({
  editor,
  onClose = vi.fn(),
  stepRef,
}: {
  editor: EditorAPI;
  onClose?: () => void;
  stepRef?: { current: ((direction: 1 | -1) => void) | null };
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  return (
    <TooltipProvider>
      <div ref={containerRef} />
      <DocsFindBar
        editor={editor}
        showReplace={false}
        onClose={onClose}
        containerRef={containerRef}
        stepRef={stepRef}
      />
    </TooltipProvider>
  );
}

describe('DocsFindBar find next / previous', () => {
  it('steps matches on Mod+G / Mod+Shift+G in the bar', () => {
    const { editor, active } = makeSearchableEditor();
    render(<SearchWrapper editor={editor} />);
    const input = screen.getByLabelText('Find');
    fireEvent.change(input, { target: { value: 'a' } });
    expect(active()).toBe(0);
    expect(fireEvent.keyDown(input, { key: 'g', code: 'KeyG', ...MOD })).toBe(false);
    expect(active()).toBe(1);
    fireEvent.keyDown(input, { key: 'G', code: 'KeyG', ...MOD, shiftKey: true });
    expect(active()).toBe(0);
  });

  it('lets the host step matches through stepRef', () => {
    const { editor, active } = makeSearchableEditor();
    const stepRef: { current: ((direction: 1 | -1) => void) | null } = { current: null };
    const { unmount } = render(<SearchWrapper editor={editor} stepRef={stepRef} />);
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'a' } });
    act(() => stepRef.current?.(1));
    expect(active()).toBe(1);
    act(() => stepRef.current?.(-1));
    expect(active()).toBe(0);
    unmount();
    expect(stepRef.current).toBeNull();
  });
});

describe('DocsFindBar IME guard', () => {
  it('leaves Enter and Escape that end an IME composition alone', () => {
    const { editor, active } = makeSearchableEditor();
    const onClose = vi.fn();
    render(<SearchWrapper editor={editor} onClose={onClose} />);
    const input = screen.getByLabelText('Find');
    fireEvent.change(input, { target: { value: 'a' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(active()).toBe(0);
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(active()).toBe(1);
  });
});
