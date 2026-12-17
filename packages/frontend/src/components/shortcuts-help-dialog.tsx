import { useMemo } from "react";

import { isMac } from "@/components/text-formatting/platform";
import { shellMessages } from "@/components/shell.messages";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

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
  formatCombo: (combo: string, isMac: boolean) => string;
  /**
   * The heading shown for a category id, in the UI language. Called at
   * render time; the default shows the id as is, for callers whose
   * categories are already display labels.
   */
  categoryLabel?: (category: C) => string;
}

export function ShortcutsHelpDialog<C extends string>({
  open,
  onOpenChange,
  title,
  shortcuts,
  categoryOrder,
  formatCombo,
  categoryLabel = identity,
}: ShortcutsHelpDialogProps<C>) {
  const grouped = useMemo(() => groupByCategory(shortcuts), [shortcuts]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[80dvh]"
      >
        <DialogHeader>
          <DialogTitle>{title ?? shellMessages().shortcuts.title}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6 mt-2">
          {categoryOrder.map((category) => {
            const entries = grouped.get(category);
            if (!entries || entries.length === 0) return null;
            return (
              <section key={category}>
                <h3 className="text-sm font-semibold text-muted-foreground mb-2">
                  {categoryLabel(category)}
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
                      <span className="flex flex-wrap gap-1 shrink-0">
                        {entry.keys.map((combo, k) => (
                          <kbd
                            key={k}
                            className="px-1.5 py-0.5 rounded border bg-muted text-xs font-mono whitespace-nowrap"
                          >
                            {formatCombo(combo, isMac)}
                          </kbd>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function identity(category: string): string {
  return category;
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
