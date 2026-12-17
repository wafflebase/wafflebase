import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { fetchAway, setAway } from "@/api/chat-live";
import { userFacingError } from "@/api/http-error";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";

const AWAY_KEY = ["chat", "presence", "away"] as const;

/**
 * "Set yourself away" in the account menu (docs/design/chat-presence.md §
 * Manual away). While it is set every tab reports away, `@here` skips the
 * person, and it lasts until they turn it off. It also says what presence
 * shares: co-members of any workspace see whether you are around. Nothing
 * shows against a backend without presence.
 */
export function AwayMenuItem() {
  const t = chatMessages().presence;
  const queryClient = useQueryClient();
  const { data: away } = useQuery({
    queryKey: AWAY_KEY,
    queryFn: fetchAway,
    staleTime: Infinity,
  });
  const toggle = useMutation({
    mutationFn: (next: boolean) => setAway(next),
    onSuccess: (next) => queryClient.setQueryData(AWAY_KEY, next),
    onError: (err) =>
      toast.error(userFacingError(err, t.statusFailed)),
  });
  if (away === undefined || away === null) return null;
  return (
    <DropdownMenuItem
      onSelect={(e) => {
        e.preventDefault();
        toggle.mutate(!away);
      }}
      disabled={toggle.isPending}
      className="cursor-pointer items-start"
    >
      {/* The dot sits in the 16px icon slot the other items' icons use,
          one line tall, so its label lines up with theirs. */}
      <span
        aria-hidden
        className="flex h-5 w-4 shrink-0 items-center justify-center"
      >
        <span
          className={cn(
            "size-2 rounded-full",
            away ? "border-2 border-muted-foreground" : "bg-success",
          )}
        />
      </span>
      <span className="grid gap-0.5">
        <span>
          {away ? t.away : t.active}
          <span className="text-muted-foreground">
            {" · "}
            {away ? t.setActive : t.setAway}
          </span>
        </span>
        <span className="text-xs text-muted-foreground">
          {t.visibility}
        </span>
      </span>
    </DropdownMenuItem>
  );
}
