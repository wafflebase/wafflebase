import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { IconBell } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { fetchMe } from "@/api/auth";
import { HEADER_CONTROL_SIZE } from "@/components/header-placement";
import { NotificationList } from "./notification-list";
import { useNotificationStream } from "./use-notification-stream";
import { useUnreadCount } from "./use-notifications";
import { notificationsMessages } from "./messages";

/** Above this the badge stops counting and starts nagging. */
const BADGE_CAP = 99;

/**
 * Header bell with an unread badge. Mounted once in `SiteHeader`, so it
 * appears on the documents list and inside every editor.
 *
 * Renders nothing without a signed-in session — an anonymous share-link
 * viewer has no inbox, and opening an SSE stream for them would only produce
 * a 401 reconnect loop.
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const { data: me } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
  });

  const signedIn = Boolean(me);
  useNotificationStream(signedIn);
  const { data: unreadCount = 0 } = useUnreadCount(signedIn);

  if (!signedIn) return null;

  const t = notificationsMessages();
  const label = unreadCount > 0 ? t.bellUnread(unreadCount) : t.title;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={`relative ${HEADER_CONTROL_SIZE} shrink-0`}
          aria-label={label}
        >
          <IconBell className="h-4 w-4" />
          {unreadCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-2xs font-medium leading-none text-primary-foreground">
              {unreadCount > BADGE_CAP ? `${BADGE_CAP}+` : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      {/* 320px beside a desktop header; on a phone a 320px card hung off
          the bell with a sliver of page beside it, so below md it takes the
          screen less an 8px margin a side (the collision padding keeps it
          there whichever header control anchors it). */}
      <PopoverContent
        align="end"
        collisionPadding={8}
        className="w-[calc(100vw-1rem)] p-0 md:w-80"
      >
        <NotificationList onNavigate={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
