import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { avatarInitials } from "@/components/avatar-size";
import type { Notification } from "@/api/notifications";
import { formatRelativeTime } from "@/app/documents/document-list-utils";
import { typeMeta } from "@/app/documents/document-type-meta";
import { rowHref, rowSentence } from "./notification-text";
import { notificationsMessages } from "./messages";

interface Props {
  notification: Notification;
  onSelect: (notification: Notification) => void;
}

/**
 * One row in the dropdown: actor avatar, what happened, the comment excerpt,
 * and when. Unread rows carry a dot and a tinted background.
 */
export function NotificationItem({ notification, onSelect }: Props) {
  const unread = !notification.readAt;
  const actor = notification.actor;
  const navigable = rowHref(notification) !== null;
  const t = notificationsMessages();

  return (
    <button
      type="button"
      onClick={() => onSelect(notification)}
      className={`flex w-full gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none ${
        unread ? "bg-accent/40" : ""
      } ${navigable ? "" : "cursor-default"}`}
    >
      {notification.type === "form_response" ? (
        <DocumentGlyph type={notification.document?.type ?? "form"} />
      ) : (
        <Avatar className="mt-0.5 h-6 w-6 shrink-0">
          {actor?.photo && (
            <AvatarImage src={actor.photo} alt={actor.username} />
          )}
          <AvatarFallback className="text-2xs">
            {avatarInitials(actor?.username ?? "")}
          </AvatarFallback>
        </Avatar>
      )}

      <div className="min-w-0 flex-1">
        <p className="text-sm leading-snug">
          {rowSentence(notification)}
        </p>
        {notification.preview && (
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {notification.preview}
          </p>
        )}
        <p className="mt-0.5 text-xs text-muted-foreground">
          {formatRelativeTime(notification.createdAt)}
        </p>
      </div>

      {unread && (
        <span
          aria-label={t.unread}
          className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
        />
      )}
    </button>
  );
}

/**
 * The document type's icon in the avatar's place, for a row no person acted
 * on: a `form_response` comes from respondents, often anonymous, so an
 * initials avatar would only show "?". Decorative — the sentence names the
 * form.
 */
function DocumentGlyph({ type }: { type: string }) {
  const { Icon, color } = typeMeta(type);
  return (
    <span
      aria-hidden="true"
      data-testid="notification-glyph"
      className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted"
    >
      <Icon className={`h-3.5 w-3.5 ${color}`} />
    </span>
  );
}
