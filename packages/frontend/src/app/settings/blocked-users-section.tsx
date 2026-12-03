import { toast } from "sonner";

import { userFacingError } from "@/api/http-error";
import { avatarInitials } from "@/components/avatar-size";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBlocks, useSetBlocked } from "@/components/moderation/use-moderation";

/**
 * "Blocked users" in account settings (docs/design/report-and-block.md): who
 * the reader blocked, and Unblock. Blocking itself starts from a chat
 * message's menu.
 */
export function BlockedUsersSection() {
  const blocks = useBlocks();
  const setBlocked = useSetBlocked();

  const unblock = (userId: number, username: string) =>
    setBlocked.mutate(
      { userId, blocked: false },
      {
        onSuccess: () => toast.success(`Unblocked ${username}`),
        onError: (err) =>
          toast.error(userFacingError(err, "Couldn't unblock them. Try again.")),
      },
    );

  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Blocked users</h2>
      <div className="rounded-md border p-4">
        <p className="text-xs text-muted-foreground">
          People you block can't send you direct messages, and their messages
          and comments are hidden for you. Block someone from the menu on one
          of their chat messages.
        </p>
        {blocks.isPending ? (
          <Skeleton className="mt-3 h-10 w-full" />
        ) : blocks.isError ? (
          <div className="mt-3 flex items-center gap-3 text-sm">
            <span className="text-muted-foreground">
              Couldn't load your blocked users.
            </span>
            <Button size="sm" variant="outline" onClick={() => blocks.refetch()}>
              Retry
            </Button>
          </div>
        ) : blocks.data.length === 0 ? (
          <p className="mt-3 text-sm">You haven't blocked anyone.</p>
        ) : (
          <ul className="mt-3 divide-y" aria-label="Blocked users">
            {blocks.data.map(({ user }) => (
              <li
                key={user.id}
                className="flex items-center justify-between gap-3 py-2"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Avatar className="size-8 shrink-0">
                    {user.photo && <AvatarImage src={user.photo} alt="" />}
                    <AvatarFallback className="text-xs">
                      {avatarInitials(user.username)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="truncate text-sm font-medium">
                    {user.username}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  disabled={
                    setBlocked.isPending &&
                    setBlocked.variables?.userId === user.id
                  }
                  onClick={() => unblock(user.id, user.username)}
                >
                  Unblock
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
