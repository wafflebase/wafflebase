import {
  SHORTCUTS,
  formatCombo,
  shortcutCategoryLabel,
  type ShortcutCategory,
} from "@wafflebase/slides";
import { ShortcutsHelpDialog } from "@/components/shortcuts-help-dialog";

interface SlidesShortcutsHelpProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const CATEGORY_ORDER: ReadonlyArray<ShortcutCategory> = [
  "Selection",
  "Slide",
  "Nudge",
  "Drag",
  "Clipboard",
  "Z-order",
  "Format",
  "Present",
  "View",
  "Help",
];

export function SlidesShortcutsHelp({
  open,
  onOpenChange,
}: SlidesShortcutsHelpProps) {
  return (
    <ShortcutsHelpDialog
      open={open}
      onOpenChange={onOpenChange}
      shortcuts={SHORTCUTS}
      categoryOrder={CATEGORY_ORDER}
      categoryLabel={shortcutCategoryLabel}
      formatCombo={formatCombo}
    />
  );
}
