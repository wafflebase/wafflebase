import { useParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { IconUser } from "@tabler/icons-react";

import {
  ACTIVE_REFRESH_MS,
  activeDocumentsKey,
  fetchActiveDocuments,
} from "@/api/workspaces";
import { fetchFolders } from "@/api/folders";
import { isAuthExpiredError } from "@/api/auth";
import { LoadErrorState } from "@/components/load-error-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { Document, Folder } from "@/types/documents";
import { DocumentPresenceAvatars } from "./document-presence-avatars";
import { getDocumentPath } from "./document-list-utils";
import { TYPE_META } from "./document-type-meta";
import { ListEmptyState } from "./list-empty-state";

/**
 * Where a document lives, as one line: "Documents" at the workspace root,
 * otherwise the folder chain down to it ("Team / Q4"), so the two "Notes"
 * folders under different parents stay apart. A folder id that resolves to
 * nothing — folders still loading, or one this viewer cannot see — reads as
 * "—" rather than "Documents", which would claim the root and be wrong.
 *
 * The chain is walked here rather than imported from the documents list's
 * `folder-path`: a second lazy route importing that module hoists it out of
 * the list's chunk into one of its own, and the build sits at its chunk cap.
 */
function pathLabel(folders: Folder[], folderId: string | null): string {
  if (!folderId) return "Documents";
  const byId = new Map(folders.map((f) => [f.id, f]));
  const names: string[] = [];
  // `seen` guards a parent cycle in corrupt data, as `folderPath` does.
  const seen = new Set<string>();
  let cursor: string | null = folderId;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const folder = byId.get(cursor);
    if (!folder) break;
    names.unshift(folder.name);
    cursor = folder.parentId;
  }
  return names.length ? names.join(" / ") : "—";
}

/**
 * The workspace's "Active now": every document someone else currently has
 * open, so "which doc is everyone in?" is one click rather than a walk
 * through the folder tree. The server does the excluding — a document whose
 * only editor is you never arrives here.
 */
export default function ActivePage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();

  const {
    data: documents = [],
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery<Document[]>({
    queryKey: activeDocumentsKey(workspaceId ?? ""),
    queryFn: () => fetchActiveDocuments(workspaceId!),
    enabled: !!workspaceId,
    refetchInterval: ACTIVE_REFRESH_MS,
    refetchIntervalInBackground: false,
  });

  // Only for the Folder column: the list itself is workspace-wide, so
  // the folders are read once and reused across rows.
  const { data: folders = [] } = useQuery<Folder[]>({
    queryKey: ["workspaces", workspaceId, "folders"],
    queryFn: () => fetchFolders(workspaceId!),
    enabled: !!workspaceId,
  });

  if (isLoading) {
    return (
      <div className="p-4 lg:p-6 space-y-4">
        <Skeleton className="h-9 w-40" />
        <div className="rounded-md border p-4 space-y-3">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      </div>
    );
  }

  if (isError) {
    if (isAuthExpiredError(error)) return null;
    return (
      <LoadErrorState
        title="Couldn't load who's active."
        error={error}
        onRetry={() => void refetch()}
        isRetrying={isFetching}
        noAccessMessage="This workspace doesn't exist, or you no longer have access to it."
      />
    );
  }

  return (
    <div className="p-4 lg:p-6">
      <p className="py-4 text-sm text-muted-foreground">
        Documents your teammates have open right now. Updates every few
        seconds.
      </p>

      {documents.length === 0 ? (
        <div className="rounded-md border">
          <ListEmptyState
            icon={IconUser}
            title="No one else is in a document right now."
            hint="When a teammate opens a document, it shows up here with their avatar so you can join them."
            className="min-h-48"
          />
        </div>
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-full">Title</TableHead>
                <TableHead className="hidden w-48 sm:table-cell">
                  Folder
                </TableHead>
                <TableHead className="w-32 text-right">In the document</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {documents.map((doc) => {
                const { Icon, color } = TYPE_META[doc.type];
                return (
                  <TableRow key={doc.id}>
                    <TableCell className="max-w-0">
                      <div className="flex min-w-0 items-center gap-2">
                        <Icon className={`h-4 w-4 shrink-0 ${color}`} />
                        {/* A plain link, like the list's title: Enter opens
                            it, a modifier-click opens a new tab. */}
                        <Link
                          to={getDocumentPath(doc)}
                          className="focus-ring min-w-0 truncate rounded-xs"
                          title={doc.title}
                        >
                          {doc.title}
                        </Link>
                      </div>
                    </TableCell>
                    <TableCell className="hidden max-w-0 sm:table-cell">
                      <span className="block truncate text-sm text-muted-foreground">
                        {pathLabel(folders, doc.folderId ?? null)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <DocumentPresenceAvatars editors={doc.editors} />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
