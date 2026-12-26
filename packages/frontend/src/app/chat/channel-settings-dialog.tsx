import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import type { ChannelSummary } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { Button } from "@/components/ui/button";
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
import { useUpdateChannel } from "@/components/chat/use-chat";
import {
  channelNameHint,
  normalizeChannelName,
  validChannelName,
} from "./channel-name";
import { chatDialogMessages } from "./dialogs.messages";

/** The server's `MAX_TOPIC_LENGTH` (chat.dto.ts). */
const TOPIC_MAX = 250;

export type ChannelSettingsMode = "rename" | "topic" | "archive";

interface ChannelSettingsDialogProps {
  workspaceId: string;
  channel: ChannelSummary;
  /** Which change the dialog is for; null keeps it closed. */
  mode: ChannelSettingsMode | null;
  onClose: () => void;
}

/**
 * Rename a channel, edit its topic, or archive it — the three changes
 * `canManage` allows. Archiving asks inside the dialog, because it stops
 * everybody posting and is the one of the three a slip should not do.
 */
export function ChannelSettingsDialog({
  workspaceId,
  channel,
  mode,
  onClose,
}: ChannelSettingsDialogProps) {
  const t = chatDialogMessages();
  const s = t.settings;
  const update = useUpdateChannel(workspaceId);
  const [name, setName] = useState(channel.name ?? "");
  const [topic, setTopic] = useState(channel.topic ?? "");

  // Each opening starts from the channel as it is now.
  useEffect(() => {
    if (mode === null) return;
    setName(channel.name ?? "");
    setTopic(channel.topic ?? "");
  }, [mode, channel.name, channel.topic]);

  const normalized = normalizeChannelName(name);
  const hint = channelNameHint(name, "renamed");
  const nameUnchanged = normalized === channel.name;
  const topicUnchanged = topic.trim() === (channel.topic ?? "");

  const save = (
    patch: { name?: string; topic?: string; archived?: boolean },
    failure: string,
    success?: string,
  ) =>
    update.mutate(
      { channelId: channel.id, ...patch },
      {
        onSuccess: () => {
          if (success) toast.success(success);
          onClose();
        },
        onError: (err) => toast.error(userFacingError(err, failure)),
      },
    );

  const submitName = (e: FormEvent) => {
    e.preventDefault();
    if (!validChannelName(normalized) || nameUnchanged || update.isPending) {
      return;
    }
    save({ name: normalized }, s.renameFailed);
  };

  const submitTopic = (e: FormEvent) => {
    e.preventDefault();
    if (topicUnchanged || update.isPending) return;
    // An empty string clears the topic on the server.
    save({ topic: topic.trim() }, s.topicFailed);
  };

  return (
    <Dialog open={mode !== null} onOpenChange={(next) => !next && onClose()}>
      {/* Archiving is a warning to answer, so it stays centred. */}
      <DialogContent phone={mode === "archive" ? "center" : "sheet"}>
        {mode === "rename" && (
          <form onSubmit={submitName} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>{s.renameTitle}</DialogTitle>
              <DialogDescription>
                {s.renameDescription(channel.name ?? "")}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor="rename-channel-name">{t.common.name}</Label>
              <Input
                id="rename-channel-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={hint.invalid || undefined}
                aria-describedby="rename-channel-name-hint"
                maxLength={80}
                autoFocus
              />
              <p
                id="rename-channel-name-hint"
                className={
                  hint.invalid
                    ? "text-xs text-destructive"
                    : "text-xs text-muted-foreground"
                }
              >
                {hint.text}
              </p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t.common.cancel}
              </Button>
              <Button
                type="submit"
                disabled={
                  !validChannelName(normalized) ||
                  nameUnchanged ||
                  update.isPending
                }
              >
                {s.rename}
              </Button>
            </DialogFooter>
          </form>
        )}

        {mode === "topic" && (
          <form onSubmit={submitTopic} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>{s.topicTitle}</DialogTitle>
              <DialogDescription>
                {s.topicDescription}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor="channel-topic">{t.common.topic}</Label>
              <Input
                id="channel-topic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder={t.common.topicPlaceholder}
                maxLength={TOPIC_MAX}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t.common.cancel}
              </Button>
              <Button
                type="submit"
                disabled={topicUnchanged || update.isPending}
              >
                {s.saveTopic}
              </Button>
            </DialogFooter>
          </form>
        )}

        {mode === "archive" && (
          <>
            <DialogHeader>
              <DialogTitle>{s.archiveTitle(channel.name ?? "")}</DialogTitle>
              <DialogDescription>
                {s.archiveDescription}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t.common.cancel}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={update.isPending}
                onClick={() =>
                  save(
                    { archived: true },
                    s.archiveFailed,
                    s.archived(channel.name ?? ""),
                  )
                }
              >
                {s.archive}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
