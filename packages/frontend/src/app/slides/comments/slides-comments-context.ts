import { createContext, useContext, type MutableRefObject } from "react";
import type { ResolvedSlideAnchor } from "@wafflebase/slides";

import type { MentionMember } from "@/components/comments/components/CommentComposer";
import type { CommentThreads } from "@/components/comments/use-comment-threads";
import type { SlideAnchor, Thread } from "@/types/comments";

/** Where a thread shows now, with the place of its slide in the deck. */
export type ThreadPlace = Pick<ResolvedSlideAnchor, "point" | "orphan" | "quote"> & {
  /** `undefined` once the slide is deleted. */
  slideIndex?: number;
};

/** What a new thread is about; see `slideAnchorAt`. */
export interface CommentTarget {
  slideId: string;
  elementId?: string;
  point?: { x: number; y: number };
}

/** What the mounted slide view does for the comments. */
export interface SlidesCommentsView {
  showSlide(slideId: string): void;
  /** The slide on screen, and the element selected or being edited on it. */
  current(): CommentTarget | null;
}

export interface SlidesComments extends CommentThreads<SlideAnchor> {
  /** Threads can be read by everyone; only these readers write. */
  canComment: boolean;
  currentUserId?: string;
  members: MentionMember[];
  /** By thread id. */
  places: ReadonlyMap<string, ThreadPlace>;
  slideHeight: number;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  activeThreadId: string | null;
  /** Open the panel on a thread and show its slide. */
  openThread: (thread: Thread<SlideAnchor>) => void;
  /** Back from a thread to the list. */
  closeThread: () => void;
  /** The thread being written. */
  pending: SlideAnchor | null;
  /** Open the composer; without a target, on what is current in the view. */
  startComment: (target?: CommentTarget) => void;
  cancelComment: () => void;
  submitComment: (body: string) => Promise<void>;
  /** Filled by the mounted slide view. */
  viewRef: MutableRefObject<SlidesCommentsView | null>;
}

export const SlidesCommentsContext = createContext<SlidesComments | null>(null);

/** The deck's comments, or `null` outside a `SlidesCommentsProvider`. */
export function useSlidesComments(): SlidesComments | null {
  return useContext(SlidesCommentsContext);
}
