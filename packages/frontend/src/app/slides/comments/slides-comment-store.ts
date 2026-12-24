import type { Document } from "@yorkie-js/react";
import { readSlideAnchor, type SlideCommentThread } from "@wafflebase/slides";

import {
  MapCommentStore,
  toYorkieMs,
  type MapCommentStoreOptions,
} from "@/components/comments/map-comment-store.ts";
import type { SlideAnchor } from "@/types/comments.ts";
import type { YorkieSlidesRoot } from "@/types/slides-document.ts";

/** A plain copy; peers write anchors, so each field is checked. */
export function copySlideAnchor(a: SlideAnchor): SlideAnchor {
  return (
    readSlideAnchor({
      kind: a.kind,
      slideId: a.slideId,
      elementId: a.elementId,
      u: a.u,
      v: a.v,
      x: a.x,
      y: a.y,
      text: a.text,
    }) ?? { kind: "slides", slideId: "" }
  );
}

/** The comment threads of a deck; see {@link MapCommentStore}. */
export class SlidesCommentStore extends MapCommentStore<SlideAnchor, YorkieSlidesRoot> {
  constructor(doc: Document<YorkieSlidesRoot>, opts?: MapCommentStoreOptions) {
    super(doc, { kind: "slides", copy: copySlideAnchor }, opts);
  }
}

/**
 * Write the threads of an imported file into `root`. Nobody is notified: their
 * authors and mentions are plain names (`readImportedComments`).
 */
export function writeImportedComments(
  root: YorkieSlidesRoot,
  threads: readonly SlideCommentThread[],
): void {
  if (threads.length === 0) return;
  if (!root.comments) root.comments = {};
  for (const t of threads) {
    root.comments[t.id] = {
      ...t,
      createdAt: toYorkieMs(t.createdAt),
      comments: t.comments.map((c) => ({ ...c, createdAt: toYorkieMs(c.createdAt) })),
    };
  }
}
