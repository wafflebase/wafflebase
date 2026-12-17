import {
  SHORTCUTS,
  formatCombo,
  shortcutCategoryLabel,
  type ShortcutCategory,
} from "@wafflebase/docs";
import { ShortcutsHelpDialog } from "@/components/shortcuts-help-dialog";
import { docsMessages } from "./messages";

interface DocsShortcutsHelpProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const CATEGORY_ORDER: ReadonlyArray<ShortcutCategory> = [
  "Editing",
  "Navigation",
  "Format",
  "Paragraph",
  "Find",
  "Comments",
  "History",
  "View",
  "Help",
];

export function DocsShortcutsHelp({
  open,
  onOpenChange,
}: DocsShortcutsHelpProps) {
  return (
    <ShortcutsHelpDialog
      open={open}
      onOpenChange={onOpenChange}
      title={docsMessages().keyboardShortcuts}
      shortcuts={SHORTCUTS}
      categoryOrder={CATEGORY_ORDER}
      categoryLabel={shortcutCategoryLabel}
      formatCombo={formatCombo}
    />
  );
}
