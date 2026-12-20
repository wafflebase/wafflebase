import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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
