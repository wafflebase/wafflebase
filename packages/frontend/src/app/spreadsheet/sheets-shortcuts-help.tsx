import {
  formatCombo,
  localizedShortcuts,
  sheetsShortcutsMessages,
  type ShortcutCategory,
} from "@wafflebase/sheets";
import { ShortcutsHelpDialog } from "@/components/shortcuts-help-dialog";

interface SheetsShortcutsHelpProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const CATEGORY_ORDER: ReadonlyArray<ShortcutCategory> = [
  "Navigation",
  "Selection",
  "Editing",
  "Clipboard",
  "Format",
  "Find",
  "Comments",
  "History",
  "View",
  "Help",
];

export function SheetsShortcutsHelp({
  open,
  onOpenChange,
}: SheetsShortcutsHelpProps) {
  // The dialog groups by the category string it renders as the heading, so
  // hand it the localized labels for both the entries and the order.
  const t = sheetsShortcutsMessages();
  const shortcuts = localizedShortcuts().map((entry) => ({
    category: entry.categoryLabel,
    keys: entry.keys,
    description: entry.description,
  }));
  return (
    <ShortcutsHelpDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t.title}
      shortcuts={shortcuts}
      categoryOrder={CATEGORY_ORDER.map((category) => t.categories[category])}
      formatCombo={formatCombo}
    />
  );
}
