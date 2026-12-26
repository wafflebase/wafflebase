import { useEffect, useLayoutEffect, useRef } from "react";
import { isImeKeyEvent } from "@wafflebase/core/keymap";

import {
  CommentComposer,
  type MentionMember,
} from "@/components/comments/components/CommentComposer";
import { CommentSheet } from "@/components/comments/components/CommentSheet";
import { CommentThreadCard } from "@/components/comments/components/CommentThreadCard";
import { usePhoneViewport } from "@/hooks/use-phone-viewport";
import type { CommentAuthor } from "@/types/comments";
import type { Thread } from "@wafflebase/sheets";
import { spreadsheetMessages } from "../../messages";

type Props = {
  threads: Thread[];
  currentUser: CommentAuthor | null;
  members?: MentionMember[];
  onAddThread: (body: string) => Promise<void>;
  onReply: (threadId: string, body: string) => Promise<void>;
  onResolve: (threadId: string) => Promise<void>;
  onEditComment: (
    threadId: string,
    commentId: string,
    body: string,
  ) => Promise<void>;
  onDeleteComment: (threadId: string, commentId: string) => Promise<void>;
  onClose: () => void;
  /**
   * Suppress every write affordance even when there *is* a signed-in author.
   * A viewer-role share link mounts the sheet read-only, and being signed in
   * is not authority over somebody else's document — without this the
   * composer, reply box and resolve/edit/delete menu all stayed live and each
   * one writes the CRDT root.
   */
  readOnly?: boolean;
  /**
   * On a phone, the client y the sheet reaches up to, as it opens and moves:
   * the host scrolls the active cell above it.
   */
  onCover?: (top: number) => void;
};

/**
 * Popover listing all open threads on the active cell, with the
 * empty-state composer to start a new one. The per-thread layout
 * (header avatar, hover-reveal Edit/Delete, indented replies,
 * always-visible reply composer) is delegated to the shared
 * `CommentThreadCard` so docs and sheets render the same card. Only
 * the outer multi-thread scaffold and the cell-anchored dismiss
 * behavior live here. On a phone it is a `CommentSheet`.
 */
export function CommentPopover({
  threads,
  currentUser,
  members,
  onAddThread,
  onReply,
  onResolve,
  onEditComment,
  onDeleteComment,
  onClose,
  readOnly = false,
  onCover,
}: Props) {
  const isReadOnly = readOnly || currentUser === null;
  const popoverRef = useRef<HTMLDivElement>(null);
  const phone = usePhoneViewport();

  // Never taller than the grid it is placed in, which the keyboard shortens:
  // past that it scrolls. The host places it once, so a grid shortened after
  // that lifts it back inside. Every commit, as the host may have moved it; a
  // layout effect, so the host measures the clamped height.
  useLayoutEffect(() => {
    const popover = popoverRef.current;
    const wrapper = popover?.offsetParent as HTMLElement | null | undefined;
    const area = wrapper?.parentElement;
    if (!popover || !wrapper || !area) return;
    const clamp = () => {
      const room = area.clientHeight - 8;
      popover.style.maxHeight = `${Math.max(120, room - 8)}px`;
      const over = wrapper.offsetTop + popover.offsetHeight - room;
      const lift = Math.min(over, wrapper.offsetTop - 8);
      popover.style.translate = lift > 0 ? `0 ${-lift}px` : "";
    };
    clamp();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(clamp);
    observer.observe(area);
    observer.observe(popover);
    return () => observer.disconnect();
  });

  // Dismiss on outside click. Skip clicks inside Radix portals (dropdown
  // menus, tooltips, etc.) so picking Edit / Delete from the "more"
  // menu doesn't unmount the popover before the item runs.
  useEffect(() => {
    function handler(e: MouseEvent) {
      const target = e.target as Element | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (
        target.closest('[role="menu"]') ||
        target.closest('[role="dialog"]') ||
        target.closest('[data-radix-popper-content-wrapper]')
      ) {
        return;
      }
      onClose();
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [onClose]);

  // Dismiss on Escape — unless an inner control already consumed it (the
  // composer closing its mention list, a Radix menu closing itself) or an
  // IME composition is cancelling.
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if (e.defaultPrevented || isImeKeyEvent(e)) return;
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  const t = spreadsheetMessages().comments;

  const content = (
    <>
      {threads.map((thread, threadIdx) => (
        <div
          key={thread.id}
          className="first:pt-0 [&:not(:first-child)]:border-t [&:not(:first-child)]:pt-3"
        >
          <CommentThreadCard
            thread={thread}
            currentUserId={currentUser?.userId}
            readOnly={isReadOnly}
            autoFocusReply={threadIdx === 0}
            members={members}
            onReply={(body) => onReply(thread.id, body)}
            onResolveToggle={() => onResolve(thread.id)}
            onEdit={(commentId, body) => onEditComment(thread.id, commentId, body)}
            onDelete={(commentId) => onDeleteComment(thread.id, commentId)}
          />
        </div>
      ))}

      {threads.length === 0 && !isReadOnly && (
        <CommentComposer
          submitLabel={t.submit}
          onSubmit={(body) => onAddThread(body)}
          autoFocus
          members={members}
        />
      )}

      {isReadOnly && threads.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {currentUser === null ? t.signInToComment : t.viewOnly}
        </p>
      )}
    </>
  );

  if (phone) {
    return (
      <CommentSheet label={t.label} onClose={onClose} onCover={onCover}>
        <div className="flex flex-col gap-3">{content}</div>
      </CommentSheet>
    );
  }
  return (
    <div
      ref={popoverRef}
      className="flex w-80 flex-col gap-3 overflow-y-auto overscroll-contain rounded-lg border bg-background p-4 shadow-lg"
      role="dialog"
      aria-label={t.label}
    >
      {content}
    </div>
  );
}
