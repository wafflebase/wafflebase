import { FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchMe } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
import {
  confirmationMatches,
  deleteAccount,
  fetchAccountDeletionPreview,
  type AccountWorkspaceRef,
} from "@/api/account";

const PREVIEW_KEY = ["me", "deletion-preview"] as const;

/**
 * "Delete account" in user settings (App Store Guideline 5.1.1(v): an app
 * that lets people sign up must let them delete the account from inside
 * it). The dialog says what goes with the account before asking for the
 * email address as confirmation.
 */
export function DeleteAccountSection() {
  const [open, setOpen] = useState(false);

  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-destructive">Delete account</h2>
      <div className="rounded-md border border-destructive/30 p-4">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium">Delete your account</p>
            <p className="text-sm text-muted-foreground">
              Permanently deletes your account and the workspaces only you
              are in. This can't be undone.
            </p>
          </div>
          <Button
            variant="destructive"
            className="shrink-0"
            onClick={() => setOpen(true)}
          >
            Delete account
          </Button>
        </div>
      </div>
      <DeleteAccountDialog open={open} onOpenChange={setOpen} />
    </section>
  );
}

function DeleteAccountDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState("");
  const me = useQuery({ queryKey: ["me"], queryFn: fetchMe, enabled: open });
  const preview = useQuery({
    queryKey: PREVIEW_KEY,
    queryFn: fetchAccountDeletionPreview,
    enabled: open,
    // Fresh each time: memberships move while the page is open.
    staleTime: 0,
    gcTime: 0,
  });

  const mutation = useMutation({
    mutationFn: () => deleteAccount(typed),
    onSuccess: () => {
      // A full navigation, not a route change: it drops every cached query
      // and open document of the account that no longer exists. The server
      // has already expired the session cookies.
      window.location.replace("/login");
    },
    onError: (err: Error) => {
      // A 409 names the workspaces that now block it; show them.
      queryClient.invalidateQueries({ queryKey: PREVIEW_KEY });
      toast.error(
        userFacingError(
          err,
          "Couldn't delete your account. Try again in a moment.",
        ),
      );
    },
  });

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) setTyped("");
  };

  const email = me.data?.email ?? "";
  const plan = preview.data;
  const blocked = (plan?.blockingWorkspaces.length ?? 0) > 0;
  const ready = !!plan && !!email && !blocked;
  const canDelete =
    ready && confirmationMatches(typed, email) && !mutation.isPending;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete account</DialogTitle>
          <DialogDescription>
            This permanently deletes your account. It can't be undone.
          </DialogDescription>
        </DialogHeader>

        {preview.isLoading || me.isLoading ? (
          <div className="space-y-2" aria-label="Checking what this affects">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ) : preview.isError || me.isError || !plan ? (
          <p className="text-sm text-muted-foreground">
            Couldn't check what deleting your account affects. Close this and
            try again in a moment.
          </p>
        ) : blocked ? (
          <div className="space-y-2 text-sm">
            <p>
              You're the only owner of these workspaces, and other people are
              in them. Invite another owner, or remove the other members,
              before you delete your account:
            </p>
            <WorkspaceList
              workspaces={plan.blockingWorkspaces}
              linkTo={(w) => `/w/${encodeURIComponent(w.slug)}/settings#members`}
            />
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            {plan.deleteWorkspaces.length > 0 && (
              <div className="space-y-1">
                <p>
                  Deleted with all their documents, because only you are in
                  them:
                </p>
                <WorkspaceList workspaces={plan.deleteWorkspaces} />
              </div>
            )}
            {plan.leaveWorkspaces.length > 0 && (
              <div className="space-y-1">
                <p>
                  You'll leave these. What you created there stays with the
                  workspace:
                </p>
                <WorkspaceList workspaces={plan.leaveWorkspaces} />
              </div>
            )}
          </div>
        )}

        {ready && (
          <form
            id="delete-account-form"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (canDelete) mutation.mutate();
            }}
          >
            <label
              htmlFor="delete-account-confirm"
              className="text-sm text-muted-foreground"
            >
              Type <strong className="break-all">{email}</strong> to confirm:
            </label>
            <Input
              id="delete-account-confirm"
              type="email"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className="mt-2"
            />
          </form>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => close(false)}>
            {blocked ? "Close" : "Cancel"}
          </Button>
          {!blocked && (
            <Button
              type="submit"
              form="delete-account-form"
              variant="destructive"
              disabled={!canDelete}
            >
              {mutation.isPending ? "Deleting…" : "Delete account"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WorkspaceList({
  workspaces,
  linkTo,
}: {
  workspaces: AccountWorkspaceRef[];
  linkTo?: (workspace: AccountWorkspaceRef) => string;
}) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {workspaces.map((w) => (
        <li key={w.id} className="break-words">
          {linkTo ? (
            <Link to={linkTo(w)} className="underline underline-offset-2">
              {w.name}
            </Link>
          ) : (
            w.name
          )}
        </li>
      ))}
    </ul>
  );
}
