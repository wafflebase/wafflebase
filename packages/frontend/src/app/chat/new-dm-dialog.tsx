import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { fetchMe } from "@/api/auth";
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
import {
  useChannelMembers,
  useInviteToChannel,
  useOpenDm,
} from "@/components/chat/use-chat";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";
import { focusSurface } from "@/lib/focus-surface";
import { MemberPicker } from "./member-picker";
import { chatDialogMessages } from "./dialogs.messages";

/**
 * The workspace's other members, for picking. `loading` keeps a cold cache
 * from reading as "you're alone"; `inviteHref` is set only for owners, the
 * only role that can create an invite.
 */
function usePickableMembers(workspaceId: string) {
  const me = useQuery({ queryKey: ["me"], queryFn: fetchMe });
  const { members, roles, query } = useWorkspaceMembersQuery(workspaceId);
  const myId = me.data?.id;
  const isOwner = !!roles?.some(
    (m) => m.user.id === myId && m.role === "owner",
  );
  return {
    members: members.filter((m) => m.userId !== String(myId)),
    loading: query.isPending || me.isPending,
    failed: query.isError || me.isError,
    retry: () => {
      void query.refetch();
      void me.refetch();
    },
    inviteHref: isOwner ? `/w/${workspaceId}/settings` : undefined,
  };
}

/** Others a DM may include; with the caller that is the server's 8. */
const MAX_DM_OTHERS = 7;

interface NewDmDialogProps {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpened: (channelId: string) => void;
}

/**
 * Start a direct message with one to seven people. Picking the same people
 * again lands in the existing conversation — the server deduplicates by
 * member set.
 */
export function NewDmDialog({
  workspaceId,
  open,
  onOpenChange,
  onOpened,
}: NewDmDialogProps) {
  const { members, loading, failed, retry, inviteHref } =
    usePickableMembers(workspaceId);
  const [selected, setSelected] = useState<string[]>([]);
  const openDm = useOpenDm(workspaceId);

  const close = (next: boolean) => {
    if (!next) setSelected([]);
    onOpenChange(next);
  };

  const start = () => {
    openDm.mutate(selected.map(Number), {
      onSuccess: (channel) => {
        close(false);
        onOpened(channel.id);
      },
      onError: (err) =>
        toast.error(
          userFacingError(err, chatDialogMessages().newDm.failed),
        ),
    });
  };

  const t = chatDialogMessages();
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        phone="sheet"
        onOpenAutoFocus={isCoarsePointer() ? focusSurface : undefined}
      >
        <DialogHeader>
          <DialogTitle>{t.newDm.title}</DialogTitle>
          <DialogDescription>{t.newDm.description(MAX_DM_OTHERS)}</DialogDescription>
        </DialogHeader>
        <MemberPicker
          workspaceId={workspaceId}
          members={members}
          selected={selected}
          onChange={setSelected}
          max={MAX_DM_OTHERS}
          loading={loading}
          failed={failed}
          onRetry={retry}
          inviteHref={inviteHref}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            {t.common.cancel}
          </Button>
          <Button
            onClick={start}
            disabled={selected.length === 0 || openDm.isPending}
          >
            {t.newDm.start}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface AddPeopleDialogProps {
  workspaceId: string;
  channelId: string;
  channelName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Invite workspace members into a channel. */
export function AddPeopleDialog({
  workspaceId,
  channelId,
  channelName,
  open,
  onOpenChange,
}: AddPeopleDialogProps) {
  const { members, loading, failed, retry, inviteHref } =
    usePickableMembers(workspaceId);
  const [selected, setSelected] = useState<string[]>([]);
  const invite = useInviteToChannel(workspaceId);
  // Those already here stay listed but unpickable ("Already here").
  // Until it loads, nobody would read as "Already here", so the picker waits.
  const channelMembers = useChannelMembers(workspaceId, channelId, open);
  const inChannel = (channelMembers.data ?? []).map((m) => String(m.id));

  const close = (next: boolean) => {
    if (!next) setSelected([]);
    onOpenChange(next);
  };

  const add = () => {
    invite.mutate(
      { channelId, userIds: selected.map(Number) },
      {
        onSuccess: () => {
          toast.success(
            chatDialogMessages().addPeople.added(selected.length, channelName),
          );
          close(false);
        },
        onError: (err) =>
          toast.error(
            userFacingError(err, chatDialogMessages().addPeople.failed),
          ),
      },
    );
  };

  const t = chatDialogMessages();
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        phone="sheet"
        onOpenAutoFocus={isCoarsePointer() ? focusSurface : undefined}
      >
        <DialogHeader>
          <DialogTitle>{t.addPeople.title(channelName)}</DialogTitle>
          <DialogDescription>{t.addPeople.description}</DialogDescription>
        </DialogHeader>
        <MemberPicker
          workspaceId={workspaceId}
          members={members}
          selected={selected}
          onChange={setSelected}
          excluded={inChannel}
          loading={loading || channelMembers.isPending}
          failed={failed || channelMembers.isError}
          onRetry={() => {
            retry();
            void channelMembers.refetch();
          }}
          inviteHref={inviteHref}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            {t.common.cancel}
          </Button>
          <Button
            onClick={add}
            disabled={selected.length === 0 || invite.isPending}
          >
            {t.common.add}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
