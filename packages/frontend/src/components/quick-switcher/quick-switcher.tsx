import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { quickSwitcherMessages } from "./messages";
import type { SwitcherRow, SwitcherSection } from "./types";

interface QuickSwitcherProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The input's text; the provider owns it because sources read it. */
  query: string;
  onQueryChange: (query: string) => void;
  /** In display order; empty, settled sections are already dropped. */
  sections: SwitcherSection[];
  /**
   * Where focus goes after a pick when nothing took it. The dialog would
   * otherwise hand it back to whatever opened it, not to where the reader
   * went.
   */
  restoreFocus?: () => void;
}

const LIST_ID = "quick-switcher-list";
const optionId = (row: SwitcherRow) => `quick-switcher-${row.key}`;
const headingId = (section: SwitcherSection) =>
  `quick-switcher-heading-${section.id}`;

/**
 * Mod+K: jump to a document, channel or person by typing part of its name
 * (docs/design/quick-switcher.md). A combobox over one listbox whose
 * sections are groups — ↑/↓ move across all of them, Enter opens, Esc
 * closes. Not a full command palette: a few commands join the list once
 * something is typed (`sources/commands-source.tsx`).
 */
export function QuickSwitcher({
  open,
  onOpenChange,
  query,
  onQueryChange,
  sections,
  restoreFocus,
}: QuickSwitcherProps) {
  const t = quickSwitcherMessages();
  // The active row by key, not by position: late results (recents landing
  // above, a search reply changing the hit count) shift positions, and the
  // highlight must stay on the row the reader moved to. Null — or a key that
  // has left the list — is the first row.
  const [activeKey, setActiveKey] = useState<string | null>(null);
  // Set by a pick, read when the dialog finishes closing.
  const picked = useRef(false);
  const trimmed = query.trim();

  // One active-index space across every section, in display order.
  const rows = useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  const position = useMemo(
    () => new Map(rows.map((row, i) => [row.key, i])),
    [rows],
  );
  const loading = sections.some((s) => s.loading);
  const failed = sections.filter((s) => s.error);

  // Each opening starts at the top — reset while rendering the open, not in
  // an effect after it, so the last position never flashes. The provider
  // empties the query in the same update that opens.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setActiveKey(null);
  }

  const index = (activeKey === null ? undefined : position.get(activeKey)) ?? 0;
  const activeRow = rows[index];

  useEffect(() => {
    if (!activeRow) return;
    // jsdom has no scrollIntoView; a real browser always does.
    document
      .getElementById(optionId(activeRow))
      ?.scrollIntoView?.({ block: "nearest" });
  }, [activeRow]);

  const pick = (row: SwitcherRow) => {
    picked.current = true;
    onOpenChange(false);
    row.onPick();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActiveKey(rows[(index + step + rows.length) % rows.length].key);
    } else if (e.key === "Home" || e.key === "End") {
      // With no list the keys keep moving the caret in the input.
      if (rows.length === 0) return;
      e.preventDefault();
      setActiveKey(rows[e.key === "Home" ? 0 : rows.length - 1].key);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeRow) pick(activeRow);
    }
  };

  const renderRow = (row: SwitcherRow) => {
    const i = position.get(row.key) ?? -1;
    return (
      <div
        key={row.key}
        id={optionId(row)}
        role="option"
        aria-selected={i === index}
        // Keep focus in the input, where typing continues.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => pick(row)}
        onMouseMove={() => i !== index && setActiveKey(row.key)}
        className={cn(
          "flex h-8 cursor-default items-center gap-2 rounded-sm px-2 text-sm pointer-coarse:min-h-11",
          i === index
            ? "bg-accent text-accent-foreground"
            : row.muted && "text-muted-foreground",
        )}
      >
        {row.render()}
      </div>
    );
  };

  // Outside the listbox, which holds only options and groups; a failure
  // must never read as "nothing matches".
  const errors = failed.length > 0 && (
    <div role="alert" className="space-y-1 px-3 py-2">
      {failed.map((section) => (
        <p
          key={section.id}
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <span className="min-w-0 flex-1">{section.error}</span>
          {section.onRetry && (
            <button
              type="button"
              // Keep focus in the input, where typing continues.
              onMouseDown={(e) => e.preventDefault()}
              onClick={section.onRetry}
              className="shrink-0 rounded-sm px-2 py-1 font-medium text-foreground hover:bg-accent pointer-coarse:min-h-11"
            >
              {t.retry}
            </button>
          )}
        </p>
      ))}
    </div>
  );

  // A failed section with no rows keeps no group: its message is below.
  const listed = sections.filter((s) => s.rows.length > 0 || s.loading);
  // Every section settled and only the (muted) action rows left: say that
  // nothing matched, so the actions don't read as the results.
  const onlyActions =
    trimmed !== "" &&
    !loading &&
    failed.length === 0 &&
    rows.length > 0 &&
    rows.every((row) => row.muted);

  // Announced politely as they change; the query wraps instead of widening.
  const statusLine = (text: string) => (
    <p
      role="status"
      className="line-clamp-2 px-4 py-6 text-center text-sm [overflow-wrap:anywhere] text-muted-foreground"
    >
      {text}
    </p>
  );

  let body;
  if (rows.length > 0) {
    body = (
      <>
        {onlyActions && (
          <p
            role="status"
            className="px-4 pt-3 pb-1 text-sm text-muted-foreground"
          >
            {t.noResults}
          </p>
        )}
        <div
          id={LIST_ID}
          role="listbox"
          aria-label={t.list}
          // Phones: leave room for the on-screen keyboard.
          className="max-h-[min(20rem,40dvh)] overflow-y-auto p-1"
        >
          {listed.map((section) =>
            section.heading ? (
              <div
                key={section.id}
                role="group"
                aria-labelledby={headingId(section)}
                className="not-first:mt-1"
              >
                <div
                  id={headingId(section)}
                  role="presentation"
                  className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground"
                >
                  {section.heading}
                </div>
                {section.rows.map(renderRow)}
                {section.rows.length === 0 && section.loading && (
                  // Holds the section's slot while its first results load,
                  // so the rows around it don't shift when they land.
                  <div
                    role="presentation"
                    className="flex h-8 items-center px-2 text-sm text-muted-foreground pointer-coarse:min-h-11"
                  >
                    {t.loading}
                  </div>
                )}
              </div>
            ) : (
              // No heading (the actions): its rows sit in the list directly.
              <Fragment key={section.id}>
                {section.rows.map(renderRow)}
              </Fragment>
            ),
          )}
        </div>
        {errors}
      </>
    );
  } else if (errors) {
    body = errors;
  } else if (loading) {
    body = statusLine(t.loading);
  } else if (trimmed) {
    body = statusLine(t.noMatch(trimmed));
  } else {
    body = statusLine(t.hint);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="top-[15%] translate-y-0 gap-0 p-0 sm:max-w-md"
        onCloseAutoFocus={(e) => {
          if (!picked.current) return;
          picked.current = false;
          // Not back to the trigger: the reader went somewhere. What opened
          // there (the composer's autoFocus, the search results) keeps
          // focus; with nothing focused, the page decides.
          e.preventDefault();
          const current = document.activeElement;
          if (!current || current === document.body) restoreFocus?.();
        }}
      >
        <DialogTitle className="sr-only">{t.title}</DialogTitle>
        <DialogDescription className="sr-only">{t.description}</DialogDescription>
        <div className={cn("p-3 pr-12", body && "border-b")}>
          <input
            role="combobox"
            enterKeyHint="go"
            // The list is gone when nothing matches, so nothing to point at.
            aria-expanded={rows.length > 0}
            aria-controls={rows.length > 0 ? LIST_ID : undefined}
            aria-activedescendant={activeRow ? optionId(activeRow) : undefined}
            aria-autocomplete="list"
            aria-label={t.input}
            placeholder={t.placeholder}
            value={query}
            onChange={(e) => {
              onQueryChange(e.target.value);
              setActiveKey(null);
            }}
            onKeyDown={onKeyDown}
            autoFocus
            className="caret-primary placeholder:text-muted-foreground h-9 w-full bg-transparent px-1 text-base outline-none md:pointer-fine:text-sm"
          />
        </div>
        {body}
      </DialogContent>
    </Dialog>
  );
}
