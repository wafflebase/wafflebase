import { useQuery } from "@tanstack/react-query";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { readLastSection } from "@/app/workspaces/last-section";
import { workspaceDocumentsPath } from "@/app/workspaces/workspace-paths";

/**
 * `/w/:workspaceId` — the workspace home. It renders nothing of its own and
 * replaces itself, so Back never returns to it:
 *
 * 1. A `folder` query is an old documents link: forward it, whole query
 *    string kept, to the documents list.
 * 2. A workspace without chat (the default; an owner turns it on) goes to
 *    the documents list.
 * 3. Otherwise go where the person last worked in this workspace (Chat
 *    until they choose Documents; see `last-section.ts`).
 *
 * The redirect keeps the slug or id the URL used. The memory is keyed by the
 * workspace's id, so the slug is resolved first; a workspace that does not
 * resolve goes to the documents list, which is where a missing or forbidden
 * workspace says so. See docs/design/chat-first-workspace.md.
 */
export default function WorkspaceHome() {
  const { workspaceId: workspaceRef = "" } = useParams<{
    workspaceId: string;
  }>();
  const { search } = useLocation();
  const isFolderLink = new URLSearchParams(search).has("folder");

  const { data: workspaces, isPending, isFetching } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
    enabled: !isFolderLink,
  });

  const documents = workspaceDocumentsPath(workspaceRef);
  if (isFolderLink) return <Navigate to={documents + search} replace />;
  if (isPending) return null;

  const workspace = workspaces?.find(
    (w) => w.slug === workspaceRef || w.id === workspaceRef,
  );
  // A workspace just created or joined is missing from a list cached before
  // it; the refetch that mount (or the creator's invalidate) started knows it.
  if (!workspace && isFetching) return null;
  if (!workspace) return <Navigate to={documents} replace />;

  if (!workspace.chatEnabled) return <Navigate to={documents} replace />;

  const section = readLastSection(workspace.id);
  return (
    <Navigate
      to={section === "documents" ? documents : `/w/${workspaceRef}/chat`}
      replace
    />
  );
}
