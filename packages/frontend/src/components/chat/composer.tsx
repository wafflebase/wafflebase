import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { IconSend } from "@tabler/icons-react";
import { caretInOpenFence } from "@wafflebase/core/chat-markdown";

import { CHAT_BODY_MAX } from "@/api/chat";
import { unansweredBotNotices } from "@/app/workspaces/bots/bot-status";
import { Button } from "@/components/ui/button";
import type { MentionMember } from "@/components/comments/components/CommentComposer";
import { extractMentionedUserIds } from "@/components/comments/mentions";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";
import { cn } from "@/lib/utils";
import { isMac } from "@/components/text-formatting/platform";
import { BroadcastConfirmDialog } from "./broadcast-confirm-dialog";
import { draftStore } from "./draft-store";
import { applyFormatKey, enterSends } from "./markdown-keys";
import type { ComposerBroadcast } from "./use-broadcast";
import { useMentionAutocomplete } from "./use-mention-autocomplete";
import { EmojiInsertButton } from "./emoji-insert-button";
import { useShortcodeAutocomplete } from "./use-shortcode-autocomplete";
import { useBroadcastConfirm } from "./use-broadcast-confirm";

const MAX_TEXTAREA_HEIGHT_PX = 200;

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
 * chat app does; inside an open code fence Enter is a newline and Mod+Enter
 * sends. An Enter that confirms an IME composition (Korean, Japanese,
 * Chinese input) is the IME's and never sends. Mod+B / I / Shift+X / E wrap
 * the selection in markdown markers. `@` opens the member
 * autocomplete, and picked mentions are tokenized on send exactly as the
 * comment composer does. The draft is kept per channel in `sessionStorage`.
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
  placeholder = "Message",
  disabledReason,
  waiting = false,
  footer,
  autoFocus = false,
  onArrowUpWhenEmpty,
  workspaceId,
  broadcast,
  onType,
}: ComposerProps) {
  const [body, setBody] = useState(() => draftStore.get(userId, channelId));
  const [sending, setSending] = useState(false);
  const [focused, setFocused] = useState(false);
  // Where the caret is, for the hint: Enter means a newline in a code fence.
  const [caret, setCaret] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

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

  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`;
    ta.style.overflowY =
      ta.scrollHeight > MAX_TEXTAREA_HEIGHT_PX ? "auto" : "hidden";
  }, [body]);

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

  // The box clears at once: the caller shows the message as pending and
  // owns failure (the row offers Retry), so `onSend` never hands the text
  // back. Order across quick sends is kept where the posts are made
  // (`useSendMessage` queues them per channel), not here.
  const send = async () => {
    if (!trimmed || sending || disabled || tooLong) return;
    // Asked before anything is queued: Cancel leaves the draft as it was.
    const asked = confirm.ask(finalBody);
    if (asked !== true && !(await asked)) return;
    setSending(true);
    update("");
    mention.reset();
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
  const hasFooterContent = !!disabledReason || tooLong || !!footer;

  return (
    <div className="@container/composer flex flex-col gap-1.5">
      {/* Before sending, not after: a bot that will not answer leaves no
          trace in the conversation, so this is the only place to say so. */}
      <div aria-live="polite" className="empty:hidden space-y-0.5 text-xs text-muted-foreground">
        {botNotices.map((notice) => (
          <p key={notice}>{notice}</p>
        ))}
      </div>
      <div
        className={cn(
          "relative flex items-end gap-1 rounded-md border border-input-border bg-background p-1 transition-[color,box-shadow]",
          "focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
          disabledReason && "opacity-60",
        )}
      >
        <textarea
          ref={textareaRef}
          value={body}
          {...shortcode.inputProps}
          onFocus={() => setFocused(true)}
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
          className="caret-primary placeholder:text-muted-foreground min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-base outline-none disabled:cursor-not-allowed md:text-sm"
        />
        <EmojiInsertButton
          textareaRef={textareaRef}
          onChange={edited}
          disabled={disabled}
        />
        {/* Syrup only once there is something to send: a channel and its
            open thread each mount a composer, and two idle primary buttons
            side by side break the One Accent Rule. */}
        <Button
          type="button"
          size="icon"
          variant={canSend ? "default" : "ghost"}
          aria-label="Send message"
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
            {finalBody.length - CHAT_BODY_MAX} characters over the{" "}
            {CHAT_BODY_MAX.toLocaleString()} limit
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
            {inFence
              ? `Enter for new line in code · ${isMac ? "⌘" : "Ctrl+"}Enter to send`
              : "Enter to send · Shift+Enter for new line"}
          </span>
        )}
        {footer}
      </div>
    </div>
  );
}
