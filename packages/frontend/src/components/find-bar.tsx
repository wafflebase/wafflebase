import { useCallback, useEffect, useRef, useState } from "react";
import { IconChevronUp, IconChevronDown, IconX } from "@tabler/icons-react";
import type { Spreadsheet } from "@wafflebase/sheets";
import { toolbarMessages } from "@/components/toolbar.messages";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface FindBarProps {
  spreadsheet: Spreadsheet | undefined;
  /**
   * Bumped by the host on every Cmd/Ctrl+F. The bar takes focus on mount,
   * but a Find pressed while it is already open (focus back in the grid)
   * mounts nothing — this is what brings the keyboard back to the query.
   */
  focusRequest?: number;
  onClose: () => void;
}

/*
 * The three icon buttons: the 28px toolbar square for a cursor, the 44px
 * floor on a coarse pointer (they were ~20px, `p-0.5` around the icon).
 * The query field narrows on a coarse pointer to make that room, so the
 * bar still fits a 393px phone.
 */
const FIND_BUTTON_CLASS =
  "focus-ring inline-flex size-7 pointer-coarse:size-11 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-muted disabled:pointer-events-none disabled:opacity-30";

export function FindBar({
  spreadsheet,
  focusRequest = 0,
  onClose,
}: FindBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [total, setTotal] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(-1);
  // The query the count was computed for. Between a keystroke and its scan
  // returning, the count describes some other query (or none — `0/0`) while
  // the grid still shows the previous search's highlight, so it is withheld.
  const [countedQuery, setCountedQuery] = useState("");
  const latestQueryRef = useRef("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // `find` / `findNext` / `findPrevious` are async scans of the grid, so one
  // can still be running when this bar is withheld — a revision preview
  // opening unmounts it mid-search. Clearing the debounce timer only stops a
  // search that has not started. The engine refuses to publish an abandoned
  // one's results (`Spreadsheet.clearFind` bumps a search epoch); this stops
  // its resolution from reporting counts or stealing focus back here.
  const disposedRef = useRef(false);

  // Focus and select the query, as Google Sheets does on every Find: typing
  // replaces the previous search instead of appending to it.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [focusRequest]);

  const updateSearchState = useCallback(() => {
    if (!spreadsheet || disposedRef.current) return;
    const state = spreadsheet.getSearchState();
    setTotal(state.total);
    setCurrentIndex(state.currentIndex);
  }, [spreadsheet]);

  const refocusInput = useCallback(() => {
    if (disposedRef.current) return;
    requestAnimationFrame(() => {
      if (disposedRef.current) return;
      inputRef.current?.focus();
    });
  }, []);

  const handleSearch = useCallback(
    (value: string) => {
      setQuery(value);
      latestQueryRef.current = value;
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
      debounceRef.current = setTimeout(() => {
        if (!spreadsheet) return;
        void spreadsheet.find(value).then(() => {
          updateSearchState();
          // An older scan can resolve after a newer one; only the latest
          // query's resolution may unveil the count.
          if (!disposedRef.current && value === latestQueryRef.current) {
            setCountedQuery(value);
          }
          refocusInput();
        });
      }, 150);
    },
    [spreadsheet, updateSearchState, refocusInput],
  );

  const handleNext = useCallback(() => {
    if (!spreadsheet) return;
    void spreadsheet.findNext().then(() => {
      updateSearchState();
      refocusInput();
    });
  }, [spreadsheet, updateSearchState, refocusInput]);

  const handlePrevious = useCallback(() => {
    if (!spreadsheet) return;
    void spreadsheet.findPrevious().then(() => {
      updateSearchState();
      refocusInput();
    });
  }, [spreadsheet, updateSearchState, refocusInput]);

  const handleClose = useCallback(() => {
    spreadsheet?.clearFind();
    onClose();
    // The input is about to unmount; without this the keyboard lands on
    // <body> instead of the cell the search left selected.
    spreadsheet?.returnFocusToGrid();
  }, [spreadsheet, onClose]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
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
    },
    [handleClose, handleNext, handlePrevious],
  );

  useEffect(() => {
    return () => {
      disposedRef.current = true;
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);

  const displayIndex = total > 0 ? currentIndex + 1 : 0;
  const t = toolbarMessages().find;

  return (
    <div
      className="absolute right-4 top-2 z-20 flex items-center gap-1 rounded-md border bg-background px-2 py-1 shadow-md"
      onKeyDown={handleKeyDown}
    >
      <input
        ref={inputRef}
        type="text"
        className="h-7 w-48 pointer-coarse:w-32 rounded border-none bg-transparent px-1 text-base md:pointer-fine:text-sm outline-none focus:ring-0"
        placeholder={t.placeholder}
        aria-label={t.label}
        value={query}
        onChange={(e) => handleSearch(e.target.value)}
      />
      <span
        className="min-w-[3.5rem] text-center text-xs text-muted-foreground"
        aria-live="polite"
      >
        {query && query === countedQuery ? `${displayIndex}/${total}` : ""}
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={FIND_BUTTON_CLASS}
            onClick={handlePrevious}
            disabled={total === 0}
            aria-label={t.previousMatch}
          >
            <IconChevronUp size={16} />
          </button>
        </TooltipTrigger>
        <TooltipContent>{t.previousTip}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={FIND_BUTTON_CLASS}
            onClick={handleNext}
            disabled={total === 0}
            aria-label={t.nextMatch}
          >
            <IconChevronDown size={16} />
          </button>
        </TooltipTrigger>
        <TooltipContent>{t.nextTip}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={FIND_BUTTON_CLASS}
            onClick={handleClose}
            aria-label={t.close}
          >
            <IconX size={16} />
          </button>
        </TooltipTrigger>
        <TooltipContent>{t.closeTip}</TooltipContent>
      </Tooltip>
    </div>
  );
}
