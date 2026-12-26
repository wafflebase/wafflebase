import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { IconLoader2, IconPaperclip, IconSend } from "@tabler/icons-react";
import { toast } from "sonner";
import { caretInOpenFence } from "@wafflebase/core/chat-markdown";

import { CHAT_BODY_MAX } from "@/api/chat";
import { unansweredBotNotices } from "@/app/workspaces/bots/bot-status";
import { Button } from "@/components/ui/button";
import type { MentionMember } from "@/components/comments/components/CommentComposer";
import { extractMentionedUserIds } from "@/components/comments/mentions";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";
import { cn } from "@/lib/utils";
import { isMac } from "@/components/text-formatting/platform";
import { intlLocale } from "@/lib/i18n/format";
import { BroadcastConfirmDialog } from "./broadcast-confirm-dialog";
import { conversationMessages } from "./conversation.messages";
import { draftStore } from "./draft-store";
import { applyFormatKey, enterSends, linkSelection } from "./markdown-keys";
import { insertUrl, shareFailureMessage, shareFile } from "./share-file";
import type { ComposerBroadcast } from "./use-broadcast";
import { useMentionAutocomplete } from "./use-mention-autocomplete";
import { EmojiInsertButton } from "./emoji-insert-button";
import { useShortcodeAutocomplete } from "./use-shortcode-autocomplete";
import { useBroadcastConfirm } from "./use-broadcast-confirm";

const MAX_TEXTAREA_HEIGHT_PX = 200;

/*
 * Which composer the person last typed in. A channel and its open thread each
 * mount one, and with drafts in both, two syrup Send buttons side by side
 * would break the One Accent Rule: only this one's Send is primary.
 */
let lastFocused: string | null = null;
const focusListeners = new Set<() => void>();
const focusStore = {
  set(id: string | null) {
    if (lastFocused === id) return;
    lastFocused = id;
    for (const listener of focusListeners) listener();
  },
  subscribe(listener: () => void) {
    focusListeners.add(listener);
    return () => {
      focusListeners.delete(listener);
    };
  },
  get: () => lastFocused,
};

/*
 * The box that holds each draft now, by `user:channel`. A shared file's URL
 * goes to whichever box holds its draft when the upload lands — the one it
 * started in may have unmounted (the conversation remounted) — else into the
 * stored draft.
 */
const liveDrafts = new Map<string, (url: string) => void>();
const draftId = (userId: number | undefined, channelId: string) =>
  `${userId ?? ""}:${channelId}`;

interface ComposerProps {
  /** Keys the draft; a thread passes its own key so drafts stay apart. */
  channelId: string;
  /** The signed-in user, who owns the draft; none stores no draft. */
  userId?: number;
  /** Sends the body; must not reject (see the component's note). */
  onSend: (body: string) => void | Promise<void>;
  members?: MentionMember[];
  /**
   * Bots every message here reaches without a mention (a DM's bots). With
   * the bots the draft mentions, each that will not answer now says why.
   */
  addressedBots?: string[];
  placeholder?: string;
  /** Set when the channel cannot take messages; shown in place of sending. */
  disabledReason?: string;
  /**
   * The channel is not known yet: the box is inert, says nothing, and takes
   * `autoFocus` only once this clears.
   */
  waiting?: boolean;
  /** Controls under the box, such as "Also send to channel". */
  footer?: ReactNode;
  autoFocus?: boolean;
  /**
   * ↑ in an empty box, as in Slack: the caller opens the reader's last
   * message for editing. Not called while composing or picking a mention.
   */
  onArrowUpWhenEmpty?: () => void;
  /** The channel's workspace, for presence marks in the `@` list. */
  workspaceId?: string;
  /**
   * `@channel` / `@here`, where the server would keep them; absent, they are
   * neither offered nor tokenized (chat-presence.md § Composer tokenization).
   */
  broadcast?: ComposerBroadcast;
  /** Called with the box's text on each edit the person makes (typing). */
  onType?: (text: string) => void;
}

/**
 * The chat message box. Enter sends and Shift+Enter breaks the line, as every
 * chat app does; inside an open code fence, and on a touch screen, Enter is a
 * newline and Mod+Enter or the button sends. An Enter that confirms an IME composition (Korean, Japanese,
 * Chinese input) is the IME's and never sends. Mod+B / I / Shift+X / E wrap
 * the selection in markdown markers. `@` opens the member
 * autocomplete, and picked mentions are tokenized on send exactly as the
 * comment composer does. The draft is kept per channel (`draft-store.ts`).
 *
 * A file pasted, dropped or picked with the paperclip is uploaded as a
 * document and its URL lands in the box (`share-file.ts`); a URL pasted over
 * a selection makes it a named link.
 *
 * Sending is optimistic: the box clears at once and the caller shows the
 * message as pending. `onSend` must not reject — a failed send is the
 * caller's to show and retry on its row, so the text never comes back here.
 */
export function Composer({
  channelId,
  userId,
  onSend,
  members,
  addressedBots,
  placeholder: placeholderProp,
  disabledReason,
  waiting = false,
  footer,
  autoFocus = false,
  onArrowUpWhenEmpty,
  workspaceId,
  broadcast,
  onType,
}: ComposerProps) {
  const t = conversationMessages().composer;
  const placeholder = placeholderProp ?? t.placeholder;
  const [body, setBody] = useState(() => draftStore.get(userId, channelId));
  const [sending, setSending] = useState(false);
  const [focused, setFocused] = useState(false);
  // Where the caret is, for the hint: Enter means a newline in a code fence.
  const [caret, setCaret] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerId = useId();
  const last = useSyncExternalStore(focusStore.subscribe, focusStore.get, focusStore.get);
  // Names of the files on their way up, for the pending chip.
  const [uploading, setUploading] = useState<{ key: number; name: string }[]>([]);
  const uploadSeq = useRef(0);

  const update = (value: string) => setBody(value);

  const disabled = !!disabledReason || waiting;
  const trimmed = body.trim();

  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (applyFormatKey(e, update)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      // In an open code fence a plain Enter is a newline; Mod+Enter sends.
      if (!enterSends(e)) return;
      e.preventDefault();
      void send();
      return;
    }
    if (
      e.key === "ArrowUp" &&
      onArrowUpWhenEmpty &&
      !e.shiftKey &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      e.currentTarget.value === ""
    ) {
      e.preventDefault();
      onArrowUpWhenEmpty();
    }
  };

  // Only the person's own edits arrive here, IME composition included —
  // never a restored draft — so this is also the typing signal.
  const edited = (value: string) => {
    update(value);
    onType?.(value);
  };
  const mention = useMentionAutocomplete({
    textareaRef,
    onChange: edited,
    members,
    onKeyDown: handleKey,
    broadcasts: broadcast?.options,
    workspaceId,
  });
  // `:shortcode:` emoji, layered over the `@` list (chat-reactions.md R3).
  const shortcode = useShortcodeAutocomplete({
    textareaRef,
    onChange: edited,
    inner: mention.inputProps,
    workspaceId,
  });
  const confirm = useBroadcastConfirm(broadcast);

  // What is sent, and what the server measures: a picked `@name` grows into
  // its `@[name](id)` token, so the limit is checked after that expansion.
  const finalBody = mention.applyMentions(body).trim();
  const tooLong = finalBody.length > CHAT_BODY_MAX;
  const botNotices = unansweredBotNotices(
    members,
    addressedBots,
    extractMentionedUserIds(finalBody),
  );

  // A different channel, or a different signed-in user, is a different
  // draft. The user is often still loading on the first render, though: text
  // typed in that window is the user's own, so it is kept and saved as their
  // draft rather than replaced by whatever was stored.
  const [draftFor, setDraftFor] = useState({ userId, channelId });
  // Bumped when the box takes another draft; the mentions picked for the
  // old one are dropped once that render commits.
  const [draftSwaps, setDraftSwaps] = useState(0);
  if (draftFor.userId !== userId || draftFor.channelId !== channelId) {
    const resolved =
      draftFor.userId === undefined && draftFor.channelId === channelId;
    setDraftFor({ userId, channelId });
    if (!resolved || !body) {
      setBody(draftStore.get(userId, channelId));
      setDraftSwaps((n) => n + 1);
    }
  }
  // Not while rendering: the picked mentions live in a ref, which a render
  // React throws away would not roll back, leaving the kept draft's `@name`s
  // to go out as plain text.
  const resetMentions = mention.reset;
  useEffect(() => {
    if (draftSwaps > 0) resetMentions();
  }, [draftSwaps, resetMentions]);

  // The box is saved as the draft of whoever and wherever it now belongs to,
  // after the render commits: rendering only reads storage, since React may
  // render and then discard (StrictMode, an interrupted concurrent render).
  useEffect(() => {
    draftStore.set(userId, channelId, body);
  }, [userId, channelId, body]);
  useEffect(() => draftStore.dropLegacy(channelId), [channelId]);

  // Grows with the text up to a cap. Measured from the value alone: an empty
  // box is one row however long its placeholder (which a narrow column would
  // otherwise wrap and grow the box for).
  const fit = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (!ta.value) {
      ta.style.height = "";
      ta.style.overflowY = "hidden";
      return;
    }
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`;
    ta.style.overflowY =
      ta.scrollHeight > MAX_TEXTAREA_HEIGHT_PX ? "auto" : "hidden";
  }, []);
  useLayoutEffect(fit, [body, fit]);
  // A width change (a thread opening beside the channel, a resized panel)
  // rewraps the text, so the height is measured again.
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta || typeof ResizeObserver === "undefined") return;
    let width = ta.clientWidth;
    const observer = new ResizeObserver(() => {
      if (ta.clientWidth === width) return;
      width = ta.clientWidth;
      fit();
    });
    observer.observe(ta);
    return () => observer.disconnect();
  }, [fit]);

  // Leaving, this box stops being the one whose Send is primary.
  useEffect(
    () => () => {
      if (focusStore.get() === composerId) focusStore.set(null);
    },
    [composerId],
  );

  // Not on a touch device, where focusing would throw up the keyboard over
  // the conversation the reader just opened.
  // Focus taken here puts the caret at the end, so a restored draft is
  // continued rather than typed in front of; a box already focused keeps the
  // caret the reader placed. A draft that arrives later needs nothing: the
  // value assignment itself moves the caret to the end.
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta || !autoFocus || disabled || isCoarsePointer()) return;
    if (document.activeElement === ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, [autoFocus, disabled, channelId]);

  const canSend = !disabled && !sending && !!trimmed && !tooLong;
  const primary = canSend && (last === null || last === composerId);

  // The box clears at once: the caller shows the message as pending and
  // owns failure (the row offers Retry), so `onSend` never hands the text
  // back. Order across quick sends is kept where the posts are made
  // (`useSendMessage` queues them per channel), not here.
  const send = async () => {
    if (!trimmed || sending || disabled || tooLong) return;
    // Send reached from the keyboard is about to disable itself, which would
    // drop focus to the page; typing goes on in the box instead. (A click
    // never takes focus from the box: see the button's pointerdown.)
    const fromButton = document.activeElement === sendRef.current;
    // Asked before anything is queued: Cancel leaves the draft as it was.
    const asked = confirm.ask(finalBody);
    if (asked !== true && !(await asked)) return;
    setSending(true);
    update("");
    mention.reset();
    if (fromButton) textareaRef.current?.focus();
    try {
      await onSend(finalBody);
    } finally {
      setSending(false);
    }
  };

  // Shift+Enter is invisible until explained; a touch keyboard has its own
  // return key, so the hint is for fine pointers only.
  const showHint = focused && !!trimmed && !disabled && !tooLong;
  const inFence = caretInOpenFence(body, Math.min(caret ?? body.length, body.length));
  const hasFooterContent =
    !!disabledReason || tooLong || !!footer || uploading.length > 0;

  // A landed URL goes in at the caret while the box has focus, else at the
  // end. Built on the latest body, so uploads landing together all keep
  // theirs.
  const insertShared = useCallback((url: string) => {
    const ta = textareaRef.current;
    const caret =
      ta && ta === document.activeElement ? ta.selectionStart : null;
    let placed: number | null = null;
    setBody((prev) => {
      const next = insertUrl(prev, Math.min(caret ?? prev.length, prev.length), url);
      placed = next.caret;
      return next.value;
    });
    if (caret !== null) {
      requestAnimationFrame(() => {
        if (placed !== null) ta?.setSelectionRange(placed, placed);
      });
    }
  }, []);
  useEffect(() => {
    const id = draftId(userId, channelId);
    liveDrafts.set(id, insertShared);
    return () => {
      if (liveDrafts.get(id) === insertShared) liveDrafts.delete(id);
    };
  }, [userId, channelId, insertShared]);
  const canShare = !!workspaceId && !disabled;
  const share = (files: File[]) => {
    if (!workspaceId) return;
    const target = { userId, channelId };
    for (const file of files) {
      const key = ++uploadSeq.current;
      setUploading((list) => [...list, { key, name: file.name }]);
      shareFile(workspaceId, file)
        .then((url) => {
          const live = liveDrafts.get(draftId(target.userId, target.channelId));
          if (live) {
            live(url);
          } else {
            const text = draftStore.get(target.userId, target.channelId);
            draftStore.set(target.userId, target.channelId, insertUrl(text, text.length, url).value);
          }
        })
        .catch((err: unknown) => toast.error(shareFailureMessage(file, err)))
        .finally(() => setUploading((list) => list.filter((u) => u.key !== key)));
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length > 0) {
      if (!canShare) return;
      e.preventDefault();
      share(files);
      return;
    }
    // A URL over a selection names it: `[selection](url)`.
    const ta = e.currentTarget;
    const linked = linkSelection(
      ta.value,
      ta.selectionStart,
      ta.selectionEnd,
      e.clipboardData.getData("text/plain"),
    );
    if (!linked) return;
    e.preventDefault();
    edited(linked.value);
    requestAnimationFrame(() => ta.setSelectionRange(linked.caret, linked.caret));
  };
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!canShare || !hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!canShare || !hasFiles(e)) return;
    // Ours alone: the documents list or an editor under the panel would
    // otherwise import the same file again.
    e.preventDefault();
    e.stopPropagation();
    share(Array.from(e.dataTransfer.files));
    textareaRef.current?.focus();
  };

  return (
    <div className="@container/composer flex flex-col gap-1.5">
      {/* Before sending, not after: a bot that will not answer leaves no
          trace in the conversation, so this is the only place to say so. */}
      <div aria-live="polite" className="empty:hidden space-y-0.5 text-xs text-muted-foreground">
        {botNotices.map((notice) => (
          <p key={notice}>{notice}</p>
        ))}
      </div>
      {/* A quieter focus than other inputs (DESIGN.md § Inputs): the box is
          focused for as long as a conversation is open, so a 3px halo would
          sit at the bottom of every screen, twice with a thread open. */}
      <div
        onDragOver={onDragOver}
        onDrop={onDrop}
        className={cn(
          "relative flex items-end gap-1 rounded-md border border-input-border bg-background p-1 transition-[color,box-shadow]",
          "focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/30",
          disabledReason && "opacity-60",
        )}
      >
        <textarea
          ref={textareaRef}
          value={body}
          {...shortcode.inputProps}
          onPaste={onPaste}
          onFocus={() => {
            setFocused(true);
            focusStore.set(composerId);
          }}
          onBlur={() => setFocused(false)}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          disabled={disabled}
          rows={1}
          placeholder={placeholder}
          aria-label={placeholder}
          aria-invalid={tooLong || undefined}
          aria-describedby={
            disabledReason ? `${channelId}-composer-reason` : undefined
          }
          // 16px below `md` so iOS does not zoom the page on focus.
          // The placeholder keeps to one line, cut with an ellipsis, so a
          // narrow column never clips a wrapped second line.
          className="caret-primary placeholder:text-muted-foreground placeholder:truncate min-h-9 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-base outline-none disabled:cursor-not-allowed md:pointer-fine:text-sm"
        />
        {workspaceId && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t.upload}
              title={t.upload}
              disabled={disabled}
              onClick={() => fileInputRef.current?.click()}
              className="size-8 shrink-0 pointer-coarse:size-11"
            >
              <IconPaperclip />
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              tabIndex={-1}
              aria-hidden
              data-testid="composer-file-input"
              onChange={(e) => {
                const files = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = "";
                if (files.length > 0) share(files);
                textareaRef.current?.focus();
              }}
            />
          </>
        )}
        <EmojiInsertButton
          textareaRef={textareaRef}
          onChange={edited}
          disabled={disabled}
          workspaceId={workspaceId}
        />
        {/* Syrup only once there is something to send, and only in the box
            last typed in: a channel and its open thread each mount a
            composer, and two primary buttons side by side break the One
            Accent Rule. Pressing it never takes focus from the box, so the
            phone keyboard stays up and typing goes on. */}
        <Button
          ref={sendRef}
          type="button"
          size="icon"
          variant={primary ? "default" : canSend ? "secondary" : "ghost"}
          aria-label={t.send}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => void send()}
          disabled={!canSend}
          className="size-8 shrink-0 pointer-coarse:size-11"
        >
          <IconSend />
        </Button>
        {mention.listbox}
        {shortcode.listbox}
      </div>
      <BroadcastConfirmDialog
        pending={confirm.pending}
        onAnswer={(ok) => {
          confirm.answer(ok);
          if (!ok) textareaRef.current?.focus();
        }}
      />
      {/* The row is always there on a fine pointer, so the hint appearing
          never pushes the conversation up. */}
      <div
        className={cn(
          "flex min-h-5 items-center justify-between gap-3 text-xs text-muted-foreground",
          !hasFooterContent && "pointer-coarse:hidden",
        )}
      >
        {disabledReason ? (
          <span id={`${channelId}-composer-reason`}>{disabledReason}</span>
        ) : tooLong ? (
          <span className="text-destructive">
            {t.overLimit(
              finalBody.length - CHAT_BODY_MAX,
              CHAT_BODY_MAX.toLocaleString(intlLocale()),
            )}
          </span>
        ) : (
          // In a column too narrow for both, the hint yields to the footer
          // rather than each wrapping onto two lines beside the other.
          <span
            className={cn(
              "pointer-coarse:hidden",
              !!footer && "@max-md/composer:hidden",
              !showHint && "invisible",
            )}
          >
            {inFence ? t.hintFence(isMac ? "⌘" : "Ctrl+") : t.hint}
          </span>
        )}
        {uploading.length > 0 && (
          <span
            role="status"
            className="inline-flex min-w-0 items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5"
          >
            <IconLoader2 aria-hidden className="size-3 shrink-0 animate-spin" />
            <span className="truncate">
              {uploading.length === 1
                ? t.uploadingOne(uploading[0].name)
                : t.uploadingMany(uploading.length)}
            </span>
          </span>
        )}
        {footer}
      </div>
    </div>
  );
}
