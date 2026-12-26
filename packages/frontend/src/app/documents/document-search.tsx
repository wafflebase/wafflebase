import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Folder } from "@/types/documents";
import { locationLabel, titleMatchParts } from "./document-list-utils";
import { folderPath } from "./folder-path";
import type { SearchScope } from "./use-document-search";
import { documentListMessages } from "./document-list.messages";
import { ariaKeyShortcuts } from "@wafflebase/core/keymap";

/** The single key that jumps to the box from anywhere on the list. */
const SEARCH_SHORTCUT = "/";

/**
 * The pieces search mode adds to the documents list
 * (docs/design/document-search.md): the box, the scope bar, and a result
 * row's highlighted title and location. The query itself is
 * `use-document-search.ts`.
 */

/**
 * The list's search box. On a workspace list it searches the whole
 * workspace; Esc or the clear button leaves search and shows the folder
 * the person was in.
 */
export function DocumentSearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  // The box keeps its own text. `value` round-trips through the URL, a
  // render or more behind the keystroke, and an input controlled by it
  // loses the syllable an IME is composing (typing 회의 left 의). `pending`
  // is what this box sent and has not seen come back yet, oldest first.
  // Echoes come back in order (some may be skipped when renders batch), so
  // a `value` is matched against the OLDEST pending send equal to it: it
  // and everything before it are settled. Only a `value` the box never sent
  // — Back, or opening a folder — replaces the text. Matching the newest
  // send instead would, after a, ab, a, take the first echo of a for the
  // last one and the later echo of ab for an outside change.
  const [draft, setDraft] = useState(value);
  const pending = useRef<string[]>([]);
  useEffect(() => {
    const echo = pending.current.indexOf(value);
    if (echo !== -1) {
      pending.current = pending.current.slice(echo + 1);
      return;
    }
    pending.current = [];
    setDraft(value);
  }, [value]);
  const update = (next: string) => {
    pending.current.push(next);
    setDraft(next);
    onChange(next);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && draft !== "") {
      e.preventDefault();
      e.stopPropagation();
      update("");
    }
  };
  return (
    <div className="relative w-full min-w-0 max-sm:grow max-sm:basis-36 sm:max-w-xs">
      <Search
        aria-hidden
        className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        enterKeyHint="search"
        placeholder={placeholder}
        aria-label={documentListMessages().search.label}
        // The list's `/` shortcut (use-list-keyboard.ts) focuses this box.
        aria-keyshortcuts={ariaKeyShortcuts(SEARCH_SHORTCUT)}
        // The search endpoint takes at most 200 characters.
        maxLength={200}
        value={draft}
        onChange={(e) => update(e.target.value)}
        onKeyDown={onKeyDown}
        // The native clear control would duplicate the button below.
        className="w-full pl-8 pr-9 [&::-webkit-search-cancel-button]:hidden"
      />
      {draft === "" ? (
        // The `/` the box answers to, as Drive and GitHub show it. Hidden
        // on touch, where there is no key to press.
        <kbd
          aria-hidden
          className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border bg-muted px-1.5 font-sans text-xs text-muted-foreground pointer-coarse:hidden"
        >
          {SEARCH_SHORTCUT}
        </kbd>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute right-0.5 top-1/2 size-8 -translate-y-1/2 text-muted-foreground"
          aria-label={documentListMessages().search.clear}
          onClick={() => update("")}
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

/**
 * The line above search results: where the search looks (only offered
 * inside a folder, since at the root both scopes are the same) and how
 * many results came back.
 */
export function SearchScopeBar({
  folderName,
  scope,
  onScopeChange,
  status,
}: {
  /** The current folder's name; null at the workspace root. */
  folderName: string | null;
  scope: SearchScope;
  onScopeChange: (scope: SearchScope) => void;
  status: string;
}) {
  const t = documentListMessages().search;
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2 pb-3 text-sm">
      {folderName !== null && (
        <div
          role="group"
          aria-label={t.searchIn}
          className="flex min-w-0 items-center gap-2"
        >
          <span className="text-muted-foreground">{t.searchIn}</span>
          <Button
            type="button"
            size="sm"
            variant={scope === "all" ? "secondary" : "outline"}
            aria-pressed={scope === "all"}
            onClick={() => onScopeChange("all")}
          >
            {t.everywhere}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={scope === "folder" ? "secondary" : "outline"}
            aria-pressed={scope === "folder"}
            className="min-w-0 max-w-48"
            onClick={() => onScopeChange("folder")}
          >
            <span className="truncate">{t.inFolder(folderName)}</span>
          </Button>
        </div>
      )}
      {/* Announced by the list's own status region, which is mounted
          before the first result arrives; this copy is the visible one. */}
      <p className="ml-auto text-muted-foreground tabular-nums">
        {status}
      </p>
    </div>
  );
}

/** A title with the parts matching `query` marked. */
export function HighlightedTitle({
  title,
  query,
}: {
  title: string;
  query: string;
}) {
  if (!query) return <>{title}</>;
  return (
    <>
      {titleMatchParts(title, query).map((part, i) =>
        i % 2 === 1 ? (
          <mark
            key={i}
            className="rounded-xs bg-selected text-selected-foreground"
          >
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

/**
 * Where a search result lives, as the breadcrumb path to its folder.
 * Clicking it opens that folder (and so leaves search).
 */
export function ResultLocation({
  folders,
  folderId,
  onOpen,
}: {
  folders: readonly Folder[];
  folderId: string | null;
  onOpen: (folderId: string | null) => void;
}) {
  const t = documentListMessages();
  const names = [
    t.home,
    ...folderPath([...folders], folderId).map((f) => f.name),
  ];
  const path = names.join(" / ");
  return (
    <button
      type="button"
      className="focus-ring min-w-0 max-w-full truncate rounded-xs text-left text-xs text-muted-foreground hover:text-foreground hover:underline"
      // The full path, for the collapsed label of a deep one.
      aria-label={path}
      title={t.search.openPath(path)}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(folderId);
      }}
    >
      {locationLabel(names)}
    </button>
  );
}
