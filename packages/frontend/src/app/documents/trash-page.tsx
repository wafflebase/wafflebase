import { useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { IconRestore, IconTrash, IconTrashX } from "@tabler/icons-react";

import {
  deleteDocumentForever,
  deleteDocumentsForever,
  fetchTrash,
  restoreDocument,
  type TrashedDocument,
} from "@/api/documents";
import { isAuthExpiredError } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { DateCell } from "./date-cell";
import { TYPE_META } from "./document-type-meta";
import { ListEmptyState } from "./list-empty-state";
import { documentsMessages } from "./messages";


/**
 * A row action that explains itself when the viewer may not use it. A
 * disabled button receives no pointer or focus events, so the tooltip hangs
 * off a focusable wrapper instead.
 */
function GatedAction({
  allowed,
  children,
}: {
  allowed: boolean;
  children: ReactNode;
}) {
  if (allowed) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="focus-ring inline-flex rounded-md">
          {children}
        </span>
      </TooltipTrigger>
      {/* Why a row's actions are disabled, shown on hover and focus. */}
      <TooltipContent>{documentsMessages().trash.cannotManage}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The workspace's Trash: documents moved there from the list, each with
 * Restore and Delete forever. Nothing here is purged on a schedule, so the
 * page never says it will be.
 */
export default function TrashPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const queryClient = useQueryClient();
  // The document (or, for "Empty trash", every manageable one) awaiting the
  // delete-forever confirm.
  const [confirming, setConfirming] = useState<
    { kind: "one"; doc: TrashedDocument } | { kind: "all" } | null
  >(null);

  const {
    data: trash = [],
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery<TrashedDocument[]>({
    queryKey: ["workspaces", workspaceId, "trash"],
    queryFn: () => fetchTrash(workspaceId!),
    enabled: !!workspaceId,
  });

  // Everything that lists documents hangs off these two prefixes — the
  // workspace lists, their folders and this Trash under ["workspaces"], the
  // all-workspaces list under ["documents"] — so a restore or a purge shows
  // up wherever the user goes next.
  const invalidateLists = () => {
    queryClient.invalidateQueries({ queryKey: ["documents"] });
    queryClient.invalidateQueries({ queryKey: ["workspaces"] });
  };

  const restoreMutation = useMutation({
    mutationFn: (doc: TrashedDocument) => restoreDocument(String(doc.id)),
    onSuccess: (_res, doc) =>
      toast.success(documentsMessages().trash.restoredOne(doc.title)),
    onError: (err) =>
      toast.error(
        userFacingError(err, documentsMessages().trash.restoreFailed),
      ),
    onSettled: invalidateLists,
  });

  const deleteForeverMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      if (ids.length === 1) await deleteDocumentForever(ids[0]);
      else await deleteDocumentsForever(ids);
    },
    onSuccess: (_res, ids) =>
      toast.success(documentsMessages().trash.deletedForever(ids.length)),
    onError: (err) =>
      toast.error(
        userFacingError(err, documentsMessages().trash.deleteForeverFailed),
      ),
    onSettled: () => {
      setConfirming(null);
      invalidateLists();
    },
  });

  const manageable = trash.filter((d) => d.canManage);
  const busy = restoreMutation.isPending || deleteForeverMutation.isPending;
  const t = documentsMessages().trash;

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
        title={t.loadFailed}
        error={error}
        onRetry={() => void refetch()}
        isRetrying={isFetching}
        noAccessMessage={documentsMessages().noAccess}
      />
    );
  }

  return (
    <div className="p-4 lg:p-6">
      <div className="flex flex-wrap items-center gap-2 py-4">
        <p className="text-sm text-muted-foreground">
          {t.intro}
        </p>
        {manageable.length > 0 && (
          <Button
            variant="outline"
            className="ml-auto text-destructive"
            disabled={busy}
            onClick={() => setConfirming({ kind: "all" })}
          >
            <IconTrashX className="h-4 w-4" />
            {t.empty}
          </Button>
        )}
      </div>

      {/* Empty, the header row has nothing to label, so the box holds the
          empty state alone rather than a lone Title / Deleted row. */}
      {trash.length === 0 ? (
        <div className="rounded-md border">
          <ListEmptyState
            icon={IconTrash}
            title={t.emptyTitle}
            hint={t.emptyHint}
            className="min-h-48"
          />
        </div>
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-full">{t.title}</TableHead>
                <TableHead className="hidden w-32 text-right sm:table-cell">
                  {t.deleted}
                </TableHead>
                <TableHead>
                  <span className="sr-only">{t.actions}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {trash.map((doc) => {
                const { Icon, color } = TYPE_META[doc.type];
                const allowed = doc.canManage === true;
                return (
                  <TableRow key={doc.id}>
                    <TableCell className="max-w-0">
                      <div className="flex min-w-0 items-center gap-2">
                        <Icon className={`h-4 w-4 shrink-0 ${color}`} />
                        <span className="truncate" title={doc.title}>
                          {doc.title}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <DateCell value={doc.deletedAt} />
                    </TableCell>
                    <TableCell>
                      {/* Icon-only below sm, so the `sm` size's 44px height
                          floor needs a matching width floor on a fingertip. */}
                      <div className="flex items-center justify-end gap-1">
                        <GatedAction allowed={allowed}>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="pointer-coarse:min-w-11"
                            disabled={!allowed || busy}
                            aria-label={t.restoreLabel(doc.title)}
                            onClick={() => restoreMutation.mutate(doc)}
                          >
                            <IconRestore className="h-4 w-4" />
                            <span className="hidden sm:inline">{t.restore}</span>
                          </Button>
                        </GatedAction>
                        <GatedAction allowed={allowed}>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive pointer-coarse:min-w-11"
                            disabled={!allowed || busy}
                            aria-label={t.deleteForeverLabel(doc.title)}
                            onClick={() => setConfirming({ kind: "one", doc })}
                          >
                            <IconTrashX className="h-4 w-4" />
                            <span className="hidden sm:inline">
                              {t.deleteForever}
                            </span>
                          </Button>
                        </GatedAction>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && !deleteForeverMutation.isPending) setConfirming(null);
        }}
      >
        {/* Radix puts initial focus on Cancel, so Enter on open is safe. */}
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming?.kind === "one"
                ? t.confirmOne(confirming.doc.title)
                : t.confirmAll}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {/* What "Delete forever" destroys, named so the confirm is not
                  a formality. */}
              {confirming?.kind === "one"
                ? t.loss
                : manageable.length < trash.length
                  ? t.confirmAllDescriptionPartial(manageable.length)
                  : t.confirmAllDescription(manageable.length)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteForeverMutation.isPending}>
              {documentsMessages().cancel}
            </AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              disabled={deleteForeverMutation.isPending}
              onClick={(e) => {
                // Keep the dialog up until the request settles, so a failure
                // is reported against the thing the user just confirmed.
                e.preventDefault();
                if (!confirming) return;
                deleteForeverMutation.mutate(
                  confirming.kind === "one"
                    ? [String(confirming.doc.id)]
                    : manageable.map((d) => String(d.id)),
                );
              }}
            >
              {confirming?.kind === "one" ? t.deleteForever : t.empty}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
