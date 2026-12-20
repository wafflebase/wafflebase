import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  formatCombo as formatComboDefault,
  isMac,
  modKeyLabel,
} from "@wafflebase/core/keymap";
import { SearchIcon } from "lucide-react";

import { shellMessages } from "@/components/shell.messages";
import { Keycap } from "@/components/shortcut-hints/keycap";
import { shortcutHintsMessages } from "@/components/shortcut-hints/messages";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  setShortcutHintsEnabled,
  useShortcutHintsEnabled,
} from "@/lib/shortcut-hints-preference";

/**
 * Engine-package-agnostic shape of a single shortcut entry. The
 * docs/sheets/slides packages each export a `ShortcutEntry` whose
 * `category` is a narrow string union; this widened shape lets a
 * single dialog component render any of them.
 */
export interface ShortcutItem<C extends string = string> {
  category: C;
  keys: ReadonlyArray<string>;
  description: string;
}

interface ShortcutsHelpDialogProps<C extends string> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  shortcuts: ReadonlyArray<ShortcutItem<C>>;
  /**
   * Categories rendered, in display order. Anything in `shortcuts`
   * that isn't listed here is hidden — keeps the modal tidy when an
   * engine ships extra debug shortcuts.
   */
  categoryOrder: ReadonlyArray<C>;
  /** Display text for a combo; core's `formatCombo` by default. */
  formatCombo?: (combo: string, isMac: boolean) => string;
  /**
   * The heading shown for a category id, in the UI language. Called at
   * render time; the default shows the id as is, for callers whose
   * categories are already display labels.
   */
  categoryLabel?: (category: C) => string;
}

/**
 * The shortcut sheet every surface opens with Mod+/: a search field, the
 * catalog by category, and the switch for hold-Mod hints
 * (docs/design/keyboard-shortcuts.md, "Discovery surfaces").
 */
export function ShortcutsHelpDialog<C extends string>({
  open,
  onOpenChange,
  title,
  shortcuts,
  categoryOrder,
  formatCombo = formatComboDefault,
  categoryLabel = identity,
}: ShortcutsHelpDialogProps<C>) {
  const t = shortcutHintsMessages();
  const searchId = useId();
  const switchId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const hintsEnabled = useShortcutHintsEnabled();

  // A sheet reopened later starts unfiltered.
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const sections = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const grouped = groupByCategory(shortcuts);
    return categoryOrder.flatMap((category) => {
      const label = categoryLabel(category);
      const entries = (grouped.get(category) ?? []).filter((entry) =>
        matches(entry, label, terms, formatCombo),
      );
      return entries.length > 0 ? [{ category, label, entries }] : [];
    });
  }, [query, shortcuts, categoryOrder, categoryLabel, formatCombo]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[80dvh] flex-col overflow-hidden"
        onOpenAutoFocus={(e) => {
          // Straight to the search field, except on touch screens, where
          // focusing it would cover half the sheet with the keyboard.
          e.preventDefault();
          if (window.matchMedia?.("(pointer: coarse)")?.matches) {
            (e.currentTarget as HTMLElement | null)?.focus();
          } else {
            searchRef.current?.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{title ?? shellMessages().shortcuts.title}</DialogTitle>
        </DialogHeader>
        <div className="relative">
          <label htmlFor={searchId} className="sr-only">
            {t.searchLabel}
          </label>
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={searchId}
            ref={searchRef}
            type="search"
            autoComplete="off"
            spellCheck={false}
            placeholder={t.searchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-8"
          />
        </div>
        <div className="-mx-6 min-h-0 flex-1 overflow-y-auto overscroll-contain px-6">
          {sections.length === 0 ? (
            <p role="status" className="py-8 text-center text-sm text-muted-foreground">
              {t.noMatches(query.trim())}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-2">
              {sections.map(({ category, label, entries }) => (
                <section key={category}>
                  <h3 className="mb-2 text-sm font-semibold text-muted-foreground">
                    {label}
                  </h3>
                  <ul className="space-y-1">
                    {entries.map((entry, idx) => (
                      <li
                        key={`${category}-${idx}`}
                        className="flex items-start justify-between gap-3 text-sm"
                      >
                        <span className="flex-1 leading-snug">
                          {entry.description}
                        </span>
                        <span className="flex shrink-0 flex-wrap justify-end gap-1">
                          {entry.keys.map((combo, k) => (
                            <Keycap key={k}>{formatCombo(combo, isMac)}</Keycap>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
        <div className="-mx-6 -mb-6 flex items-center gap-3 border-t px-6 py-3">
          <Switch
            id={switchId}
            checked={hintsEnabled}
            onCheckedChange={setShortcutHintsEnabled}
          />
          <Label htmlFor={switchId} className="font-normal text-muted-foreground">
            {t.holdSwitch(modKeyLabel)}
          </Label>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function identity(category: string): string {
  return category;
}

/**
 * Every search term appears in the description, the category, or a combo —
 * as displayed (`⇧⌘Z`), as written (`Mod+Shift+Z`) or spelled out
 * (`Cmd+Shift+Z`, `Option` on a Mac), so "cmd z" finds undo.
 */
function matches(
  entry: ShortcutItem,
  categoryLabel: string,
  terms: ReadonlyArray<string>,
  formatCombo: (combo: string, isMac: boolean) => string,
): boolean {
  if (terms.length === 0) return true;
  const haystack = [
    entry.description,
    categoryLabel,
    ...entry.keys,
    ...entry.keys.map(spellOut),
    ...entry.keys.map((combo) => formatCombo(combo, isMac)),
  ]
    .join("\n")
    .toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

function spellOut(combo: string): string {
  return isMac
    ? combo.replace(/\bMod\b/g, "Cmd").replace(/\bAlt\b/g, "Option")
    : combo.replace(/\bMod\b/g, "Ctrl");
}

function groupByCategory<C extends string>(
  entries: ReadonlyArray<ShortcutItem<C>>,
): Map<C, ShortcutItem<C>[]> {
  const map = new Map<C, ShortcutItem<C>[]>();
  for (const entry of entries) {
    const list = map.get(entry.category);
    if (list) {
      list.push(entry);
    } else {
      map.set(entry.category, [entry]);
    }
  }
  return map;
}
