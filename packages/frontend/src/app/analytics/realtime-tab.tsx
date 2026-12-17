import { useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

import { isAuthExpiredError } from "@/api/auth";
import { fetchFolders } from "@/api/folders";
import {
  getWorkspaceRealtime,
  RECENTLY_EDITED_LIMIT,
  workspaceRealtimeKey,
  type InsightDocument,
} from "@/api/workspace-insights";
import { AvatarStack, type AvatarStackUser } from "@/components/avatar-stack";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { LoadErrorState } from "@/components/load-error-state";
import { Loader } from "@/components/loader";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatRelativeTime } from "@/app/documents/document-list-utils";
import type { Folder } from "@/types/documents";
import { folderLabel } from "./folder-label";
import {
  DocumentLink,
  EmptyNote,
  ListNote,
  RefreshFailedNote,
  Section,
} from "./insight-parts";
import { Stat } from "./stat";
import { analyticsMessages } from "./messages";

/** How often the tab re-reads while it is on screen. */
const REALTIME_POLL_MS = 20_000;

/**
 * The Realtime tab: which documents teammates are in right now, and what
 * was edited in the last 30 minutes. Polls while visible; the chat stream's
 * presence and location frames also invalidate it (`use-chat-stream.ts`).
 *
 * `workspaceId` is the resolved id, never the URL slug, so those
 * invalidations find this query.
 */
export function RealtimeTab({ workspaceId }: { workspaceId: string }) {
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: workspaceRealtimeKey(workspaceId),
    queryFn: () => getWorkspaceRealtime(workspaceId),
    refetchInterval: REALTIME_POLL_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const { data: folders } = useQuery<Folder[]>({
    queryKey: ["workspaces", workspaceId, "folders"],
    queryFn: () => fetchFolders(workspaceId),
  });
  const { members } = useWorkspaceMembersQuery(workspaceId);
  const people = useMemo(
    () => new Map(members.map((m) => [m.userId, m])),
    [members],
  );
  const m = analyticsMessages();
  const t = m.realtime;

  // A failed poll keeps the last snapshot on screen (with a note below);
  // only a first load that fails replaces the tab.
  if (error && !data) {
    if (isAuthExpiredError(error)) return null;
    return (
      <LoadErrorState
        title={t.loadFailed}
        error={error}
        onRetry={() => void refetch()}
        isRetrying={isFetching}
        noAccessMessage={m.noAccess}
      />
    );
  }
  if (!data) return <Loader />;

  const inDocument = new Set(data.documents.flatMap((d) => d.userIds)).size;

  const stackUsers = (userIds: number[]): AvatarStackUser[] =>
    userIds.map((id) => {
      const member = people.get(String(id));
      return {
        key: String(id),
        username: member?.username ?? t.someone,
        photo: member?.photo,
      };
    });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label={t.onlineNow} value={data.othersOnline} />
        <Stat label={t.inDocument} value={inDocument} />
        {/* Also counts people on another workspace's document and people
            hiding which document they are in. */}
        <Stat label={t.elsewhere} value={data.othersElsewhere} />
        {data.shareViewersNow !== null && (
          <Stat label={t.shareViewers} value={data.shareViewersNow} />
        )}
      </div>

      <Section title={t.inDocumentsNow}>
        {data.documents.length === 0 ? (
          <EmptyNote>{t.noneOpen}</EmptyNote>
        ) : (
          <ul className="divide-y rounded-md border">
            {data.documents.map((doc) => (
              <DocumentRow
                key={doc.id}
                doc={doc}
                folders={folders}
                aside={<People users={stackUsers(doc.userIds)} />}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section title={t.recentlyEdited}>
        {data.recentlyEdited.length === 0 ? (
          <EmptyNote>{t.noneEdited}</EmptyNote>
        ) : (
          <>
            <ul className="divide-y rounded-md border">
              {data.recentlyEdited.map((doc) => (
                <DocumentRow
                  key={doc.id}
                  doc={doc}
                  folders={folders}
                  aside={
                    <span className="shrink-0 text-sm text-muted-foreground">
                      {formatRelativeTime(doc.updatedAt)}
                    </span>
                  }
                />
              ))}
            </ul>
            {data.recentlyEdited.length >= RECENTLY_EDITED_LIMIT && (
              <ListNote>{t.showingRecent(RECENTLY_EDITED_LIMIT)}</ListNote>
            )}
          </>
        )}
      </Section>

      <div className="space-y-1 text-xs text-muted-foreground">
        <p>{t.pollNote}</p>
        {error && (
          <RefreshFailedNote
            onRetry={() => void refetch()}
            isRetrying={isFetching}
          >
            {m.refreshFailedSince(formatRelativeTime(data.generatedAt))}
          </RefreshFailedNote>
        )}
      </div>
    </div>
  );
}

/** A document's link and folder path, with something on the right. */
function DocumentRow({
  doc,
  folders,
  aside,
}: {
  doc: InsightDocument;
  folders: Folder[] | undefined;
  aside: ReactNode;
}) {
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0 space-y-0.5">
        <DocumentLink doc={doc} />
        <p className="truncate pl-6 text-xs text-muted-foreground">
          {folderLabel(folders, doc.folderId)}
        </p>
      </div>
      {aside}
    </li>
  );
}

/** Who is in a document: up to three faces, then a count. */
function People({ users }: { users: AvatarStackUser[] }) {
  return (
    <div
      role="group"
      aria-label={users.map((u) => u.username).join(", ")}
      className="inline-flex shrink-0"
    >
      <AvatarStack
        users={users}
        size={24}
        maxVisible={3}
        renderAvatar={(user, avatar) => (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">{avatar}</span>
            </TooltipTrigger>
            <TooltipContent>{user.username}</TooltipContent>
          </Tooltip>
        )}
      />
    </div>
  );
}
