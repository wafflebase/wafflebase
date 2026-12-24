import type { Document } from "@yorkie-js/react";

import {
  MapCommentStore,
  type MapCommentStoreOptions,
} from "@/components/comments/map-comment-store.ts";
import type { BoardAnchor } from "@/types/comments.ts";
import type { YorkieBoardRoot } from "@/types/board-document.ts";

export { toYorkieMs } from "@/components/comments/map-comment-store.ts";

export function copyBoardAnchor(a: BoardAnchor): BoardAnchor {
  const copy: BoardAnchor = { kind: "board", x: Number(a.x), y: Number(a.y) };
  if (a.elementId !== undefined) copy.elementId = a.elementId;
  if (a.u !== undefined) copy.u = Number(a.u);
  if (a.v !== undefined) copy.v = Number(a.v);
  return copy;
}

/** Board comment threads; see {@link MapCommentStore}. */
export class BoardCommentStore extends MapCommentStore<BoardAnchor, YorkieBoardRoot> {
  constructor(doc: Document<YorkieBoardRoot>, opts?: MapCommentStoreOptions) {
    super(doc, { kind: "board", copy: copyBoardAnchor }, opts);
  }
}
