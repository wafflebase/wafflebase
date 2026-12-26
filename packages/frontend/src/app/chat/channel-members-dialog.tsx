import { useState } from "react";
import { IconUserPlus, IconUsers } from "@tabler/icons-react";
import { toast } from "sonner";

import type { ChannelMember, ChannelSummary } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { AuthorAvatar } from "@/components/comments/components/AuthorAvatar";
import { PresenceMark, PresenceText } from "@/components/chat/presence-mark";
import {
  useChannelMembers,
  useRemoveChannelMember,
} from "@/components/chat/use-chat";
import { channelMenu } from "./chat-layout";
import { chatDialogMessages } from "./dialogs.messages";

interface ChannelMembersButtonProps {
  workspaceId: string;
  channelId: string;
  onClick: () => void;
}

/**
 * The channel header's member count. It shares the dialog's query, so
 * opening the dialog shows the list without a second fetch. The bare number
 * is named for what it counts, aloud and in a tooltip. Needs a
 * `TooltipProvider` above it, which `App` mounts.
 */
export function ChannelMembersButton({
  workspaceId,
  channelId,
  onClick,
}: ChannelMembersButtonProps) {
  const members = useChannelMembers(workspaceId, channelId, true);
  const count = members.data?.length;
  // Nothing until the count is known: a bare people icon reads as a count
  // that failed to load.
  if (count === undefined) return null;
  const label = chatDialogMessages().members.count(count);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 gap-1 px-2 tabular-nums pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          aria-label={label}
          onClick={onClick}
        >
          <IconUsers />
          {count}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

interface ChannelMembersDialogProps {
  workspaceId: string;
  channel: ChannelSummary;
  meId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens the Add people dialog; this one closes first. */
  onAddPeople: () => void;
}

/** "2 people and 1 bot are in this channel.": a bot is never a person. */
function membersSentence(list: { kind?: "person" | "bot" }[]): string {
  const bots = list.filter((m) => m.kind === "bot").length;
  return chatDialogMessages().members.sentence(list.length - bots, bots);
}

/** Who is in a public or private channel, with Add people and Remove. */
export function ChannelMembersDialog({
  workspaceId,
  channel,
  meId,
  open,
  onOpenChange,
  onAddPeople,
}: ChannelMembersDialogProps) {
  const members = useChannelMembers(workspaceId, channel.id, open);
  const remove = useRemoveChannelMember(workspaceId);
  // The row asking "Remove …?" in place, rather than a second modal on top.
  const [confirming, setConfirming] = useState<number | null>(null);
  const { addPeople } = channelMenu(channel);
  const name = channel.name ?? "";
  const t = chatDialogMessages();

  const close = (next: boolean) => {
    if (!next) setConfirming(null);
    onOpenChange(next);
  };

  const removeMember = (member: ChannelMember) =>
    remove.mutate(
      { channelId: channel.id, userId: member.id },
      {
        onSuccess: () => {
          setConfirming(null);
          toast.success(t.members.removed(member.username, name));
        },
        onError: (err) => {
          // A 404 means they already left or someone else removed them;
          // refetch so the row goes away instead of failing on every retry.
          setConfirming(null);
          void members.refetch();
          toast.error(
            userFacingError(err, t.members.removeFailed),
          );
        },
      },
    );

  const list = members.data ?? [];

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent phone="sheet">
        <DialogHeader>
          <DialogTitle>{t.members.title(name)}</DialogTitle>
          <DialogDescription>
            {members.data
              ? membersSentence(list)
              : t.members.everyone}
          </DialogDescription>
        </DialogHeader>

        {addPeople && (
          <Button
            variant="outline"
            className="justify-self-start pointer-coarse:min-h-11"
            onClick={() => {
              close(false);
              onAddPeople();
            }}
          >
            <IconUserPlus />
            {t.members.addPeople}
          </Button>
        )}

        {members.isError ? (
          <p className="py-3 text-sm text-muted-foreground">
            {t.members.loadFailed}{" "}
            <button
              type="button"
              onClick={() => void members.refetch()}
              className="rounded-sm font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {t.common.tryAgain}
            </button>
          </p>
        ) : members.isPending ? (
          <p className="py-3 text-sm text-muted-foreground">
            {t.common.loadingPeople}
          </p>
        ) : (
          <ul
            className="-mx-1 flex max-h-80 flex-col overflow-y-auto"
            aria-label={t.members.list}
          >
            {list.map((m) => {
              const isMe = m.id === meId;
              const author = {
                userId: String(m.id),
                username: m.username,
                photo: m.photo ?? undefined,
              };
              if (confirming === m.id) {
                return (
                  <li
                    key={m.id}
                    className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-2 py-1.5"
                  >
                    <span className="min-w-0 flex-1 text-sm">
                      {t.members.confirmRemove(m.username, name)}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="pointer-coarse:min-h-11"
                        onClick={() => setConfirming(null)}
                        disabled={remove.isPending}
                      >
                        {t.common.cancel}
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        className="pointer-coarse:min-h-11"
                        onClick={() => removeMember(m)}
                        disabled={remove.isPending}
                      >
                        {t.members.remove}
                      </Button>
                    </div>
                  </li>
                );
              }
              return (
                <li
                  key={m.id}
                  className="flex items-center gap-2 px-2 py-1.5 pointer-coarse:min-h-11"
                >
                  <span className="relative flex shrink-0">
                    <AuthorAvatar author={author} size="md" />
                    <PresenceMark
                      workspaceId={workspaceId}
                      userId={m.id}
                      kind={m.kind}
                    />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {m.username}
                    {isMe && (
                      <span className="text-muted-foreground">{t.members.you}</span>
                    )}
                  </span>
                  {/* Order stays alphabetical: sorting by presence would
                      reshuffle the list under the pointer. */}
                  <PresenceText
                    workspaceId={workspaceId}
                    userId={m.id}
                    kind={m.kind}
                    visible
                  />
                  {m.kind === "bot" && (
                    <Badge variant="outline">{t.common.bot}</Badge>
                  )}
                  {m.canRemove && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground pointer-coarse:min-h-11"
                      aria-label={t.members.removeName(m.username)}
                      onClick={() => setConfirming(m.id)}
                    >
                      {t.members.remove}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
