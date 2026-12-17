import { IconMessage2Plus } from "@tabler/icons-react";
import { docsCommentsMessages } from "./messages";

interface Props {
  /** Runs `beginCompose` and closes the host menu. */
  onSelect: () => void;
  /** Host menu's button class — the two menus share identical styling. */
  className: string;
}

/**
 * Shared "Insert comment" row. Both the unified body context menu
 * (`DocsContextMenu`) and the table context menu
 * (`DocsTableContextMenu`) render it, so the label, icon, and ⌘⌥M
 * shortcut hint live in one place and can't drift apart. It is a
 * `menuitem` of either host's keyboard-driven menu (`menu-focus.ts`).
 */
export function InsertCommentMenuItem({ onSelect, className }: Props) {
  return (
    <button
      role="menuitem"
      tabIndex={-1}
      className={className}
      onClick={onSelect}
    >
      <IconMessage2Plus size={16} className="text-muted-foreground" />
      {docsCommentsMessages().insertComment}
      <span className="ml-auto text-xs text-muted-foreground">⌘⌥M</span>
    </button>
  );
}
