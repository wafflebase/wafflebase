import { type ReactNode } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { IconCopy, IconMessage } from "@tabler/icons-react";
import { toast } from "sonner";

import type { ChatUserSummary } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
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
import { useChatPanelState } from "./chat-panel-context";
import { PresenceMark, PresenceText } from "./presence-mark";
import { useOpenDm } from "./use-chat";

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
 * name, presence, email, a Bot label, and "Message", which opens (or
 * starts) the DM with them — in the editor's chat panel when there is one,
 * else on the Chat page.
 */
export function ProfileCard({
  workspaceId,
  user,
  me,
  children,
  side,
  onOpenChange,
}: ProfileCardProps) {
  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        side={side}
        align="start"
        className="flex w-64 flex-col gap-3 p-3"
        aria-label={user.username}
      >
        <ProfileCardBody workspaceId={workspaceId} user={user} me={me} />
      </PopoverContent>
    </Popover>
  );
}

function ProfileCardBody({
  workspaceId,
  user,
  me,
}: Pick<ProfileCardProps, "workspaceId" | "user" | "me">) {
  const routed = useInRouterContext();
  const { roles } = useWorkspaceMembersQuery(workspaceId);
  // A mention token carries only the name: the rest is the workspace's.
  const member = roles?.find((m) => m.user.id === user.id)?.user;
  const email = member?.email;
  const photo = user.photo ?? member?.photo;
  const kind = user.kind ?? member?.kind;
  const copyEmail = async () => {
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
      toast.success("Email copied");
    } catch {
      toast.error("Couldn't copy the email.");
    }
  };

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
            {kind === "bot" && <Badge variant="outline">Bot</Badge>}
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
      <div className="flex gap-2">
        {routed && user.id !== me && (
          <MessageButton workspaceId={workspaceId} userId={user.id} />
        )}
        {email && (
          <Button size="sm" variant="outline" onClick={() => void copyEmail()}>
            <IconCopy />
            Copy email
          </Button>
        )}
      </div>
    </>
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
          userFacingError(err, "Couldn't open the conversation. Try again."),
        ),
    });
  return (
    <Button size="sm" onClick={start} disabled={openDm.isPending}>
      <IconMessage />
      Message
    </Button>
  );
}
