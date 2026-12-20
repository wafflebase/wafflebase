import {
  SHORTCUTS,
  SHORTCUT_CATEGORY_ORDER,
  shortcutCategoryLabel,
} from "@wafflebase/slides";
import { ShortcutsHelpDialog } from "@/components/shortcuts-help-dialog";

interface SlidesShortcutsHelpProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SlidesShortcutsHelp({
  open,
  onOpenChange,
}: SlidesShortcutsHelpProps) {
  return (
    <ShortcutsHelpDialog
      open={open}
      onOpenChange={onOpenChange}
      shortcuts={SHORTCUTS}
      categoryOrder={SHORTCUT_CATEGORY_ORDER}
      categoryLabel={shortcutCategoryLabel}
    />
  );
}
