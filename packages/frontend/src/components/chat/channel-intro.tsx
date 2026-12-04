import {
  IconFolder,
  IconHash,
  IconLock,
  IconMail,
  IconPencil,
  IconUserPlus,
} from "@tabler/icons-react";
import { Link } from "react-router-dom";

import type { ChannelSummary } from "@/api/chat";
import { channelLabel } from "@/app/chat/group-channels";
import { avatarInitials } from "@/components/avatar-size";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";

/**
 * The start of a channel's history, as Slack marks it: what the channel is,
 * its topic, and the first things to do in it. It is the empty state of a
 * new channel and sits above the oldest message once there is nothing
 * older to load, so a reader can tell the beginning from a page boundary.
 * Plain text, not a heading: the log is not an outline.
 *
 * The actions come from the host, which offers them only to whoever may
 * take them (the channel menu's rules); without them the intro is text.
 *
 * A workspace opens on Chat, so a new one opens on an empty #general. There,
 * while nothing has been said yet (`empty`), the intro also offers the two
 * ways forward: inviting people (`inviteHref`, owners only) and the
 * documents list (`documentsHref`). See docs/design/chat-first-workspace.md.
 */
export function ChannelIntro({
  channel,
  me,
  onAddPeople,
  onEditTopic,
  empty = false,
  inviteHref,
  documentsHref,
}: {
  channel: ChannelSummary;
  me: number;
  onAddPeople?: () => void;
  onEditTopic?: () => void;
  /** No message in the channel yet. */
  empty?: boolean;
  inviteHref?: string;
  documentsHref?: string;
}) {
  if (channel.kind === "dm") {
    const others = channel.members.filter((m) => m.id !== me);
    const face = others[0] ?? channel.members[0];
    const label = channelLabel(channel, me);
    return (
      <div data-channel-intro className="flex flex-col items-start gap-2 px-4 pt-6 pb-2">
        {face && (
          <Avatar aria-hidden className="size-10 rounded-lg">
            {face.photo && <AvatarImage src={face.photo} alt="" />}
            <AvatarFallback className="rounded-lg text-sm">
              {avatarInitials(face.username)}
            </AvatarFallback>
          </Avatar>
        )}
        <p className="text-base font-semibold text-foreground">{label}</p>
        <p className="text-sm text-muted-foreground">
          {others.length === 0
            ? "This is your own space. Keep notes, links and drafts here; nobody else sees them."
            : `This is the very beginning of your conversation with ${label}.`}
        </p>
      </div>
    );
  }

  const firstVisit = channel.isDefault && empty;
  const invite = firstVisit ? inviteHref : undefined;
  const documents = firstVisit ? documentsHref : undefined;
  const name = `#${channel.name ?? ""}`;
  const Icon = channel.kind === "private" ? IconLock : IconHash;
  return (
    <div data-channel-intro className="flex flex-col items-start gap-2 px-4 pt-6 pb-2">
      <span
        aria-hidden
        className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground"
      >
        <Icon className="size-5" />
      </span>
      <p className="text-base font-semibold text-foreground">{name}</p>
      <p className="text-sm text-muted-foreground">
        This is the very beginning of the {name} channel.
      </p>
      {channel.topic && (
        <p className="text-sm break-words text-foreground">{channel.topic}</p>
      )}
      {(onAddPeople || onEditTopic || invite || documents) && (
        <div className="flex flex-wrap gap-2 pt-1">
          {onAddPeople && (
            <Button
              variant="outline"
              size="sm"
              className="pointer-coarse:min-h-11"
              onClick={onAddPeople}
            >
              <IconUserPlus aria-hidden />
              Add people
            </Button>
          )}
          {onEditTopic && (
            <Button
              variant="outline"
              size="sm"
              className="pointer-coarse:min-h-11"
              onClick={onEditTopic}
            >
              <IconPencil aria-hidden />
              {channel.topic ? "Edit topic" : "Add a topic"}
            </Button>
          )}
          {invite && (
            <Button
              variant="outline"
              size="sm"
              className="pointer-coarse:min-h-11"
              asChild
            >
              <Link to={invite}>
                <IconMail aria-hidden />
                Invite people
              </Link>
            </Button>
          )}
          {documents && (
            <Button
              variant="outline"
              size="sm"
              className="pointer-coarse:min-h-11"
              asChild
            >
              <Link to={documents}>
                <IconFolder aria-hidden />
                Go to Documents
              </Link>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
