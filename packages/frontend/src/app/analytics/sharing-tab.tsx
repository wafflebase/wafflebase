import { useQuery } from "@tanstack/react-query";

import { getWorkspaceSharing } from "@/api/workspace-insights";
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
import { DocumentLink, EmptyNote, Section } from "./insight-parts";
import { Stat } from "./stat";

/** "viewer" → "Viewer links". */
function roleLabel(role: string): string {
  return `${role.charAt(0).toUpperCase()}${role.slice(1)} links`;
}

/**
 * The Sharing tab (workspace owners only): which share links are live,
 * with what role, and when they expire.
 */
export function SharingTab({ workspaceId }: { workspaceId: string }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["workspaces", workspaceId, "analytics", "sharing"],
    queryFn: () => getWorkspaceSharing(workspaceId),
    retry: false,
  });

  if (isLoading) return <Loader />;
  if (error) return <p>Couldn't load share links.</p>;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Share links" value={data.totalLinks} />
        <Stat label="Never expiring" value={data.neverExpiring} />
        <Stat label="Expiring in 7 days" value={data.expiringSoon} />
        {data.byRole.map((r) => (
          <Stat key={r.role} label={roleLabel(r.role)} value={r.count} />
        ))}
      </div>

      <Section title="Links">
        {data.links.length === 0 ? (
          <EmptyNote>No share links yet.</EmptyNote>
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Document</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="hidden sm:table-cell">
                    Created by
                  </TableHead>
                  <TableHead className="hidden sm:table-cell">Created</TableHead>
                  <TableHead>Expires</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.links.map((link) => (
                  <TableRow key={link.id}>
                    <TableCell className="max-w-40 sm:max-w-72">
                      <DocumentLink doc={link.document} />
                    </TableCell>
                    <TableCell className="capitalize">{link.role}</TableCell>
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
                      {link.expiresAt ? formatExactDate(link.expiresAt) : "Never"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>
    </div>
  );
}
