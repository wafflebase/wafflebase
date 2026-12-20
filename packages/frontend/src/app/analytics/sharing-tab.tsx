import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { isAuthExpiredError } from "@/api/auth";
import { revokeWorkspaceShareLinks } from "@/api/share-links";
import { getWorkspaceSharing } from "@/api/workspace-insights";
import { LoadErrorState } from "@/components/load-error-state";
import { Loader } from "@/components/loader";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
 * with what role, and when they expire. Picked links are revoked together
 * in one `POST /workspaces/:id/share-links/revoke`, so a large pick spends
 * one request of the rate limit rather than one per link.
 */
export function SharingTab({ workspaceId }: { workspaceId: string }) {
  const queryKey = ["workspaces", workspaceId, "analytics", "sharing"];
  const { data, error, refetch, isFetching } = useQuery({
    queryKey,
    queryFn: () => getWorkspaceSharing(workspaceId),
    retry: false,
  });
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  // Picks follow the list: when new data arrives, drop the ids it no longer
  // holds (revoked elsewhere, expired, pushed out of the capped window), so a
  // link that later re-enters the list does not come back checked. Adjusted
  // while rendering, per React's "storing information from previous renders".
  const [pickedFor, setPickedFor] = useState(data);
  if (pickedFor !== data) {
    setPickedFor(data);
    const listed = new Set(data?.links.map((l) => l.id));
    if ([...picked].some((id) => !listed.has(id))) {
      setPicked(new Set([...picked].filter((id) => listed.has(id))));
    }
  }
  const [confirming, setConfirming] = useState(false);
  const m = analyticsMessages();
  const t = m.sharing;

  const revokeMutation = useMutation({
    mutationFn: (ids: string[]) => revokeWorkspaceShareLinks(workspaceId, ids),
    onSuccess: ({ revoked }) => {
      // The server's count: links already gone by now are not counted.
      toast.success(t.revoked(revoked, formatCount(revoked)));
      setPicked(new Set());
      setConfirming(false);
    },
    onError: () => {
      // Keep the picks so a retry is one click away.
      toast.error(t.revokeFailed);
      setConfirming(false);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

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

  // In list order; `picked` holds only listed ids (pruned above).
  const selected = data.links.filter((l) => picked.has(l.id)).map((l) => l.id);
  const allPicked = selected.length === data.links.length;
  const busy = revokeMutation.isPending;
  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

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

      <Section
        title={t.links}
        action={
          selected.length > 0 && (
            <div className="flex items-center gap-1">
              {/* Phones drop the count: the header box still shows it. */}
              <span className="mr-2 hidden text-sm text-muted-foreground sm:inline">
                {t.selectedCount(formatCount(selected.length))}
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => setPicked(new Set())}
              >
                {t.clearSelection}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => setConfirming(true)}
              >
                {t.revokeSelected}
              </Button>
            </div>
          )
        }
      >
        {data.links.length === 0 ? (
          <EmptyNote>{t.noLinks}</EmptyNote>
        ) : (
          <>
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-0">
                      {/* Rows are about 36px tall, so a 36px hit area
                          never reaches the next row's box. */}
                      <Checkbox
                        className="after:absolute after:-inset-2.5"
                        checked={
                          allPicked
                            ? true
                            : selected.length > 0
                              ? "indeterminate"
                              : false
                        }
                        disabled={busy}
                        onCheckedChange={() =>
                          setPicked(
                            allPicked
                              ? new Set()
                              : new Set(data.links.map((l) => l.id)),
                          )
                        }
                        aria-label={t.selectAll}
                      />
                    </TableHead>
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
                    <TableRow
                      key={link.id}
                      data-state={picked.has(link.id) ? "selected" : undefined}
                    >
                      <TableCell>
                        <Checkbox
                          className="after:absolute after:-inset-2.5"
                          checked={picked.has(link.id)}
                          disabled={busy}
                          onCheckedChange={(v) => toggle(link.id, v === true)}
                          aria-label={t.selectLink(
                            link.document.title || m.untitled,
                          )}
                        />
                      </TableCell>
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
                        {link.expiresAt
                          ? formatExactDate(link.expiresAt)
                          : t.never}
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

      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirming(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t.revokeTitle(selected.length, formatCount(selected.length))}
            </AlertDialogTitle>
            <AlertDialogDescription>{t.revokeDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t.cancel}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              disabled={busy}
              onClick={(e) => {
                // Keep the dialog up until the request settles.
                e.preventDefault();
                revokeMutation.mutate(selected);
              }}
            >
              {t.revoke}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
