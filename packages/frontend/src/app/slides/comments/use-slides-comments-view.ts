import { useEffect, useRef } from "react";
import type { ContextMenuItem, SlidesEditor } from "@wafflebase/slides";
import { isEditableTarget, matchesAny } from "@wafflebase/core/keymap";

import { commentsMessages } from "@/components/comments/messages";
import { useSlidesComments } from "./slides-comments-context";

/** The same chord as on a board. */
const COMMENT_SHORTCUT = "Mod+Alt+M";

/** The "Comment" entry of the canvas and element menus. */
export type CommentMenuItems = (hit: {
  at: { x: number; y: number };
  elementId?: string;
}) => ContextMenuItem[];

/**
 * Connect a mounted slide view to the deck's comments: how to show a slide,
 * what a new thread is about, and {@link COMMENT_SHORTCUT}. Returns the menu
 * entries, which read the live state when the menu opens, so the editor can
 * take them once at mount.
 */
export function useSlidesCommentsView({
  editor,
  slideId,
  showSlide,
}: {
  /** The editor that has the keyboard; `null` in a view without one. */
  editor: SlidesEditor | null;
  slideId: string | undefined;
  showSlide: (slideId: string) => void;
}): CommentMenuItems {
  const comments = useSlidesComments();
  const live = { comments, editor, slideId, showSlide };
  const liveRef = useRef(live);
  liveRef.current = live;

  const viewRef = comments?.viewRef;
  useEffect(() => {
    if (!viewRef) return;
    viewRef.current = {
      showSlide: (id) => liveRef.current.showSlide(id),
      current: () => {
        const { editor, slideId } = liveRef.current;
        if (!slideId) return null;
        const elementId = editor?.getEditingElementId() ?? editor?.getSelection()[0];
        return { slideId, ...(elementId && { elementId }) };
      },
    };
    return () => {
      viewRef.current = null;
    };
  }, [viewRef]);

  useEffect(() => {
    if (!editor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!matchesAny(e, [COMMENT_SHORTCUT]) || e.repeat) return;
      const { comments } = liveRef.current;
      if (!comments?.canComment) return;
      // Another field's key, unless it is the text box on the slide.
      if (isEditableTarget(e.target) && !editor.isTextEditing()) return;
      e.preventDefault();
      e.stopPropagation();
      comments.startComment();
      if (editor.isTextEditing()) editor.exitTextEditing();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [editor]);

  const itemsRef = useRef<CommentMenuItems>(({ at, elementId }) => {
    const { comments, slideId } = liveRef.current;
    if (!comments?.canComment || !slideId) return [];
    return [
      { label: "---", run: () => undefined },
      {
        label: commentsMessages().comment,
        run: () =>
          liveRef.current.comments?.startComment({ slideId, elementId, point: at }),
      },
    ];
  });
  return itemsRef.current;
}
