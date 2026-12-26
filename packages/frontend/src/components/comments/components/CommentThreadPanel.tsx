import type { ReactNode } from "react";

import { SIDE_PANEL_CLASS } from "@/components/side-panel-layout";
import type { CommentAnchor } from "@/types/comments";

import { commentsMessages } from "../messages";
import { CommentThreadCard, type CommentThreadCardProps } from "./CommentThreadCard";

/**
 * One thread in the side panel's place: swapped in for the
 * `CommentSidePanel` list when a pin or a row is selected.
 */
export function CommentThreadPanel<A extends CommentAnchor>({
  label,
  onBack,
  onClose,
  ...card
}: CommentThreadCardProps<A> & {
  /** Where the thread is. */
  label: ReactNode;
  onBack: () => void;
  onClose: () => void;
}) {
  const m = commentsMessages().panel;
  return (
    <aside className={SIDE_PANEL_CLASS} aria-label={m.detail}>
      <header className="flex items-center justify-between border-b px-4 py-3 pointer-coarse:px-1 pointer-coarse:py-0.5">
        <button
          type="button"
          className="text-xs font-medium text-muted-foreground hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:px-3 pointer-coarse:text-sm"
          onClick={onBack}
        >
          &larr; {m.back}
        </button>
        <span className="text-xs text-muted-foreground">{label}</span>
        <button
          type="button"
          className="h-6 w-6 rounded p-0 text-sm hover:bg-muted pointer-coarse:size-11 pointer-coarse:text-lg"
          onClick={onClose}
          aria-label={m.close}
        >
          &times;
        </button>
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        <CommentThreadCard {...card} />
      </div>
    </aside>
  );
}
