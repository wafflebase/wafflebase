import { useState, type FormEvent } from "react";
import { IconArchive, IconHash } from "@tabler/icons-react";
import { toast } from "sonner";

import type { ChannelSummary } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCreateChannel, useJoinChannel } from "@/components/chat/use-chat";
import { cn } from "@/lib/utils";
import {
  channelNameHint,
  normalizeChannelName,
  validChannelName,
} from "./channel-name";
import { browsableChannels } from "./group-channels";
import { chatDialogMessages } from "./dialogs.messages";

export type ChannelDialogTab = "create" | "browse";

interface NewChannelDialogProps {
  workspaceId: string;
  channels: ChannelSummary[];
  open: boolean;
  /**
   * The open tab. Owned by the caller, which picks it when it opens the
   * dialog ("Browse channels" opens on Browse), so it is right on the first
   * frame rather than corrected after it.
   */
  tab: ChannelDialogTab;
  onTabChange: (tab: ChannelDialogTab) => void;
  onOpenChange: (open: boolean) => void;
  onOpened: (channelId: string) => void;
}

/**
 * Create a channel, or browse the public channels the caller has not joined
 * yet — those stay out of the channel list so it holds only what you follow.
 * Archived public channels are behind a toggle under them: readable, so
 * still openable, but not joinable.
 */
export function NewChannelDialog({
  workspaceId,
  channels,
  open,
  tab,
  onTabChange,
  onOpenChange,
  onOpened,
}: NewChannelDialogProps) {
  const t = chatDialogMessages();
  const nc = t.newChannel;
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const create = useCreateChannel(workspaceId);
  const join = useJoinChannel(workspaceId);

  const normalized = normalizeChannelName(name);
  const hint = channelNameHint(name, "created");
  const invalid = hint.invalid;
  const { live: browsable, archived } = browsableChannels(channels);

  const close = (next: boolean) => {
    if (!next) {
      setName("");
      setTopic("");
      setIsPrivate(false);
      setShowArchived(false);
    }
    onOpenChange(next);
  };

  const openChannel = (channelId: string) => {
    close(false);
    onOpened(channelId);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!validChannelName(normalized) || create.isPending) return;
    create.mutate(
      {
        kind: isPrivate ? "private" : "public",
        name: normalized,
        topic: topic.trim() || undefined,
      },
      {
        onSuccess: (channel) => {
          close(false);
          onOpened(channel.id);
        },
        onError: (err) =>
          toast.error(
            userFacingError(err, nc.createFailed),
          ),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent phone="sheet">
        <DialogHeader>
          <DialogTitle>
            {tab === "create" ? nc.createTitle : nc.browseTitle}
          </DialogTitle>
          <DialogDescription>
            {tab === "create" ? nc.createDescription : nc.browseDescription}
          </DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => onTabChange(v as ChannelDialogTab)}>
          <TabsList>
            <TabsTrigger value="create">{nc.createTab}</TabsTrigger>
            <TabsTrigger value="browse">
              {nc.browseTab(browsable.length)}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="create">
            <form onSubmit={submit} className="mt-2 flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="new-channel-name">{t.common.name}</Label>
                <Input
                  id="new-channel-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={nc.namePlaceholder}
                  aria-invalid={invalid || undefined}
                  aria-describedby="new-channel-name-hint"
                  maxLength={80}
                  autoFocus
                />
                <p
                  id="new-channel-name-hint"
                  className={
                    invalid
                      ? "text-xs text-destructive"
                      : "text-xs text-muted-foreground"
                  }
                >
                  {hint.text}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="new-channel-topic">
                  {t.common.topic}{" "}
                  <span className="text-muted-foreground">{nc.optional}</span>
                </Label>
                <Input
                  id="new-channel-topic"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder={t.common.topicPlaceholder}
                />
              </div>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="new-channel-private"
                  checked={isPrivate}
                  onCheckedChange={(v) => setIsPrivate(v === true)}
                  className="mt-0.5"
                />
                <div className="flex flex-col gap-0.5">
                  <Label htmlFor="new-channel-private">{nc.makePrivate}</Label>
                  <p className="text-xs text-muted-foreground">
                    {nc.privateHint}
                  </p>
                </div>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => close(false)}
                >
                  {t.common.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={!validChannelName(normalized) || create.isPending}
                >
                  {nc.create}
                </Button>
              </DialogFooter>
            </form>
          </TabsContent>
          <TabsContent value="browse">
            {browsable.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {nc.inEvery}
              </p>
            ) : (
              <ul className="mt-2 flex max-h-80 flex-col overflow-y-auto">
                {browsable.map((c) => (
                  <li
                    key={c.id}
                    className="flex items-center gap-3 border-b py-2 last:border-b-0"
                  >
                    <IconHash className="size-4 shrink-0 text-muted-foreground" />
                    <BrowseRowText channel={c} />
                    <Button
                      size="sm"
                      variant="ghost"
                      className="pointer-coarse:min-h-11"
                      onClick={() => openChannel(c.id)}
                    >
                      {nc.preview}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="pointer-coarse:min-h-11"
                      disabled={join.isPending}
                      onClick={() =>
                        join.mutate(c.id, {
                          onSuccess: () => openChannel(c.id),
                          onError: (err) =>
                            toast.error(
                              userFacingError(err, t.common.joinFailed),
                            ),
                        })
                      }
                    >
                      {nc.join}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {archived.length > 0 && (
              <div className="mt-2 border-t pt-3">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="browse-show-archived"
                    checked={showArchived}
                    onCheckedChange={(v) => setShowArchived(v === true)}
                  />
                  <Label htmlFor="browse-show-archived">
                    {nc.showArchived(archived.length)}
                  </Label>
                </div>
                {showArchived && (
                  // Archived channels can be read, not joined or posted in,
                  // so each offers Open and nothing else.
                  <ul className="mt-2 flex max-h-60 flex-col overflow-y-auto">
                    {archived.map((c) => (
                      <li
                        key={c.id}
                        className="flex items-center gap-3 border-b py-2 last:border-b-0"
                      >
                        <IconArchive className="size-4 shrink-0 text-muted-foreground" />
                        <BrowseRowText channel={c} muted />
                        <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                          {nc.archived}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openChannel(c.id)}
                        >
                          {nc.open}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function BrowseRowText({
  channel,
  muted = false,
}: {
  channel: ChannelSummary;
  muted?: boolean;
}) {
  return (
    <div className="min-w-0 flex-1">
      <p
        className={cn(
          "truncate text-sm font-medium",
          muted && "text-muted-foreground",
        )}
      >
        {channel.name}
      </p>
      {channel.topic && (
        <p className="truncate text-xs text-muted-foreground">{channel.topic}</p>
      )}
    </div>
  );
}
