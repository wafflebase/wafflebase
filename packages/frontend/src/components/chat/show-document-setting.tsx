import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { fetchShowDocument, setShowDocument } from "@/api/chat-live";
import { userFacingError } from "@/api/http-error";
import { DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu";
import { chatMessages } from "./messages";
import { reportPresenceNow } from "./use-presence-reporter";

const SHOW_DOCUMENT_KEY = ["chat", "presence", "show-document"] as const;

/**
 * "Show which document I'm in" in the account menu, beside "Set yourself
 * away". On by default: co-members who can open the document see its title
 * on the person's card; off, the card shows no "In" row. The check flips
 * at once and flips back if the server refuses. Nothing shows against a
 * backend without it.
 */
export function ShowDocumentMenuItem() {
  const t = chatMessages().presence;
  const queryClient = useQueryClient();
  const { data: show } = useQuery({
    queryKey: SHOW_DOCUMENT_KEY,
    queryFn: fetchShowDocument,
    staleTime: Infinity,
  });
  const toggle = useMutation({
    mutationFn: (next: boolean) => setShowDocument(next),
    onMutate: (next) => {
      const previous = queryClient.getQueryData<boolean | null>(
        SHOW_DOCUMENT_KEY,
      );
      queryClient.setQueryData(SHOW_DOCUMENT_KEY, next);
      return { previous };
    },
    onSuccess: (next) => {
      queryClient.setQueryData(SHOW_DOCUMENT_KEY, next);
      // Back on: this tab's document is stored with its next report, so
      // send one now rather than within a heartbeat.
      if (next) reportPresenceNow();
    },
    onError: (err, _next, context) => {
      queryClient.setQueryData(SHOW_DOCUMENT_KEY, context?.previous);
      toast.error(userFacingError(err, t.settingFailed));
    },
  });
  if (show === undefined || show === null) return null;
  return (
    <DropdownMenuCheckboxItem
      checked={show}
      onSelect={(e) => {
        // The menu stays open to show the check change.
        e.preventDefault();
        toggle.mutate(!show);
      }}
      disabled={toggle.isPending}
      className="cursor-pointer items-start"
    >
      <span className="grid gap-0.5">
        <span>{t.showDocument}</span>
        <span className="text-xs text-muted-foreground">
          {t.showDocumentHint}
        </span>
      </span>
    </DropdownMenuCheckboxItem>
  );
}
