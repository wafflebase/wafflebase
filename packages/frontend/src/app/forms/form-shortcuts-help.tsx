import { useMemo } from "react";
import { ShortcutsHelpDialog, type ShortcutItem } from "@/components/shortcuts-help-dialog";
import { formShortcutsMessages } from "./form-shortcuts.messages";

type Category = "outline" | "question" | "editing" | "help";

const CATEGORY_ORDER: readonly Category[] = ["outline", "question", "editing", "help"];

const ARROWS: Record<string, string> = { Up: "↑", Down: "↓" };

/** "Mod+Shift+Z" as the platform writes it: ⌘⇧Z on a Mac, Ctrl+Shift+Z elsewhere. */
function formatCombo(combo: string, mac: boolean): string {
  return combo
    .split("+")
    .map((part) => {
      if (part === "Mod") return mac ? "⌘" : "Ctrl";
      if (part === "Shift") return mac ? "⇧" : "Shift";
      if (part === "Alt") return mac ? "⌥" : "Alt";
      return ARROWS[part] ?? part;
    })
    .join(mac ? "" : "+");
}

/**
 * The builder's shortcut sheet, opened with ? outside a text field or from
 * the header's More options. It lists the keys the outline, the question
 * title and the builder itself already handle (`form-outline.tsx`,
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
      { category: "help", keys: ["?"], description: d.help },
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
