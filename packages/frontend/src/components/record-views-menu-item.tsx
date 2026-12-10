import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { setRecordViews } from "@/api/analytics";
import { userFacingError } from "@/api/http-error";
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
 */
export function RecordViewsMenuItem() {
  const queryClient = useQueryClient();
  const record = useRecordViews();
  const toggle = useMutation({
    mutationFn: (next: boolean) => setRecordViews(next),
    onMutate: async (next) => {
      // An in-flight read of the setting must not land on top of the
      // optimistic value.
      await queryClient.cancelQueries({ queryKey: RECORD_VIEWS_KEY });
      const previous = queryClient.getQueryData<boolean | null>(
        RECORD_VIEWS_KEY,
      );
      queryClient.setQueryData(RECORD_VIEWS_KEY, next);
      return { previous };
    },
    onSuccess: (next) => {
      queryClient.setQueryData(RECORD_VIEWS_KEY, next);
    },
    onError: (err, _next, context) => {
      queryClient.setQueryData(RECORD_VIEWS_KEY, context?.previous);
      toast.error(userFacingError(err, "Couldn't change your setting."));
    },
  });
  if (record === undefined || record === null) return null;
  return (
    <DropdownMenuCheckboxItem
      checked={record}
      onSelect={(e) => {
        // The menu stays open to show the check change.
        e.preventDefault();
        toggle.mutate(!record);
      }}
      disabled={toggle.isPending}
      className="cursor-pointer items-start"
    >
      <span className="grid gap-0.5">
        <span>Record my document views</span>
        <span className="text-xs text-muted-foreground">
          Adds your opens to workspace view counts. Your name is never shown.
        </span>
      </span>
    </DropdownMenuCheckboxItem>
  );
}
