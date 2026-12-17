import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { setRecordViews } from "@/api/analytics";
import { isAuthExpiredError } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
import { shellMessages } from "@/components/shell.messages";
import { DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu";
import { RECORD_VIEWS_KEY, useRecordViews } from "@/hooks/use-record-views";

/**
 * "Record my document views" in the account menu, beside "Show which
 * document I'm in". On by default: opening a workspace document counts in
 * that workspace's Analytics as a member view, recorded under a keyed
 * pseudonym rather than the person's id. Off, the member tracker sends
 * nothing and share-link views are recorded anonymously. The check flips
 * at once and flips back if the server refuses. Nothing shows against a
 * backend without it.
 *
 * Only turning it off is applied to the shared setting before the server
 * answers, so the member tracker (which reads it) stops at once. Turning it
 * on waits for the server: an opt-in the server never confirmed must not
 * start recording.
 */
export function RecordViewsMenuItem() {
  const queryClient = useQueryClient();
  const record = useRecordViews();
  const toggle = useMutation({
    mutationFn: (next: boolean) => setRecordViews(next),
    onMutate: async (next) => {
      if (next) return { optimistic: false, previous: undefined };
      // An in-flight read of the setting must not land on top of the
      // optimistic value.
      await queryClient.cancelQueries({ queryKey: RECORD_VIEWS_KEY });
      const previous = queryClient.getQueryData<boolean | null>(
        RECORD_VIEWS_KEY,
      );
      queryClient.setQueryData(RECORD_VIEWS_KEY, next);
      return { optimistic: true, previous };
    },
    onSuccess: (next) => {
      queryClient.setQueryData(RECORD_VIEWS_KEY, next);
    },
    onError: (err, _next, context) => {
      if (context?.optimistic) {
        queryClient.setQueryData(RECORD_VIEWS_KEY, context.previous);
      }
      // The session ended: the sign-in redirect says so, not a toast.
      if (isAuthExpiredError(err)) return;
      toast.error(
        userFacingError(err, shellMessages().account.recordViewsFailed),
      );
    },
  });
  if (record === undefined || record === null) return null;
  const t = shellMessages();
  return (
    <DropdownMenuCheckboxItem
      // The pending value, so turning it on shows at once even though the
      // shared setting waits for the server.
      checked={toggle.isPending ? toggle.variables : record}
      onSelect={(e) => {
        // The menu stays open to show the check change.
        e.preventDefault();
        toggle.mutate(!record);
      }}
      disabled={toggle.isPending}
      className="cursor-pointer items-start"
    >
      <span className="grid gap-0.5">
        <span>{t.account.recordViews}</span>
        <span className="text-xs text-muted-foreground">
          {t.account.recordViewsHint}
        </span>
      </span>
    </DropdownMenuCheckboxItem>
  );
}
