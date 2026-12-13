import { useQuery } from "@tanstack/react-query";
import { fetchRecentWorkspaceDocuments } from "@/api/workspaces";
import type { Document } from "@/types/documents";
import { RecentsRow } from "./recents-row";

/** How many cards the row shows; the endpoint returns exactly these. */
const RECENTS = 6;

/**
 * The Recents row for a workspace root, fed from the whole workspace rather
 * than the folder list beside it: the root list holds only the root's
 * documents, so a workspace organized into folders would otherwise show no
 * recents at all, or just repeat the list's first rows.
 *
 * Its own component so its query (and its slower poll) re-renders only the
 * row, never the list. The key sits under the workspace's documents prefix,
 * so the list's invalidations and the thumbnail cache patch reach it too.
 */
export function WorkspaceRecents({
  workspaceId,
  onOpen,
}: {
  workspaceId: string;
  onOpen: (doc: Document) => void;
}) {
  const { data } = useQuery<Document[]>({
    queryKey: ["workspaces", workspaceId, "documents", "@recent"],
    queryFn: () => fetchRecentWorkspaceDocuments(workspaceId, RECENTS),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  if (!data) return null;
  return (
    // `empty:hidden`: the row renders nothing for a small workspace, and
    // its spacing must go with it.
    <div className="pb-4 empty:hidden">
      <RecentsRow docs={data} onOpen={onOpen} max={RECENTS} />
    </div>
  );
}
