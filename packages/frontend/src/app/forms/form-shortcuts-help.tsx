import { useMemo } from "react";
import { ShortcutsHelpDialog, type ShortcutItem } from "@/components/shortcuts-help-dialog";
import { formatCombo } from "@wafflebase/core/keymap";
import { formShortcutsMessages } from "./form-shortcuts.messages";
import { FORM_SHORTCUT_SHEET_KEYS } from "./form-shortcut-key";

type Category = "outline" | "question" | "editing" | "help";

const CATEGORY_ORDER: readonly Category[] = ["outline", "question", "editing", "help"];

/**
 * The builder's shortcut sheet, opened with Mod+/ (or ? outside a text
 * field) or from the header's More options. It lists the keys the outline,
 * the question title and the builder itself already handle (`form-outline.tsx`,
 * `form-inspector.tsx`, the builder's keydown in `form-detail.tsx`).
 */
export function FormShortcutsHelp({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = formShortcutsMessages();
  const shortcuts = useMemo<ShortcutItem<Category>[]>(() => {
    const d = t.descriptions;
    return [
      { category: "outline", keys: ["Up", "Down"], description: d.select },
      { category: "outline", keys: ["Alt+Up", "Alt+Down"], description: d.move },
      { category: "outline", keys: ["Enter"], description: d.addAfter },
      { category: "outline", keys: ["Delete"], description: d.delete },
      { category: "question", keys: ["/"], description: d.chooseType },
      { category: "question", keys: ["Enter"], description: d.addNext },
      { category: "editing", keys: ["Mod+D"], description: d.duplicate },
      { category: "editing", keys: ["Mod+Z"], description: d.undo },
      { category: "editing", keys: ["Mod+Shift+Z"], description: d.redo },
      { category: "help", keys: FORM_SHORTCUT_SHEET_KEYS, description: d.help },
    ];
  }, [t]);
  return (
    <ShortcutsHelpDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t.title}
      shortcuts={shortcuts}
      categoryOrder={CATEGORY_ORDER}
      categoryLabel={(category) => t.categories[category]}
      formatCombo={formatCombo}
    />
  );
}
