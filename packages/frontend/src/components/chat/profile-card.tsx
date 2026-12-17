import { useState, type ReactNode } from "react";
import {
  Link,
  useInRouterContext,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { IconChevronRight, IconMessage } from "@tabler/icons-react";
import { toast } from "sonner";

import type { ChatUserSummary } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { typeMeta } from "@/app/documents/document-type-meta";
import { avatarInitials } from "@/components/avatar-size";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useChatPanelState } from "./chat-panel-context";
import { buildDocumentPath } from "./document-link";
import { PresenceMark, PresenceText } from "./presence-mark";
import { useOpenDm } from "./use-chat";
import { usePersonLocation } from "./use-person-location";
import { usePresence } from "./use-presence";
import { documentIdOfPath } from "./use-presence-reporter";
import { messageMessages } from "./message.messages";
import { chatMessages } from "./messages";

interface ProfileCardProps {
  workspaceId: string;
  user: ChatUserSummary;
  /** The reader: their own card offers no "Message". */
  me?: number;
  /** The trigger: one focusable element (a button). */
  children: ReactNode;
  /** Where the card opens beside its trigger; below by default. */
  side?: "top" | "right" | "bottom" | "left";
  /** Told when the card opens or closes (the sidebar list freezes its order). */
  onOpenChange?: (open: boolean) => void;
}

/**
 * A person's card, opened from their avatar, name or @mention in the log:
 * name, presence, email, a Bot label, where they are ("In · Q4 budget",
 * which opens it), and "Message", which opens (or starts) the DM with
 * them — in the editor's chat panel when there is one, else on the Chat
 * page.
 */
export function ProfileCard({
  workspaceId,
  user,
  me,
  children,
  side,
  onOpenChange,
}: ProfileCardProps) {
  const [open, setOpen] = useState(false);
  const changeOpen = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        side={side}
        align="start"
        collisionPadding={16}
        className="flex w-64 flex-col gap-3 p-3"
        aria-label={user.username}
      >
        <ProfileCardBody
          workspaceId={workspaceId}
          user={user}
          me={me}
          onNavigate={() => changeOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}

function ProfileCardBody({
  workspaceId,
  user,
  me,
  onNavigate,
}: Pick<ProfileCardProps, "workspaceId" | "user" | "me"> & {
  onNavigate: () => void;
}) {
  const routed = useInRouterContext();
  const { roles } = useWorkspaceMembersQuery(workspaceId);
  // A mention token carries only the name: the rest is the workspace's.
  const member = roles?.find((m) => m.user.id === user.id)?.user;
  const email = member?.email;
  const photo = user.photo ?? member?.photo;
  const kind = user.kind ?? member?.kind;
  const others = user.id !== me;

  return (
    <>
      <div className="flex items-center gap-3">
        <div className="relative shrink-0">
          <Avatar className="size-10">
            {photo && <AvatarImage src={photo} alt="" />}
            <AvatarFallback>{avatarInitials(user.username)}</AvatarFallback>
          </Avatar>
          <PresenceMark
            workspaceId={workspaceId}
            userId={user.id}
            kind={kind}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-foreground">
              {user.username}
            </span>
            {kind === "bot" && (
              <Badge variant="outline">{chatMessages().common.bot}</Badge>
            )}
          </div>
          <PresenceText
            workspaceId={workspaceId}
            userId={user.id}
            kind={kind}
            visible
            className="block"
          />
          {email && (
            <p className="truncate text-xs text-muted-foreground">{email}</p>
          )}
        </div>
      </div>
      {routed && others && kind !== "bot" && (
        <LocationRow
          workspaceId={workspaceId}
          user={user}
          onNavigate={onNavigate}
        />
      )}
      {routed && others && (
        <div className="flex gap-2">
          <MessageButton workspaceId={workspaceId} userId={user.id} />
        </div>
      )}
    </>
  );
}

const LOCATION_ROW =
  "-mx-1.5 flex min-w-0 items-center gap-1.5 px-1.5 py-1 text-sm";

/**
 * Where the person is (docs/design/chat-presence.md § Where a person is):
 * the document they have open, as a link unless the reader is on it too,
 * one the reader cannot open, or none. Asked only while they are around,
 * and nothing shows until the answer is in, so the card does not flash a
 * placeholder.
 */
function LocationRow({
  workspaceId,
  user,
  onNavigate,
}: {
  workspaceId: string;
  user: ChatUserSummary;
  onNavigate: () => void;
}) {
  const state = usePresence(workspaceId, user.id);
  const around = state === "active" || state === "away";
  const location = usePersonLocation(workspaceId, user.id, around);
  const here = documentIdOfPath(useLocation().pathname);
  if (!around || !location) return null;
  const t = messageMessages().profile;

  if (location.kind === "none" || location.kind === "restricted") {
    return (
      <p className={cn(LOCATION_ROW, "text-muted-foreground")}>
        {location.kind === "none" ? t.notInDocument : t.restricted}
      </p>
    );
  }

  const { Icon, color } = typeMeta(location.type);
  const icon = <Icon aria-hidden className={cn("size-4 shrink-0", color)} />;
  if (location.id.toLowerCase() === here) {
    return (
      <p className={cn(LOCATION_ROW, "text-muted-foreground")}>
        <span className="shrink-0">{t.in}</span>
        {icon}
        {t.thisDocument}
      </p>
    );
  }
  return (
    <Link
      to={buildDocumentPath(location)}
      onClick={onNavigate}
      // The visible text leads the name (label in name), and the full
      // title is the hover text for a truncated one.
      aria-label={t.openWhere(location.title, user.username)}
      title={location.title}
      className={cn(
        LOCATION_ROW,
        "rounded-md text-foreground outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11",
      )}
    >
      <span className="shrink-0 text-muted-foreground">{t.in}</span>
      {icon}
      <span className="min-w-0 flex-1 truncate">{location.title}</span>
      <IconChevronRight
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground"
      />
    </Link>
  );
}

function MessageButton({
  workspaceId,
  userId,
}: {
  workspaceId: string;
  userId: number;
}) {
  const navigate = useNavigate();
  const panel = useChatPanelState();
  const openDm = useOpenDm(workspaceId);
  const start = () =>
    openDm.mutate([userId], {
      onSuccess: (channel) => {
        // Open, not only select: from the sidebar the panel may be closed.
        if (panel?.available) panel.api.open({ channelId: channel.id });
        else navigate(`/w/${workspaceId}/chat/${channel.id}`);
      },
      onError: (err) =>
        toast.error(
          userFacingError(err, messageMessages().profile.openFailed),
        ),
    });
  return (
    <Button size="sm" onClick={start} disabled={openDm.isPending}>
      <IconMessage />
      {messageMessages().profile.message}
    </Button>
  );
}
