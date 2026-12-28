import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  exportServerAuditLog,
  fetchAdminAccounts,
  setAccountSuspended,
  type AdminAccount,
} from "@/api/admin";
import { fetchMe, isAuthExpiredError } from "@/api/auth";
import { clickDownload } from "@/api/download-file";
import { HttpError, userFacingError } from "@/api/http-error";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRelativeTime } from "@/lib/utils";
import { accountsAdminMessages } from "./messages";

const ACCOUNTS_KEY = ["admin", "accounts"] as const;

/** The backend's `SEARCH_LIMIT` (`user/account-suspension.service.ts`). */
const SEARCH_LIMIT = 50;

/**
 * `/admin/accounts` — suspend an account or restore it
 * (docs/design/oidc-login.md). Like the other admin pages it has no gate of
 * its own: the backend's allowlist (`WAFFLEBASE_ADMIN_IDS`) answers 403.
 */
export function AccountsPage() {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [confirming, setConfirming] = useState<AdminAccount | null>(null);
  // Apart from `confirming`, so the dialog keeps its text while it closes.
  const [dialogOpen, setDialogOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const suspendRef = useRef<HTMLButtonElement | null>(null);

  const me = useQuery({ queryKey: ["me"], queryFn: fetchMe });
  const accounts = useQuery({
    queryKey: [...ACCOUNTS_KEY, query],
    queryFn: () => fetchAdminAccounts(query),
    retry: false,
  });
  const change = useMutation({
    mutationFn: (account: AdminAccount) =>
      setAccountSuspended(account.id, !account.disabledAt),
    onSuccess: (account) => {
      const t = accountsAdminMessages();
      toast.success(
        account.disabledAt
          ? t.suspended(account.username)
          : t.restored(account.username),
      );
      void queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY });
      // The pressed button was disabled, and its row may leave the list.
      headingRef.current?.focus();
    },
    onError: (error: unknown) => {
      if (isAuthExpiredError(error)) return;
      toast.error(userFacingError(error, accountsAdminMessages().changeFailed));
    },
  });

  const download = useMutation({
    mutationFn: exportServerAuditLog,
    onSuccess: ({ blob, truncated }) => {
      const url = URL.createObjectURL(blob);
      clickDownload(url, "server-audit-log.csv");
      // Not at once: the browser reads the URL after the click returns.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (truncated) toast.warning(accountsAdminMessages().logTruncated);
    },
    onError: (error: unknown) => {
      if (isAuthExpiredError(error)) return;
      toast.error(userFacingError(error, accountsAdminMessages().logFailed));
    },
  });

  const t = accountsAdminMessages();

  if (accounts.error instanceof HttpError && accounts.error.status === 403) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-24 text-center">
        <h1 className="text-xl font-semibold">{t.notAdmin}</h1>
        <p className="text-sm text-muted-foreground">{t.allowlistOnly}</p>
      </div>
    );
  }

  const items = accounts.data ?? [];

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold">{t.title}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t.subtitle}</p>
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          size="sm"
          variant="outline"
          disabled={download.isPending}
          onClick={() => download.mutate()}
        >
          {t.downloadLog}
        </Button>
        <p className="text-sm text-muted-foreground">{t.logHint}</p>
      </div>

      <form
        role="search"
        className="mt-6 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(text.trim());
        }}
      >
        <Input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t.searchLabel}
          aria-label={t.searchLabel}
          autoCapitalize="none"
          spellCheck={false}
        />
        <Button type="submit" variant="secondary">
          {t.search}
        </Button>
      </form>

      <h2
        ref={headingRef}
        tabIndex={-1}
        className="mt-8 break-words text-sm font-medium outline-none"
      >
        {query ? t.resultsHeading(query) : t.suspendedHeading}
      </h2>

      {accounts.isLoading ? (
        <Loader />
      ) : accounts.isError && !accounts.data ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-muted-foreground">
            {t.loadFailed}
          </p>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => accounts.refetch()}
          >
            {t.tryAgain}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          {query ? t.noneFound : t.noneSuspended}
        </p>
      ) : (
        <>
          <ul className="mt-3 divide-y rounded-lg border">
            {items.map((account) => (
              <li
                key={account.id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{account.username}</p>
                  <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {account.email}
                  </p>
                  {account.disabledAt && (
                    <p className="text-sm text-muted-foreground">
                      {t.suspendedSince(
                        formatRelativeTime(Date.parse(account.disabledAt)),
                      )}
                    </p>
                  )}
                </div>
                {account.id === me.data?.id ? (
                  // The backend refuses it too: an admin who locked
                  // themselves out could not undo it.
                  <span className="text-sm text-muted-foreground">{t.you}</span>
                ) : account.disabledAt ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={change.isPending}
                    onClick={() => change.mutate(account)}
                  >
                    {t.restore}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={change.isPending}
                    onClick={(e) => {
                      suspendRef.current = e.currentTarget;
                      setConfirming(account);
                      setDialogOpen(true);
                    }}
                  >
                    {t.suspend}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {items.length === SEARCH_LIMIT && (
            <p className="mt-2 text-sm text-muted-foreground">
              {t.limited(SEARCH_LIMIT)}
            </p>
          )}
        </>
      )}

      <AlertDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
      >
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            // The dialog has no trigger to return to. The button is disabled
            // while a confirmed change is on its way.
            e.preventDefault();
            const button = suspendRef.current;
            (button?.isConnected && !button.disabled
              ? button
              : headingRef.current
            )?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t.confirmTitle(confirming?.username ?? "")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t.confirmBody(confirming?.email ?? "")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => confirming && change.mutate(confirming)}
            >
              {t.suspend}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default AccountsPage;
