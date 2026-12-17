import {
  formatCombo,
  localizedShortcuts,
  sheetsShortcutsMessages,
  shortcutCategoryLabel,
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
  return (
    <ShortcutsHelpDialog
      open={open}
      onOpenChange={onOpenChange}
      title={sheetsShortcutsMessages().title}
      shortcuts={localizedShortcuts()}
      categoryOrder={CATEGORY_ORDER}
      categoryLabel={shortcutCategoryLabel}
      formatCombo={formatCombo}
    />
  );
}
