import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  fetchOAuthGrants,
  revokeOAuthGrant,
  uriHost,
  type OAuthGrant,
} from "@/api/oauth";
import { HttpError, userFacingError } from "@/api/http-error";
import { intlLocale } from "@/lib/i18n/format";
import { settingsMessages } from "./messages";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const GRANTS_KEY = ["oauth", "grants"] as const;

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(intlLocale());

/** "Read only" or "Read & write", for a grant's scopes. */
function accessLabel(scopes: readonly string[]): string {
  const t = settingsMessages().connectedApps;
  return scopes.includes("write") ? t.readWrite : t.readOnly;
}

/**
 * "Connected apps" in account settings (docs/design/remote-mcp.md): the
 * agents the user approved on the consent page, one row per app and
 * workspace, and Disconnect. Personal like the rest of these settings: a
 * grant belongs to the user who approved it, not to the workspace.
 */
export function ConnectedAppsSection() {
  const queryClient = useQueryClient();
  const [toRevoke, setToRevoke] = useState<OAuthGrant | null>(null);
  const grants = useQuery({ queryKey: GRANTS_KEY, queryFn: fetchOAuthGrants });

  const revoke = useMutation({
    mutationFn: (grant: OAuthGrant) => revokeOAuthGrant(grant.id),
    onSuccess: (_, grant) => {
      setToRevoke(null);
      toast.success(settingsMessages().connectedApps.disconnected(grant.clientName));
      void queryClient.invalidateQueries({ queryKey: GRANTS_KEY });
    },
    onError: (err, grant) => {
      // Already gone (revoked in another tab, or the grant died with the
      // workspace membership): the outcome the user asked for.
      if (err instanceof HttpError && err.status === 404) {
        setToRevoke(null);
        toast.success(settingsMessages().connectedApps.disconnected(grant.clientName));
        void queryClient.invalidateQueries({ queryKey: GRANTS_KEY });
        return;
      }
      toast.error(
        userFacingError(err, settingsMessages().connectedApps.disconnectFailed),
      );
    },
  });

  const s = settingsMessages();
  const t = s.connectedApps;
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{t.title}</h2>
      <div className="rounded-md border p-4">
        <p className="text-xs text-muted-foreground">
          {t.description}
        </p>
        {grants.isPending ? (
          <Skeleton className="mt-3 h-12 w-full" />
        ) : grants.isError ? (
          <div className="mt-3 flex items-center gap-3 text-sm">
            <span className="text-muted-foreground">
              {t.loadFailed}
            </span>
            <Button size="sm" variant="outline" onClick={() => grants.refetch()}>
              {s.retry}
            </Button>
          </div>
        ) : grants.data.length === 0 ? (
          <p className="mt-3 text-sm">
            {t.empty}
          </p>
        ) : (
          <ul className="mt-3 divide-y" aria-label={t.title}>
            {grants.data.map((grant) => {
              const host = uriHost(grant.clientUri);
              return (
                <li
                  key={grant.id}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0 text-sm">
                    <p className="truncate font-medium">
                      {grant.clientName}
                      {host && (
                        <span className="font-normal text-muted-foreground">
                          {" · "}
                          {host}
                        </span>
                      )}
                    </p>
                    <p className="truncate text-muted-foreground">
                      {grant.workspaceName} · {accessLabel(grant.scopes)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t.connected(formatDate(grant.createdAt))} ·{" "}
                      {grant.lastUsedAt
                        ? t.lastUsed(formatDate(grant.lastUsedAt))
                        : t.neverUsed}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    aria-label={t.disconnectLabel(grant.clientName, grant.workspaceName)}
                    onClick={() => setToRevoke(grant)}
                  >
                    {t.disconnect}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Dialog
        open={!!toRevoke}
        onOpenChange={(open) => {
          if (!open && !revoke.isPending) setToRevoke(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.confirmTitle(toRevoke?.clientName ?? "")}</DialogTitle>
            <DialogDescription>
              {t.confirmBody(
                toRevoke?.clientName ?? null,
                toRevoke?.workspaceName ?? null,
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setToRevoke(null)}
              disabled={revoke.isPending}
            >
              {s.cancel}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={revoke.isPending}
              onClick={() => toRevoke && revoke.mutate(toRevoke)}
            >
              {revoke.isPending ? t.disconnecting : t.disconnect}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
