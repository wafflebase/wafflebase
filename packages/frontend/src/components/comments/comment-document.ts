import { createContext, useContext } from "react";
import { useParams } from "react-router-dom";

/**
 * The document a comment surface shows, for Report and Block
 * (docs/design/report-and-block.md). An editor route (`/:type/:id`) names it
 * already. A share link (`/shared/:token`) does not, so the shared view
 * provides it here, with the token: a signed-in reader who is not a member
 * of the workspace reports through the link they are reading by.
 */
export interface CommentDocument {
  documentId: string;
  /** Set on a share link only; never used as the document id. */
  shareToken?: string;
}

export const CommentDocumentContext = createContext<CommentDocument | null>(
  null,
);

/** The provided document, else the editor route's, else none. */
export function useCommentDocument(): CommentDocument | null {
  const provided = useContext(CommentDocumentContext);
  const routeId = useParams().id;
  if (provided) return provided;
  return routeId ? { documentId: routeId } : null;
}
