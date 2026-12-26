import { IconMessagePlus, IconX } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { SIDE_PANEL_CLASS } from "@/components/side-panel-layout";
import { formatRelativeTime } from "@/lib/utils";
import type { CommentAnchor, Thread } from "@/types/comments";

import { mentionBodyToPlainText } from "../mentions.ts";
import { AuthorAvatar } from "./AuthorAvatar";
import { commentsMessages } from "../messages";

type Props<A extends CommentAnchor> = {
  /** All live (non-orphan) threads, both open and resolved. */
  threads: ReadonlyArray<Thread<A>>;
  /** Orphan threads — shown in a separate sub-section under "Open". */
  orphanedThreads?: ReadonlyArray<Thread<A>>;
  onJumpTo: (thread: Thread<A>) => void;
  onClose: () => void;
  /** Start a new thread from the panel's header. Omitted: no such button. */
  onAdd?: () => void;
  /**
   * Render the supplementary anchor label below the body preview.
   * Sheets shows "A1"; docs shows the quoted-text snippet. When
   * omitted, the panel renders nothing for the label position.
   */
  renderAnchorLabel?: (thread: Thread<A>) => ReactNode;
  /**
   * Render a card for an orphan thread. Owned by the consumer so the
   * Orphaned section can hand in feature-specific buttons (e.g. resolve
   * straight from the card). When omitted, orphan threads are not shown
   * at all.
   */
  renderOrphan?: (thread: Thread<A>) => ReactNode;
};

/**
 * Side panel listing every comment thread, grouped by "Open" and
 * "Resolved". The "Open" tab can additionally include an "Orphaned"
 * sub-section for threads whose anchored content has been deleted.
 *
 * The panel is anchor-agnostic: feature-specific row labels and orphan
 * cards are injected as render props.
 */
export function CommentSidePanel<A extends CommentAnchor>({
  threads,
  orphanedThreads = [],
  onJumpTo,
  onClose,
  onAdd,
  renderAnchorLabel,
  renderOrphan,
}: Props<A>) {
  const [tab, setTab] = useState<"open" | "resolved">("open");

  const open = threads.filter((t) => !t.resolved);
  const resolved = threads.filter((t) => t.resolved);
  const orphans = renderOrphan ? orphanedThreads : [];
  const visible = tab === "open" ? open : resolved;
  const m = commentsMessages();

  return (
    // A docked column on desktop, a bottom sheet on a phone; see
    // `SIDE_PANEL_CLASS`.
    <aside
      className={SIDE_PANEL_CLASS}
      aria-label={m.panel.title}
    >
      <header className="flex items-center justify-between border-b px-4 py-3 pointer-coarse:py-0.5 pointer-coarse:pr-1">
        <span className="mr-auto text-sm font-semibold">{m.panel.title}</span>
        {onAdd && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mr-1 h-6 w-6 p-0 pointer-coarse:size-11"
            onClick={onAdd}
            aria-label={m.panel.add}
            title={m.panel.add}
          >
            <IconMessagePlus size={16} aria-hidden="true" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 w-6 p-0 pointer-coarse:size-11"
          onClick={onClose}
          aria-label={m.panel.close}
        >
          <IconX size={16} aria-hidden="true" />
        </Button>
      </header>

      <div className="flex border-b">
        <TabButton
          active={tab === "open"}
          onClick={() => setTab("open")}
          label={m.panel.open(open.length + orphans.length)}
        />
        <TabButton
          active={tab === "resolved"}
          onClick={() => setTab("resolved")}
          label={m.panel.resolved(resolved.length)}
        />
      </div>

      <div className="flex-1 overflow-y-auto">
        <ul>
          {visible.map((t) => {
            const root = t.comments[0];
            if (!root) return null;
            return (
              <li key={t.id} className="border-b last:border-0">
                <button
                  type="button"
                  className="focus-ring flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors hover:bg-muted/50"
                  onClick={() => onJumpTo(t)}
                  aria-label={m.panel.jumpTo(root.author.username)}
                >
                  <div className="flex items-center gap-2">
                    <AuthorAvatar author={root.author} />
                    <strong className="text-xs font-medium">
                      {root.author.username}
                    </strong>
                    <time className="text-xs text-muted-foreground">
                      {formatRelativeTime(root.createdAt)}
                    </time>
                  </div>
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {mentionBodyToPlainText(root.body).split("\n")[0].slice(0, 80)}
                  </p>
                  {renderAnchorLabel && (
                    <div className="text-2xs text-muted-foreground">
                      {renderAnchorLabel(t)}
                    </div>
                  )}
                  {t.comments.length > 1 && (
                    <span className="text-xs text-muted-foreground">
                      {m.commentCount(t.comments.length)}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
          {visible.length === 0 && tab === "resolved" && (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground">
              {m.panel.noResolved}
            </li>
          )}
        </ul>

        {tab === "open" && orphans.length > 0 && renderOrphan && (
          <section aria-label={m.panel.orphanedSection} className="border-t">
            <h3 className="px-4 pt-3 text-xs font-medium text-muted-foreground">
              {m.orphaned}
            </h3>
            <ul>
              {orphans.map((t) => (
                <li key={t.id}>{renderOrphan(t)}</li>
              ))}
            </ul>
          </section>
        )}

        {tab === "open" && open.length === 0 && orphans.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            {m.panel.noOpen}
          </p>
        )}
      </div>
    </aside>
  );
}

function TabButton({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`focus-ring flex-1 border-b-2 px-3 py-2 text-xs font-medium transition-colors pointer-coarse:min-h-11 ${
        active
          ? "border-primary text-primary"
          : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
      onClick={onClick}
    >
      {label}
    </button>
  );
}
