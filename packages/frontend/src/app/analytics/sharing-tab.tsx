import { useQuery } from "@tanstack/react-query";

import { isAuthExpiredError } from "@/api/auth";
import { getWorkspaceSharing } from "@/api/workspace-insights";
import { LoadErrorState } from "@/components/load-error-state";
import { Loader } from "@/components/loader";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatExactDate,
  formatFullDateTime,
} from "@/app/documents/document-list-utils";
import { formatCount } from "./format";
import {
  DocumentLink,
  EmptyNote,
  ListNote,
  RefreshFailedNote,
  Section,
} from "./insight-parts";
import { Stat } from "./stat";
import { analyticsMessages } from "./messages";

/** "viewer" → "Viewer links". */
function roleLabel(role: string): string {
  const t = analyticsMessages().sharing;
  return (
    t.roleLinks[role] ??
    t.otherRoleLinks(`${role.charAt(0).toUpperCase()}${role.slice(1)}`)
  );
}

/** "viewer" → "Viewer". */
function roleName(role: string): string {
  return (
    analyticsMessages().sharing.roles[role] ??
    `${role.charAt(0).toUpperCase()}${role.slice(1)}`
  );
}

/**
 * The Sharing tab (workspace owners only): which share links are live,
 * with what role, and when they expire.
 */
export function SharingTab({ workspaceId }: { workspaceId: string }) {
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ["workspaces", workspaceId, "analytics", "sharing"],
    queryFn: () => getWorkspaceSharing(workspaceId),
    retry: false,
  });
  const m = analyticsMessages();
  const t = m.sharing;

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

  return (
    <div className="space-y-6">
      {error && (
        <RefreshFailedNote
          onRetry={() => void refetch()}
          isRetrying={isFetching}
        />
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label={t.shareLinks} value={data.totalLinks} />
        <Stat label={t.neverExpiring} value={data.neverExpiring} />
        <Stat label={t.expiringSoon} value={data.expiringSoon} />
        {data.byRole.map((r) => (
          <Stat key={r.role} label={roleLabel(r.role)} value={r.count} />
        ))}
      </div>

      <Section title={t.links}>
        {data.links.length === 0 ? (
          <EmptyNote>{t.noLinks}</EmptyNote>
        ) : (
          <>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-full">{m.columns.document}</TableHead>
                  <TableHead>{m.columns.role}</TableHead>
                  <TableHead className="hidden sm:table-cell">
                    {m.columns.createdBy}
                  </TableHead>
                  <TableHead className="hidden sm:table-cell">
                    {m.columns.created}
                  </TableHead>
                  <TableHead>{m.columns.expires}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.links.map((link) => (
                  <TableRow key={link.id}>
                    <TableCell className="max-w-0">
                      <DocumentLink doc={link.document} />
                    </TableCell>
                    <TableCell>{roleName(link.role)}</TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {link.creator ?? "—"}
                    </TableCell>
                    <TableCell
                      className="hidden sm:table-cell"
                      title={formatFullDateTime(link.createdAt)}
                    >
                      {formatExactDate(link.createdAt)}
                    </TableCell>
                    <TableCell
                      title={
                        link.expiresAt
                          ? formatFullDateTime(link.expiresAt)
                          : undefined
                      }
                    >
                      {link.expiresAt ? formatExactDate(link.expiresAt) : t.never}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {data.totalLinks > data.links.length && (
            <ListNote>
              {t.showingRecent(
                formatCount(data.links.length),
                formatCount(data.totalLinks),
              )}
            </ListNote>
          )}
          </>
        )}
      </Section>
    </div>
  );
}
