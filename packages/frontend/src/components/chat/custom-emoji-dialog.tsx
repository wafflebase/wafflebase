import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { IconPhotoPlus } from "@tabler/icons-react";
import { isAuthExpiredError } from "@/api/auth";
import {
  CUSTOM_EMOJI_TYPES,
  uploadCustomEmoji,
  type CustomEmojiDto,
} from "@/api/chat-emoji";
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
import { cn } from "@/lib/utils";
import { chatKeys } from "./chat-cache";
import {
  emojiNameError,
  emojiNameFromFilename,
  emojiSizeError,
  emojiTypeError,
  prepareEmojiImage,
} from "./custom-emoji-upload";
import { useCustomEmoji } from "./use-custom-emoji";

/*
 * Add emoji (docs/design/chat-custom-emoji.md § Frontend): an image, a
 * name prefilled from its filename, a preview at message size, and the
 * server's own words when it refuses. Opened from workspace settings and
 * from the picker's Workspace section; kept out of the picker's chunk
 * (`add-emoji-dialog.tsx` loads it on first open).
 */

export interface CustomEmojiDialogProps {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The emoji was added; the dialog has closed itself. */
  onAdded?: (emoji: CustomEmojiDto) => void;
}

interface Picked {
  file: File;
  preview: string;
}

export default function CustomEmojiDialog({
  workspaceId,
  open,
  onOpenChange,
  onAdded,
}: CustomEmojiDialogProps) {
  const queryClient = useQueryClient();
  const custom = useCustomEmoji(workspaceId);
  const ids = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [name, setName] = useState("");
  // The name follows the file until the reader types one of their own.
  const [nameEdited, setNameEdited] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // Free the preview's object URL when it is replaced or the dialog goes.
  useEffect(() => {
    if (!picked) return;
    return () => URL.revokeObjectURL(picked.preview);
  }, [picked]);

  const reset = () => {
    setPicked(null);
    setFileError(null);
    setPreparing(false);
    setName("");
    setNameEdited(false);
    setServerError(null);
  };

  const upload = useMutation({
    mutationFn: ({ file, emojiName }: { file: File; emojiName: string }) =>
      uploadCustomEmoji(workspaceId, emojiName, file, file.name),
    onSuccess: (emoji) => {
      const key = chatKeys.customEmoji(workspaceId);
      queryClient.setQueryData<CustomEmojiDto[]>(key, (old = []) =>
        [...old.filter((e) => e.id !== emoji.id), emoji].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
      void queryClient.invalidateQueries({ queryKey: key });
      reset();
      onOpenChange(false);
      onAdded?.(emoji);
    },
    onError: (err: Error) => {
      // The login redirect is already under way; this would be noise.
      if (isAuthExpiredError(err)) return;
      setServerError(userFacingError(err, "Couldn't upload the emoji. Try again."));
    },
  });

  const choose = async (file: File | undefined) => {
    setServerError(null);
    if (!file) return;
    if (!nameEdited) setName(emojiNameFromFilename(file.name));
    const typeError = emojiTypeError(file);
    if (typeError) {
      setPicked(null);
      setFileError(typeError);
      return;
    }
    setPreparing(true);
    const ready = await prepareEmojiImage(file);
    setPreparing(false);
    setFileError(emojiSizeError(ready));
    setPicked({ file: ready, preview: URL.createObjectURL(ready) });
  };

  const trimmed = name.trim();
  const nameError = trimmed ? emojiNameError(trimmed, custom.byName) : null;
  const canSubmit =
    !!picked &&
    !fileError &&
    !preparing &&
    !!trimmed &&
    !nameError &&
    !upload.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !picked) return;
    setServerError(null);
    upload.mutate({ file: picked.file, emojiName: trimmed });
  };

  const fileId = `${ids}-file`;
  const nameId = `${ids}-name`;
  const nameHintId = `${ids}-name-hint`;
  const fileHintId = `${ids}-file-hint`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add emoji</DialogTitle>
          <DialogDescription>
            Everyone in this workspace can use it in messages and reactions.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <div className="flex items-center gap-4">
            <div
              aria-hidden
              className={cn(
                "flex size-16 shrink-0 items-center justify-center rounded-md border",
                !picked && "border-dashed text-muted-foreground",
              )}
            >
              {picked ? (
                <img
                  src={picked.preview}
                  alt=""
                  className="size-8 object-contain"
                />
              ) : (
                <IconPhotoPlus className="size-6" />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <input
                ref={fileInput}
                id={fileId}
                type="file"
                accept={CUSTOM_EMOJI_TYPES.join(",")}
                aria-label="Image"
                aria-describedby={fileHintId}
                aria-invalid={!!fileError || undefined}
                className="sr-only"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  void choose(file);
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInput.current?.click()}
              >
                {picked ? "Choose another image" : "Choose image"}
              </Button>
              <p
                id={fileHintId}
                className={cn(
                  "text-xs",
                  fileError ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {preparing
                  ? "Preparing the image…"
                  : (fileError ??
                    "PNG, GIF or WebP, up to 256 KB. Still images are resized to 128 × 128.")}
              </p>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor={nameId}>Name</Label>
            <div className="flex items-center gap-1">
              <span aria-hidden className="text-muted-foreground">
                :
              </span>
              <Input
                id={nameId}
                value={name}
                onChange={(e) => {
                  setName(e.target.value.toLowerCase());
                  setNameEdited(true);
                  setServerError(null);
                }}
                placeholder="e.g. shipit"
                aria-describedby={nameHintId}
                aria-invalid={!!nameError || undefined}
                autoComplete="off"
                spellCheck={false}
                maxLength={32}
              />
              <span aria-hidden className="text-muted-foreground">
                :
              </span>
            </div>
            <p
              id={nameHintId}
              className={cn(
                "text-xs",
                nameError ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {nameError ??
                "Lowercase letters, numbers, hyphens and underscores. People type it as :name:."}
            </p>
          </div>
          {serverError && (
            <p role="alert" className="text-sm text-destructive">
              {serverError}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                reset();
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {upload.isPending ? "Adding…" : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
