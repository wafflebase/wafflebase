import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";

import { isAuthExpiredError } from "@/api/auth";
import { deleteCustomEmoji, type CustomEmojiDto } from "@/api/chat-emoji";
import { userFacingError } from "@/api/http-error";
import { AddEmojiDialog } from "@/components/chat/add-emoji-dialog";
import { chatKeys } from "@/components/chat/chat-cache";
import { CustomEmojiImage } from "@/components/chat/emoji-glyph";
import { customEmojiQuery } from "@/components/chat/use-custom-emoji";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SettingsEmptyState, SettingsSectionHeader } from "./settings-section";

export const EMOJI_SECTION_ID = "emoji";

/**
 * Workspace settings section for custom emoji
 * (docs/design/chat-custom-emoji.md): the list, Add emoji, and Delete for
 * the uploader or a workspace owner. `workspaceId` is the real id.
 */
export function EmojiSection({
  workspaceId,
  meId,
  isOwner,
}: {
  workspaceId: string;
  meId: number | undefined;
  isOwner: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = chatKeys.customEmoji(workspaceId);
  const [adding, setAdding] = useState(false);
  const [toDelete, setToDelete] = useState<CustomEmojiDto | null>(null);

  const {
    data: emoji = [],
    isLoading,
    isError,
    refetch,
    isFetching,
  } = useQuery(customEmojiQuery(workspaceId));

  const canDelete = (e: CustomEmojiDto) =>
    isOwner || (meId !== undefined && e.createdBy?.id === meId);

  const deleteMutation = useMutation({
    mutationFn: (e: CustomEmojiDto) => deleteCustomEmoji(workspaceId, e.id),
    onSuccess: (_void, e) => {
      queryClient.setQueryData<CustomEmojiDto[]>(queryKey, (old) =>
        old?.filter((x) => x.id !== e.id),
      );
      void queryClient.invalidateQueries({ queryKey });
      setToDelete(null);
      toast.success(`:${e.name}: deleted`);
    },
    onError: (err: Error) => {
      // The login redirect is already under way; this would be noise.
      if (isAuthExpiredError(err)) return;
      toast.error(userFacingError(err, "Couldn't delete the emoji"));
    },
  });

  return (
    <section id={EMOJI_SECTION_ID} className="scroll-mt-16 space-y-3">
      <SettingsSectionHeader
        title="Emoji"
        description="Images everyone here can use in chat, as :name: in a message or as a reaction."
        action={
          // Outline: "Create invite link" stays the page's one primary
          // action (DESIGN.md, the One Accent Rule).
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAdding(true)}
            className="flex shrink-0 items-center gap-2"
          >
            <Plus className="h-4 w-4" />
            Add emoji
          </Button>
        }
      />

      {isLoading ? (
        <div className="space-y-3 rounded-md border p-4">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      ) : isError ? (
        <p className="text-sm text-muted-foreground">
          Couldn't load emoji.{" "}
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            Try again
          </Button>
        </p>
      ) : emoji.length > 0 ? (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Emoji</TableHead>
                <TableHead>Added by</TableHead>
                <TableHead className="max-sm:hidden">Added</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {emoji.map((e) => (
                <TableRow key={e.id}>
                  <TableCell>
                    <span className="inline-flex items-center gap-2">
                      <CustomEmojiImage emoji={e} className="size-6" />
                      <span className="font-mono text-sm" aria-hidden>
                        :{e.name}:
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {!e.createdBy
                      ? "—"
                      : e.createdBy.id === meId
                        ? "You"
                        : e.createdBy.username}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground max-sm:hidden">
                    {new Date(e.createdAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell className="text-right">
                    {canDelete(e) && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        aria-label={`Delete :${e.name}:`}
                        onClick={() => setToDelete(e)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <SettingsEmptyState>
          No custom emoji yet. Add one, then type :name: in chat.
        </SettingsEmptyState>
      )}

      <AddEmojiDialog
        workspaceId={workspaceId}
        open={adding}
        onOpenChange={setAdding}
        onAdded={(e) => toast.success(`:${e.name}: added`)}
      />

      <Dialog
        open={!!toDelete}
        onOpenChange={(open) => {
          if (!open) setToDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete :{toDelete?.name ?? ""}:</DialogTitle>
            <DialogDescription>
              Reactions with it are removed, and messages that use it show
              :{toDelete?.name ?? ""}: as text. This can't be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setToDelete(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => toDelete && deleteMutation.mutate(toDelete)}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
