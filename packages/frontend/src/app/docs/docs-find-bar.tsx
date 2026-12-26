import { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import type { EditorAPI } from "@wafflebase/docs";
import { FindReplaceState, docsKeyCombos } from "@wafflebase/docs";
import { isImeKeyEvent, matchesAny } from "@wafflebase/core/keymap";
import {
  IconChevronUp,
  IconChevronDown,
  IconX,
  IconLetterCase,
  IconRegex,
} from "@tabler/icons-react";
import { Toggle } from "@/components/ui/toggle";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { docsToolbarMessages } from "./toolbar.messages";

interface DocsFindBarProps {
  editor: EditorAPI | null;
  /** When true the replace row is visible. */
  showReplace: boolean;
  onClose: () => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
  /**
   * Viewer mode. Find stays available — it only reads — but replace is a
   * write, and this bar drives `FindReplaceState` straight against the Doc
   * and the store, so it never passes through the editor's read-only
   * neutralization (`MUTATING_METHODS` in `packages/docs/src/view/editor.ts`).
   * The gate therefore has to live here: the replace row is not rendered and
   * both replace handlers refuse, so neither the buttons nor the Enter key in
   * the replace input can reach a CRDT write.
   */
  readOnly?: boolean;
  /** Reveal the replace row — the find & replace chord pressed in the bar. */
  onShowReplace?: () => void;
  /**
   * Filled with the bar's step function while it is mounted, so the host
   * can answer Mod+G / Mod+Shift+G pressed in the editor.
   */
  stepRef?: { current: ((direction: 1 | -1) => void) | null };
}

/**
 * DOM overlay find (& replace) bar positioned at the top-right of
 * the document editor area.  Drives `FindReplaceState` against the
 * editor's Doc and pipes highlights through `editor.setSearchMatches()`.
 */
export function DocsFindBar({
  editor,
  showReplace,
  onClose,
  containerRef,
  readOnly = false,
  onShowReplace,
  stepRef,
}: DocsFindBarProps) {
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [matchCount, setMatchCount] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);

  const stateRef = useRef<FindReplaceState | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Build / rebuild FindReplaceState when editor changes
  useEffect(() => {
    if (!editor) {
      stateRef.current = null;
      return;
    }
    stateRef.current = new FindReplaceState(
      editor.getDoc(),
      () => editor.getStore().snapshot(),
    );
  }, [editor]);

  // Focus the search input when the bar opens
  useEffect(() => {
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, [showReplace]);

  const syncHighlights = useCallback(() => {
    const state = stateRef.current;
    if (!editor || !state) return;
    editor.setSearchMatches(state.matches, state.activeIndex);
    setMatchCount(state.matches.length);
    setActiveIndex(state.activeIndex);
  }, [editor]);

  const runSearch = useCallback(
    (q: string) => {
      const state = stateRef.current;
      if (!state) return;
      try {
        state.search(q, { caseSensitive, useRegex });
      } catch {
        // Invalid regex pattern — clear results gracefully
        state.matches = [];
        state.activeIndex = -1;
      }
      syncHighlights();
    },
    [caseSensitive, useRegex, syncHighlights],
  );

  // Re-run search when options change
  useEffect(() => {
    if (query) runSearch(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseSensitive, useRegex]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    runSearch(value);
  };

  const handleNext = () => {
    const state = stateRef.current;
    if (!state || state.matches.length === 0) return;
    state.next();
    syncHighlights();
  };

  const handlePrevious = () => {
    const state = stateRef.current;
    if (!state || state.matches.length === 0) return;
    state.previous();
    syncHighlights();
  };

  // Re-published every render: `handleNext` closes over the latest
  // `syncHighlights`.
  useEffect(() => {
    if (!stepRef) return;
    stepRef.current = (direction) =>
      direction > 0 ? handleNext() : handlePrevious();
    return () => {
      stepRef.current = null;
    };
  });

  // A replace deletes and inserts text of a different length, shifting every
  // offset after it — including the (blockId, offset) coordinate a
  // click-selected image is expressed in, which would then name whichever
  // inline slid into that slot. This bar drives `FindReplaceState` straight
  // against the Doc, bypassing the editor's own mutation entry points, so it
  // has to drop the image selection itself.
  //
  // Whether there is anything to replace is left to `FindReplaceState`, which
  // re-searches the live document first. `state.matches` here is whatever the
  // last search left behind, and the document may have moved on since — so a
  // guard on it would refuse a replace that is in fact possible, and leave the
  // stale counter and highlights on screen to say so. `readOnly` is the one
  // condition this component still decides, because it is the only thing that
  // knows it.
  const handleReplace = () => {
    const state = stateRef.current;
    if (readOnly || !state) return;
    editor?.clearImageSelection();
    state.replaceActive(replacement);
    syncHighlights();
    editor?.render();
  };

  const handleReplaceAll = () => {
    const state = stateRef.current;
    if (readOnly || !state) return;
    editor?.clearImageSelection();
    state.replaceAll(replacement);
    syncHighlights();
    editor?.render();
  };

  const handleClose = () => {
    editor?.clearSearchMatches(true);
    setQuery("");
    setReplacement("");
    onClose();
    editor?.focus();
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    // The Enter or Escape that commits or cancels an IME composition
    // belongs to the IME.
    if (isImeKeyEvent(e.nativeEvent)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      handleClose();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) {
        handlePrevious();
      } else {
        handleNext();
      }
    }
  };

  // The find chords pressed inside the bar's inputs never reach the editor,
  // so the browser's own find (or nothing) would answer them. Mod+F goes
  // back to the query; the find & replace chord opens the replace row;
  // Mod+G / Mod+Shift+G step the matches.
  const handleBarKeyDown = (e: React.KeyboardEvent) => {
    if (isImeKeyEvent(e.nativeEvent)) return;
    if (matchesAny(e.nativeEvent, docsKeyCombos("findNext"))) {
      e.preventDefault();
      handleNext();
      return;
    }
    if (matchesAny(e.nativeEvent, docsKeyCombos("findPrevious"))) {
      e.preventDefault();
      handlePrevious();
      return;
    }
    const find = matchesAny(e.nativeEvent, docsKeyCombos("find"));
    const replace = matchesAny(e.nativeEvent, docsKeyCombos("findReplace"));
    if (!find && !replace) return;
    e.preventDefault();
    if (replace && !readOnly) onShowReplace?.();
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  };

  const handleReplaceKeyDown = (e: React.KeyboardEvent) => {
    if (isImeKeyEvent(e.nativeEvent)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      handleClose();
    } else if (e.key === "Enter") {
      e.preventDefault();
      handleReplace();
    }
  };

  const t = docsToolbarMessages().find;
  const counterText =
    matchCount > 0 ? t.counter(activeIndex + 1, matchCount) : t.noResults;

  const iconBtnClass =
    "focus-ring flex items-center justify-center size-6 pointer-coarse:size-11 rounded hover:bg-muted text-muted-foreground disabled:opacity-40";
  const toggleClass =
    "size-6 min-w-6 pointer-coarse:size-11 p-0 rounded text-muted-foreground [&_svg:not([class*='size-'])]:size-3.5";

  const containerRect = containerRef.current?.getBoundingClientRect();
  const fixedTop = containerRect?.top ?? 0;
  const fixedRight = containerRect
    ? window.innerWidth - containerRect.right + 16
    : 16;
  // Never wider than the space left of `right` (8px clear of the window's
  // left edge): on a 393px phone a fixed 320px minimum plus the inputs'
  // intrinsic width pushed the bar ~40px past the left edge.
  const maxWidth = `calc(100vw - ${fixedRight + 8}px)`;

  return createPortal(
    <div
      className="fixed z-50 flex flex-col gap-1 rounded-b-lg border bg-popover p-2 text-popover-foreground shadow-md"
      onKeyDown={handleBarKeyDown}
      style={{
        top: fixedTop,
        right: fixedRight,
        minWidth: `min(320px, ${maxWidth})`,
        maxWidth,
      }}
    >
      {/* Search row; on a phone the field takes a line of its own, above
          buttons a fingertip can hit. */}
      <div className="flex items-center gap-1 pointer-coarse:max-sm:flex-wrap">
        <input
          ref={searchInputRef}
          type="text"
          className="min-w-0 flex-1 pointer-coarse:h-11 pointer-coarse:max-sm:basis-full rounded border bg-background px-2 py-1 text-base md:pointer-fine:text-sm text-foreground outline-none focus:ring-1 focus:ring-ring"
          placeholder={t.find}
          aria-label={t.find}
          value={query}
          onChange={(e) => handleQueryChange(e.target.value)}
          onKeyDown={handleSearchKeyDown}
        />
        <span
          className="min-w-[60px] pointer-coarse:max-sm:flex-1 text-center text-xs text-muted-foreground"
          aria-live="polite"
        >
          {query ? counterText : ""}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              className={toggleClass}
              aria-label={t.matchCase}
              pressed={caseSensitive}
              onPressedChange={setCaseSensitive}
            >
              <IconLetterCase size={14} />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>{t.matchCase}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              className={toggleClass}
              aria-label={t.useRegex}
              pressed={useRegex}
              onPressedChange={setUseRegex}
            >
              <IconRegex size={14} />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>{t.useRegex}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className={iconBtnClass}
              aria-label={t.previousMatch}
              disabled={matchCount === 0}
              onClick={handlePrevious}
            >
              <IconChevronUp size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t.previousTooltip}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className={iconBtnClass}
              aria-label={t.nextMatch}
              disabled={matchCount === 0}
              onClick={handleNext}
            >
              <IconChevronDown size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t.nextTooltip}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className={iconBtnClass}
              aria-label={t.close}
              onClick={handleClose}
            >
              <IconX size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t.closeTooltip}</TooltipContent>
        </Tooltip>
      </div>

      {/* Replace row — a write, so viewers never get it. */}
      {showReplace && !readOnly && (
        <div className="flex items-center gap-1">
          <input
            type="text"
            className="min-w-0 flex-1 pointer-coarse:h-11 rounded border bg-background px-2 py-1 text-base md:pointer-fine:text-sm text-foreground outline-none focus:ring-1 focus:ring-ring"
            placeholder={t.replacePlaceholder}
            aria-label={t.replaceWith}
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={handleReplaceKeyDown}
          />
          <button
            className="focus-ring shrink-0 rounded border px-2 py-0.5 pointer-coarse:min-h-11 pointer-coarse:px-3 text-xs hover:bg-muted disabled:opacity-40"
            disabled={matchCount === 0}
            onClick={handleReplace}
          >
            {t.replace}
          </button>
          <button
            className="focus-ring shrink-0 rounded border px-2 py-0.5 pointer-coarse:min-h-11 pointer-coarse:px-3 text-xs hover:bg-muted disabled:opacity-40"
            disabled={matchCount === 0}
            onClick={handleReplaceAll}
          >
            {t.replaceAll}
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}
