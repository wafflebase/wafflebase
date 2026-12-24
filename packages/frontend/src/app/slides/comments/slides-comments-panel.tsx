import { IconMessage } from "@tabler/icons-react";

import { CommentSidePanel } from "@/components/comments/components/CommentSidePanel";
import { CommentThreadPanel } from "@/components/comments/components/CommentThreadPanel";
import { HeaderPanelToggle } from "@/components/site-header";
import type { SlideAnchor, Thread } from "@/types/comments";
import { slidesMessages } from "../slides.messages";
import { useSlidesComments, type SlidesComments } from "./slides-comments-context";

/** Header toggle beside History / Share, like the other editors. */
export function SlidesCommentsToggle() {
  const comments = useSlidesComments();
  if (!comments) return null;
  return (
    <HeaderPanelToggle
      icon={IconMessage}
      panel="comments"
      pressed={comments.panelOpen}
      onPressedChange={comments.setPanelOpen}
    />
  );
}

function placeLabel(comments: SlidesComments, thread: Thread<SlideAnchor>): string {
  const msg = slidesMessages();
  const place = comments.places.get(thread.id);
  if (!place) return "";
  if (place.slideIndex === undefined) return msg.commentOnDeletedSlide;
  const slide = msg.slideN(place.slideIndex + 1);
  if (place.orphan) return msg.commentOnDeletedObject(slide);
  if (!place.quote) return slide;
  const text = place.quote.replace(/\s+/g, " ").trim();
  return `${slide} · “${text.length > 60 ? `${text.slice(0, 60)}…` : text}”`;
}

/** The deck's threads, or the one that is open. */
export function SlidesCommentsPanel() {
  const comments = useSlidesComments();
  if (!comments?.panelOpen) return null;
  const { threads, activeThreadId, canComment, closeThread } = comments;
  const close = () => {
    comments.setPanelOpen(false);
    closeThread();
  };
  const active = threads.find((t) => t.id === activeThreadId);
  if (!active) {
    return (
      <CommentSidePanel
        threads={threads}
        onJumpTo={comments.openThread}
        onClose={close}
        onAdd={canComment ? () => comments.startComment() : undefined}
        renderAnchorLabel={(t) => placeLabel(comments, t)}
      />
    );
  }
  return (
    <CommentThreadPanel
      thread={active}
      label={placeLabel(comments, active)}
      onBack={closeThread}
      onClose={close}
      currentUserId={comments.currentUserId}
      readOnly={!canComment}
      members={comments.members}
      onReply={(body) => comments.addReply(active.id, body)}
      onResolveToggle={() => comments.setResolved(active.id, !active.resolved)}
      onEdit={(commentId, body) => comments.editComment(active.id, commentId, body)}
      onDelete={async (commentId) => {
        const wasRoot = commentId === active.comments[0]?.id;
        await comments.deleteComment(active.id, commentId);
        if (wasRoot) closeThread();
      }}
    />
  );
}
