import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { useInRouterContext } from "react-router-dom";
import {
  IconChevronRight,
  IconBan,
  IconCopy,
  IconDots,
  IconFlag,
  IconLink,
  IconMail,
  IconMessageReply,
  IconMoodSmile,
  IconPencil,
  IconTrash,
} from "@tabler/icons-react";
import { toast } from "sonner";
import { chatPlainText } from "@wafflebase/core/chat-markdown";
import { copyText } from "@wafflebase/core/clipboard";

import type { ChatMessageDto } from "@/api/chat";
import { CHAT_BODY_MAX } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { avatarInitials } from "@/components/avatar-size";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { MentionMember } from "@/components/comments/components/CommentComposer";
import {
  mentionBodyToPlainText,
  parseMentionBody,
} from "@/components/comments/mentions";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { cn } from "@/lib/utils";
import type { ChatLine } from "./chat-cache";
import {
  formatFullTime,
  formatShortTime,
  formatTime,
  lastReplyLabel,
} from "./format-time";
import type { MessageGroup } from "./group-messages";
import { applyFormatKey, enterSends } from "./markdown-keys";
import { InAppLink, MessageBody } from "./message-body";
import { MessageAttachments } from "./message-attachments";
import { messageMessages } from "./message.messages";
import { chatMessages } from "./messages";
import { ProfileCard } from "./profile-card";
import {
  HoverReactionButtons,
  LineReactionChips,
  LineReactionPicker,
  SheetReactionRow,
} from "./message-reactions";
import { useLineReactions, type LineReactions } from "./use-line-reactions";
import { mentionsUser, messageLink } from "./message-links";
import { useDeleteMessage, useEditMessage } from "./use-chat";
import { useLongPress } from "@/hooks/use-long-press";
import { WelcomeCard } from "./welcome-card";
import { useMentionAutocomplete } from "./use-mention-autocomplete";
import { EmojiInsertButton } from "./emoji-insert-button";
import { useShortcodeAutocomplete } from "./use-shortcode-autocomplete";
import { ROW_ATTR } from "./use-roving-messages";
import { BlockDialog } from "@/components/moderation/block-dialog";
import { ReportDialog } from "@/components/moderation/report-dialog";
import { collapseReason, useReveal } from "@/components/moderation/use-reveal";
import {
  useReportMessage,
  useSetBlocked,
} from "@/components/moderation/use-moderation";

async function copyToClipboard(text: string, done: string, failed: string) {
  try {
    await copyText(text);
    toast.success(done);
  } catch {
    toast.error(failed);
  }
}

function ChatAvatar({ author }: { author: ChatMessageDto["author"] }) {
  const name = author?.username ?? "?";
  return (
    <Avatar className="size-8 shrink-0">
      {author?.photo && <AvatarImage src={author.photo} alt="" />}
      <AvatarFallback className="text-xs">{avatarInitials(name)}</AvatarFallback>
    </Avatar>
  );
}

/** What a log hands every line it draws; the parts a thread lacks are optional. */
export interface LineHost {
  workspaceId: string;
  me: number;
  /** Who the edit box can mention. */
  members?: MentionMember[];
  highlightId?: string | null;
  /** The message a link landed on: `aria-current="location"` past the flash. */
  currentId?: string | null;
  /** The roving tab stop: the one row (and its controls) Tab reaches. */
  activeId?: string | null;
  /** The message open for editing; the log owns it so ↑ can open one. */
  editingId?: string | null;
  onEdit?: (id: string) => void;
  onEditDone?: (id: string) => void;
  /** Omitted inside a thread, where a reply cannot start another thread. */
  onOpenThread?: (rootId: string) => void;
  onRetry?: (clientId: string) => void;
  onDiscard?: (clientId: string) => void;
  /**
   * Mark unread from this message (menu, Alt+click). Omitted where the log
   * has no read position to move: a thread, a channel previewed unjoined.
   */
  onMarkUnread?: (message: ChatLine) => void;
  /** The channel is archived: chips show, nothing new can be reacted. */
  readOnly?: boolean;
  /**
   * The reader is a workspace owner, who may delete anybody's message in a
   * channel they can read (docs/design/report-and-block.md).
   */
  canModerate?: boolean;
}

interface GroupProps extends LineHost {
  group: MessageGroup;
}

/**
 * One author's run of messages: avatar and name once, then each line. Each
 * line is its own list item, so the list counts messages, not runs.
 */
export function MessageGroupView({ group, ...host }: GroupProps) {
  const lines = [group.first, ...group.rest];
  return (
    <>
      {lines.map((m, i) => (
        <MessageLine
          key={m.id}
          message={m}
          showHeader={i === 0}
          author={group.author}
          host={host}
        />
      ))}
    </>
  );
}

/** Focus a message's row by its element id: after a confirm closes, say. */
function focusRowOf(id: string) {
  document
    .getElementById(`chat-message-${id}`)
    ?.focus({ preventScroll: true });
}

interface LineProps {
  message: ChatLine;
  showHeader: boolean;
  author: ChatMessageDto["author"];
  host: LineHost;
}

function MessageLine({ message, showHeader, author, host }: LineProps) {
  const { workspaceId, me, onOpenThread } = host;
  const t = messageMessages();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // A log that owns the edit (so ↑ in its composer can open one) passes
  // `onEdit`; a line on its own keeps the state itself.
  const managed = host.onEdit !== undefined;
  const [editingHere, setEditingHere] = useState(false);
  const editing = managed ? host.editingId === message.id : editingHere;
  const mode = editing
    ? "edit"
    : confirmingDelete
      ? "confirm-delete"
      : "view";
  const setMode = (next: "view" | "edit" | "confirm-delete") => {
    setConfirmingDelete(next === "confirm-delete");
    if (!managed) setEditingHere(next === "edit");
    else if (next === "edit") host.onEdit?.(message.id);
    else if (editing) host.onEditDone?.(message.id);
  };
  const remove = useDeleteMessage(workspaceId);
  const local = message.localState;
  const mine = !!message.author && message.author.id === me;
  const canAct = mine && !message.deleted && !local;
  // An owner deletes anybody's message; the server checks it again.
  const canDelete =
    (mine || !!host.canModerate) && !message.deleted && !local;
  // Report and Block are for somebody else's message.
  const other = !!message.author && !mine && !message.deleted && !local;
  const [reporting, setReporting] = useState(false);
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const report = useReportMessage(workspaceId);
  const setBlocked = useSetBlocked();
  // A reported message, or one by somebody the reader blocked, collapses to
  // one line until they ask to see it.
  const { collapsed, reveal } = useReveal(
    message.deleted
      ? null
      : collapseReason(!!message.reportedByMe, !!message.authorBlocked),
  );
  const canReply =
    !!onOpenThread &&
    !message.threadRootId &&
    !message.deleted &&
    !local &&
    !collapsed;
  const hasActions = !message.deleted && !local && !collapsed;
  const markUnread =
    host.onMarkUnread && hasActions
      ? () => host.onMarkUnread!(message)
      : undefined;
  const mentionsMe = !message.deleted && mentionsUser(message.body, me);
  // The roving tab stop: only the active row, and the controls inside it,
  // are in the tab order. A host without one (a lone line) keeps them all.
  const active = host.activeId === undefined || host.activeId === message.id;
  const tabIndex = active ? undefined : -1;
  // A finger has no hover, so a touch screen gets no hover toolbar: the
  // actions open as a sheet, from a press-and-hold on the message the way
  // Slack and Google Chat do it, or from a "⋯" that a tap on the message
  // shows — the tap is to a finger what hovering is to a mouse, and nobody
  // has to know about the hold.
  const coarse = useCoarsePointer();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [byGesture, setByGesture] = useState(false);
  const touchActions = coarse && mode === "view" && hasActions;
  const longPress = useLongPress(() => {
    setByGesture(true);
    setSheetOpen(true);
  }, touchActions);
  const authorName = author?.username ?? chatMessages().common.deletedUser;
  const toggleBlock = (blocked: boolean) =>
    setBlocked.mutate(
      { userId: message.author!.id, blocked },
      {
        onSuccess: () => {
          setConfirmingBlock(false);
          toast.success(
            blocked
              ? t.toasts.blocked(authorName)
              : t.toasts.unblocked(authorName),
          );
        },
        onError: (err) =>
          toast.error(
            userFacingError(
              err,
              blocked ? t.toasts.blockFailed : t.toasts.unblockFailed,
            ),
          ),
      },
    );
  const moderationProps = other
    ? {
        onReport: () => setReporting(true),
        blockLabel: message.authorBlocked
          ? t.actions.unblock(authorName)
          : t.actions.block(authorName),
        onBlock: () =>
          message.authorBlocked ? toggleBlock(false) : setConfirmingBlock(true),
      }
    : {};
  const reactions = useLineReactions(message, workspaceId, !!host.readOnly);
  // A tap on the message itself, not on a link or button in it, selects the
  // row: focus lands on it and its "⋯" shows (`focus-within`).
  const selectOnTap = (e: MouseEvent<HTMLElement>) => {
    const hit = (e.target as Element).closest(
      "a, button, input, textarea, label, [role='button']",
    );
    if (hit && e.currentTarget.contains(hit)) return;
    e.currentTarget.focus({ preventScroll: true });
  };
  const link = messageLink(workspaceId, message);
  const copyLink = () =>
    void copyToClipboard(
      link,
      t.toasts.linkCopied,
      t.toasts.linkCopyFailed,
    );
  // T, like Enter: a message's thread, or the thread a reply also sent to
  // the channel belongs to.
  const openThread = canReply
    ? () => onOpenThread!(message.id)
    : message.threadRootId && message.alsoInChannel && onOpenThread
      ? () => onOpenThread(message.threadRootId!)
      : undefined;
  // A focused row's letter keys, Slack's: E edit, T thread, Delete delete,
  // C copy link, U mark unread (R reacts, in `useLineReactions`). On the
  // row itself only — in its edit box they are letters.
  const onRowKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    reactions.rowProps.onKeyDown(e);
    if (e.defaultPrevented || e.target !== e.currentTarget) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.nativeEvent.isComposing || mode !== "view") return;
    // Folded (reported, or by somebody blocked): no actions until revealed.
    if (collapsed) return;
    const key = e.key.toLowerCase();
    const action =
      key === "e" && canAct
        ? () => setMode("edit")
        : key === "t"
          ? openThread
          : (e.key === "Delete" || e.key === "Backspace") && canDelete
            ? () => setMode("confirm-delete")
            : key === "c" && hasActions
              ? copyLink
              : key === "u"
                ? markUnread
                : undefined;
    if (!action) return;
    e.preventDefault();
    action();
  };
  const cancelDelete = () => {
    setMode("view");
    focusRowOf(message.id);
  };
  // Read as one item: who and when as its name, the text as its
  // description, so the row is not the whole subtree read out.
  const rowId = `chat-message-${message.id}`;
  // Wafflebase's own welcome renders as a card with actions; any other
  // system kind, unknown to this client, reads as an ordinary line.
  const welcome = message.systemKind === "welcome" && !message.deleted;
  // What hangs under the body: the delete confirm, reactions, the thread.
  const footer = (
    <>
      {mode === "confirm-delete" && (
        <ConfirmDelete
          pending={remove.isPending}
          onCancel={cancelDelete}
          onConfirm={() =>
            remove.mutate(message, {
              // The row stays a tombstone, or goes (nothing hangs off
              // it) and the log hands focus to the row in its place.
              onSuccess: () => {
                setMode("view");
                focusRowOf(message.id);
              },
              onError: (err) =>
                toast.error(
                  userFacingError(err, t.toasts.deleteFailed),
                ),
            })
          }
        />
      )}
      {mode === "view" && !collapsed && (
        <LineReactionChips
          r={reactions}
          message={message}
          workspaceId={workspaceId}
          me={me}
          readOnly={!!host.readOnly}
          coarse={coarse}
          tabIndex={tabIndex}
        />
      )}
      {message.replyCount > 0 && onOpenThread && !message.threadRootId && (
        <ThreadSummary
          replyCount={message.replyCount}
          lastReplyAt={message.lastReplyAt}
          tabIndex={tabIndex}
          onOpen={() => onOpenThread(message.id)}
        />
      )}
    </>
  );

  return (
    <li
      id={rowId}
      data-message-id={message.id}
      {...{ [ROW_ATTR]: message.id }}
      aria-labelledby={`${rowId}-meta`}
      aria-describedby={`${rowId}-body`}
      tabIndex={
        host.activeId === undefined
          ? touchActions
            ? -1
            : undefined
          : active
            ? 0
            : -1
      }
      aria-busy={local === "pending" || undefined}
      aria-current={
        host.currentId && host.currentId === message.id ? "location" : undefined
      }
      {...reactions.rowProps}
      onKeyDown={onRowKeyDown}
      {...longPress}
      onClick={(e) => {
        // Alt+click marks unread from here, as in Slack.
        if (e.altKey && markUnread) {
          e.preventDefault();
          markUnread();
        } else if (touchActions) selectOnTap(e);
      }}
      className={cn(
        "group/message relative flex gap-3 px-4 py-1 outline-none hover:bg-muted/60",
        "focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50",
        "motion-safe:transition-colors motion-safe:duration-700",
        // A message that mentions the reader: the butter wash, stronger in
        // dark mode where 18% butter on charcoal barely shows, and a 2px
        // leading bar drawn as an inset shadow so nothing shifts.
        (mentionsMe || highlighted(host, message)) &&
          "shadow-[inset_2px_0_0_var(--color-selected-foreground)]",
        mentionsMe &&
          "bg-selected/40 hover:bg-selected/50 dark:bg-selected/80 dark:hover:bg-selected/90",
        highlighted(host, message) && "bg-selected hover:bg-selected",
        showHeader && "mt-2 pt-2",
        // The hold is ours, not the browser's text-selection callout.
        touchActions &&
          "select-none [-webkit-touch-callout:none] focus-within:bg-muted/60",
        sheetOpen && "bg-muted/60",
      )}
    >
      {welcome ? (
        <WelcomeCard
          workspaceId={workspaceId}
          metaId={`${rowId}-meta`}
          bodyId={`${rowId}-body`}
          tabIndex={tabIndex}
          time={
            <MessageTime
              link={link}
              createdAt={message.createdAt}
              tabIndex={tabIndex}
            />
          }
        >
          {footer}
        </WelcomeCard>
      ) : (
        <>
          <div className="w-8 shrink-0">
            {showHeader ? (
              author ? (
                <ProfileCard workspaceId={workspaceId} user={author} me={me}>
                  {/* The name beside it opens the same card from the keyboard. */}
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={t.row.profileOf(authorName)}
                    className="rounded-full outline-none"
                  >
                    <ChatAvatar author={author} />
                  </button>
                </ProfileCard>
              ) : (
                <ChatAvatar author={author} />
              )
            ) : (
              // Read to a screen reader from the prefix below, not from here:
              // this one is only there on hover. Always laid out, only hidden, and
              // on the message's own 20px line: shown as an inline box it took
              // this div's inherited 24px line instead, so hovering a run of
              // continuation lines grew each row by 4px and the list jumped.
              <time
                aria-hidden
                dateTime={message.createdAt}
                title={formatFullTime(message.createdAt)}
                className="invisible block whitespace-nowrap text-xs leading-5 text-muted-foreground tabular-nums group-hover/message:visible group-focus-within/message:visible"
              >
                {formatShortTime(message.createdAt)}
              </time>
            )}
          </div>
          <div className="min-w-0 flex-1">
            {showHeader ? (
              <div id={`${rowId}-meta`} className="flex items-baseline gap-2">
                {author ? (
                  <ProfileCard workspaceId={workspaceId} user={author} me={me}>
                    <button
                      type="button"
                      tabIndex={tabIndex}
                      className="truncate rounded-sm text-sm font-semibold text-foreground outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {authorName}
                    </button>
                  </ProfileCard>
                ) : (
                  <span className="truncate text-sm font-semibold text-foreground">
                    {authorName}
                  </span>
                )}
                {author?.kind === "bot" && (
                  <Badge variant="outline" className="self-center">
                    {chatMessages().common.bot}
                  </Badge>
                )}
                <MessageTime
                  link={link}
                  createdAt={message.createdAt}
                  tabIndex={tabIndex}
                />
              </div>
            ) : (
              // A continuation line shows neither name nor (until hover) time;
              // a screen reader landing on it still hears whose and when.
              <span id={`${rowId}-meta`} className="sr-only">
                {t.row.srMeta(authorName, formatTime(message.createdAt))}
              </span>
            )}
            {message.threadRootId && message.alsoInChannel && onOpenThread && (
              <button
                type="button"
                tabIndex={tabIndex}
                onClick={() => onOpenThread(message.threadRootId!)}
                className="rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {t.row.repliedToThread}
              </button>
            )}
            {mode === "edit" ? (
              <EditBox
                message={message}
                workspaceId={workspaceId}
                members={host.members}
                onDone={() => setMode("view")}
              />
            ) : message.deleted ? (
              <p id={`${rowId}-body`} className="text-sm italic text-muted-foreground">
                {t.row.deleted}
              </p>
            ) : collapsed ? (
              <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-muted-foreground">
                <span className="italic">
                  {collapsed === "reported"
                    ? t.row.youReported
                    : t.row.fromBlocked}
                </span>
                <span aria-hidden>·</span>
                <button
                  type="button"
                  tabIndex={tabIndex}
                  onClick={reveal}
                  className="rounded-sm font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
                >
                  {t.row.show}
                </button>
              </p>
            ) : (
              <div
                id={`${rowId}-body`}
                className={cn(
                  "flex flex-wrap items-baseline gap-x-1",
                  local === "pending" && "opacity-60",
                )}
              >
                <MessageBody
                  body={message.body}
                  me={me}
                  tabbable={active}
                  refs={message.refs}
                  channelId={message.channelId}
                  workspaceId={workspaceId}
                  suffix={
                    message.editedAt && (
                      <span className="text-xs text-muted-foreground">
                        {t.row.edited}
                      </span>
                    )
                  }
                />
                {local === "pending" && (
                  <span className="sr-only">{t.row.sending}</span>
                )}
              </div>
            )}
            {mode !== "edit" &&
              !message.deleted &&
              !collapsed &&
              local !== "pending" && (
                <MessageAttachments
                  message={message}
                  me={me}
                  workspaceId={workspaceId}
                  tabbable={active}
                />
              )}
            {local === "failed" && message.clientId && (
              <div
                role="group"
                aria-label={t.row.notSentGroup}
                className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs"
              >
                <span className="font-medium text-destructive">
                  {t.row.notSent}
                </span>
                {message.failure?.reason && (
                  <span className="text-muted-foreground">
                    {message.failure.reason}
                  </span>
                )}
                <span aria-hidden className="text-muted-foreground">
                  ·
                </span>
                {/* A refusal the server will repeat (a 400/404/409) offers no Retry. */}
                {message.failure?.retryable !== false && (
                  <>
                    <button
                      type="button"
                      tabIndex={tabIndex}
                      onClick={() => host.onRetry?.(message.clientId!)}
                      className="rounded-sm font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
                    >
                      {chatMessages().common.retry}
                    </button>
                    <span aria-hidden className="text-muted-foreground">
                      ·
                    </span>
                  </>
                )}
                <button
                  type="button"
                  tabIndex={tabIndex}
                  onClick={() => host.onDiscard?.(message.clientId!)}
                  className="rounded-sm text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
                >
                  {t.row.discard}
                </button>
              </div>
            )}
            {footer}
          </div>
        </>
      )}
      {touchActions && (
        <TouchActions
          message={message}
          workspaceId={workspaceId}
          tabIndex={tabIndex}
          open={sheetOpen}
          byGesture={byGesture}
          onOpenChange={(open) => {
            setSheetOpen(open);
            if (!open) setByGesture(false);
          }}
          onReply={canReply ? () => onOpenThread!(message.id) : undefined}
          onEdit={canAct ? () => setMode("edit") : undefined}
          onDelete={canDelete ? () => setMode("confirm-delete") : undefined}
          onMarkUnread={markUnread}
          {...moderationProps}
          reactions={reactions}
        />
      )}
      {other && (
        <>
          <ReportDialog
            open={reporting}
            onOpenChange={setReporting}
            noun="message"
            onSubmit={(input) => report(message, input)}
          />
          <BlockDialog
            name={confirmingBlock ? authorName : null}
            pending={setBlocked.isPending}
            onConfirm={() => toggleBlock(true)}
            onCancel={() => setConfirmingBlock(false)}
          />
        </>
      )}
      <LineReactionPicker r={reactions} coarse={coarse} />
      {!coarse && mode === "view" && hasActions && (
        <div
          className={cn(
            // Lifted clear of the row's first line and off the hover wash.
            "absolute -top-4 right-3 flex items-center rounded-md border bg-background p-0.5 shadow-sm",
            "opacity-0 group-hover/message:opacity-100 group-focus-visible/message:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100",
          )}
        >
          <HoverReactionButtons r={reactions} tabIndex={tabIndex} />
          {canReply && (
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              tabIndex={tabIndex}
              aria-label={t.actions.replyInThread}
              title={t.actions.replyInThread}
              onClick={() => onOpenThread!(message.id)}
            >
              <IconMessageReply />
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                tabIndex={tabIndex}
                aria-label={t.actions.more}
                title={t.actions.more}
              >
                <IconDots />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() =>
                  void copyToClipboard(
                    mentionBodyToPlainText(message.body),
                    t.toasts.messageCopied,
                    t.toasts.messageCopyFailed,
                  )
                }
              >
                <IconCopy />
                {t.actions.copyText}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={copyLink}>
                <IconLink />
                {t.actions.copyLink}
              </DropdownMenuItem>
              {markUnread && (
                <DropdownMenuItem onSelect={markUnread}>
                  <IconMail />
                  {t.actions.markUnread}
                </DropdownMenuItem>
              )}
              {reactions.hasReactions && (
                <DropdownMenuItem
                  // After the menu has closed and handed focus back, or
                  // that focus move would dismiss the panel as it opens.
                  onSelect={() =>
                    setTimeout(() =>
                      reactions.setReactorsFor(message.reactions![0].emoji),
                    )
                  }
                >
                  <IconMoodSmile />
                  {t.actions.viewReactions}
                </DropdownMenuItem>
              )}
              {other && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    // After the menu has closed, or its focus return would
                    // land behind the dialog as it opens.
                    onSelect={() => setTimeout(() => setReporting(true))}
                  >
                    <IconFlag />
                    {t.actions.report}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      setTimeout(() => moderationProps.onBlock?.())
                    }
                  >
                    <IconBan />
                    {moderationProps.blockLabel}
                  </DropdownMenuItem>
                </>
              )}
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  {canAct && (
                    <DropdownMenuItem onSelect={() => setMode("edit")}>
                      <IconPencil />
                      {t.actions.edit}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setMode("confirm-delete")}
                  >
                    <IconTrash />
                    {t.actions.delete}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </li>
  );
}

/**
 * The header's time: the clock, the full date as its tooltip, and the
 * message's own link — opened in place, or copied from the browser's menu.
 */
function MessageTime({
  link,
  createdAt,
  tabIndex,
}: {
  link: string;
  createdAt: string;
  tabIndex?: number;
}) {
  const routed = useInRouterContext();
  const className =
    "rounded-sm text-xs text-muted-foreground tabular-nums outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";
  const time = <time dateTime={createdAt}>{formatTime(createdAt)}</time>;
  const title = formatFullTime(createdAt);
  return routed ? (
    <InAppLink url={link} tabIndex={tabIndex} title={title} className={className}>
      {time}
    </InAppLink>
  ) : (
    <a href={link} tabIndex={tabIndex} title={title} className={className}>
      {time}
    </a>
  );
}

/**
 * "Delete this message?" under the row. Focus moves to Cancel as it opens
 * — the menu or key that opened it is gone — and Esc cancels, handing focus
 * back to the row.
 */
function ConfirmDelete({
  pending,
  onConfirm,
  onCancel,
}: {
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = messageMessages().confirmDelete;
  const common = chatMessages().common;
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      role="group"
      aria-label={t.group}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
      className="mt-1 flex flex-wrap items-center gap-2 text-sm"
    >
      <span className="text-muted-foreground">{t.question}</span>
      <Button
        size="sm"
        variant="destructive"
        disabled={pending}
        onClick={onConfirm}
      >
        {common.delete}
      </Button>
      <Button ref={cancel} size="sm" variant="ghost" onClick={onCancel}>
        {common.cancel}
      </Button>
    </div>
  );
}

/**
 * The reply count under a thread's root, Slack's way: the count in the
 * action color, when the thread last moved, and on hover a box with "View
 * thread" in place of the time.
 */
function ThreadSummary({
  replyCount,
  lastReplyAt,
  tabIndex,
  onOpen,
}: {
  replyCount: number;
  lastReplyAt: string | null;
  tabIndex?: number;
  onOpen: () => void;
}) {
  const t = messageMessages().thread;
  return (
    <button
      type="button"
      tabIndex={tabIndex}
      // Where closing the thread hands focus back to.
      data-thread-link
      onClick={onOpen}
      className="group/thread -mx-1.5 mt-1 flex h-7 w-full max-w-md items-center gap-2 rounded-md border border-transparent px-1.5 text-xs outline-none hover:border-border hover:bg-background focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
    >
      <span className="font-semibold text-primary">
        {t.replies(replyCount)}
      </span>
      {lastReplyAt && (
        <span className="truncate text-muted-foreground group-hover/thread:hidden">
          {t.lastReply(lastReplyLabel(lastReplyAt))}
        </span>
      )}
      <span
        aria-hidden
        className="hidden text-muted-foreground group-hover/thread:inline"
      >
        {t.view}
      </span>
      <IconChevronRight
        aria-hidden
        className="ml-auto hidden size-3.5 text-muted-foreground group-hover/thread:block"
      />
    </button>
  );
}

function highlighted(host: LineHost, message: ChatLine): boolean {
  return !!host.highlightId && host.highlightId === message.id;
}

interface TouchActionsProps {
  message: ChatMessageDto;
  workspaceId: string;
  /** -1 off the roving tab stop. */
  tabIndex?: number;
  open: boolean;
  /** Opened by a hold, not by the trigger: no item should look selected. */
  byGesture: boolean;
  onOpenChange: (open: boolean) => void;
  onReply?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onMarkUnread?: () => void;
  /** Somebody else's message: report it, and block or unblock its author. */
  onReport?: () => void;
  onBlock?: () => void;
  blockLabel?: string;
  reactions?: LineReactions;
}

const SHEET_ITEM =
  "flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

/**
 * A message's actions on a touch screen: a bottom sheet opened by a
 * press-and-hold, or by a "⋯" trigger that shows while the row holds focus
 * — after a tap on it, or a keyboard landing there. Hidden, it stays in the
 * accessibility tree, so a screen reader reaches it without a gesture.
 */
function TouchActions({
  message,
  workspaceId,
  tabIndex,
  open,
  byGesture,
  onOpenChange,
  onReply,
  onEdit,
  onDelete,
  onMarkUnread,
  onReport,
  onBlock,
  blockLabel,
  reactions,
}: TouchActionsProps) {
  // Edit focuses its textarea and Reply navigates; the sheet must not hand
  // focus back to its trigger over either.
  const t = messageMessages();
  const chose = useRef(false);
  const pick = (action: () => void) => () => {
    chose.current = true;
    onOpenChange(false);
    action();
  };
  const copy = () =>
    copyToClipboard(
      mentionBodyToPlainText(message.body),
      t.toasts.messageCopied,
      t.toasts.messageCopyFailed,
    );
  const copyLink = () =>
    copyToClipboard(
      messageLink(workspaceId, message),
      t.toasts.linkCopied,
      t.toasts.linkCopyFailed,
    );
  const preview = chatPlainText(message.body);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <button
          type="button"
          tabIndex={tabIndex}
          aria-label={t.actions.sheet}
          data-touch-actions-trigger
          className={cn(
            "absolute top-0 right-3 inline-flex size-11 -translate-y-1/4 items-center justify-center",
            "rounded-md border bg-background text-muted-foreground shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            // Shown on the selected row only; invisible, it takes no taps.
            "pointer-events-none opacity-0 group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100 data-[state=open]:opacity-100",
          )}
        >
          <IconDots aria-hidden className="size-5" />
        </button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="gap-0 rounded-t-xl px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] outline-none"
        onOpenAutoFocus={(e) => {
          if (!byGesture) return;
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(e) => {
          if (chose.current) e.preventDefault();
          chose.current = false;
        }}
      >
        <div className="min-h-11 py-3 pr-12 pl-3">
          <SheetTitle className="text-sm">{t.actions.sheet}</SheetTitle>
          <SheetDescription className="line-clamp-2 break-words">
            {preview}
          </SheetDescription>
        </div>
        {reactions && (
          <SheetReactionRow r={reactions} onDone={(then) => pick(then)()} />
        )}
        <div className="flex flex-col">
          {onReply && (
            <button type="button" className={SHEET_ITEM} onClick={pick(onReply)}>
              <IconMessageReply />
              {t.actions.replyInThread}
            </button>
          )}
          <button type="button" className={SHEET_ITEM} onClick={pick(copy)}>
            <IconCopy />
            {t.actions.copyText}
          </button>
          <button type="button" className={SHEET_ITEM} onClick={pick(copyLink)}>
            <IconLink />
            {t.actions.copyLink}
          </button>
          {onMarkUnread && (
            <button
              type="button"
              className={SHEET_ITEM}
              onClick={pick(onMarkUnread)}
            >
              <IconMail />
              {t.actions.markUnread}
            </button>
          )}
          {reactions?.hasReactions && message.reactions && (
            <button
              type="button"
              className={SHEET_ITEM}
              onClick={pick(() =>
                setTimeout(() =>
                  reactions.setReactorsFor(message.reactions![0].emoji),
                ),
              )}
            >
              <IconMoodSmile />
              {t.actions.viewReactions}
            </button>
          )}
          {onEdit && (
            <button type="button" className={SHEET_ITEM} onClick={pick(onEdit)}>
              <IconPencil />
              {t.actions.edit}
            </button>
          )}
          {onReport && (
            <button type="button" className={SHEET_ITEM} onClick={pick(() => setTimeout(onReport))}>
              <IconFlag />
              {t.actions.report}
            </button>
          )}
          {onBlock && (
            <button type="button" className={SHEET_ITEM} onClick={pick(() => setTimeout(onBlock))}>
              <IconBan />
              {blockLabel}
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className={cn(SHEET_ITEM, "text-destructive [&_svg]:text-destructive")}
              onClick={pick(onDelete)}
            >
              <IconTrash />
              {t.actions.delete}
            </button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Seed the mention map from the stored tokens so a save keeps them. */
function mentionsOf(body: string) {
  return parseMentionBody(body).flatMap((s) =>
    s.type === "mention" ? [{ userId: s.userId, username: s.username }] : [],
  );
}

function EditBox({
  message,
  workspaceId,
  members,
  onDone,
}: {
  message: ChatMessageDto;
  workspaceId: string;
  members?: MentionMember[];
  onDone: () => void;
}) {
  const t = messageMessages();
  const common = chatMessages().common;
  const [text, setText] = useState(() => mentionBodyToPlainText(message.body));
  const edit = useEditMessage(workspaceId);
  const ref = useRef<HTMLTextAreaElement>(null);
  const trimmed = text.trim();

  useEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, []);

  const save = () => {
    if (!trimmed || tooLong || edit.isPending) return;
    const body = mention.applyMentions(text).trim();
    if (body === message.body) {
      onDone();
      return;
    }
    edit.mutate(
      { messageId: message.id, body },
      {
        onSuccess: onDone,
        onError: (err) =>
          toast.error(
            userFacingError(err, t.toasts.editFailed),
          ),
      },
    );
  };

  // IME keystrokes and keys the mention list takes never reach this.
  // Enter follows the composer's rule (`enterSends`).
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (applyFormatKey(e, setText)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      if (!enterSends(e)) return;
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onDone();
    }
  };

  const mention = useMentionAutocomplete({
    textareaRef: ref,
    onChange: setText,
    members,
    onKeyDown,
    initialMentions: mentionsOf(message.body),
  });
  const shortcode = useShortcodeAutocomplete({
    textareaRef: ref,
    onChange: setText,
    inner: mention.inputProps,
    workspaceId,
  });
  // Measured as sent: picked mentions expand into their tokens.
  const tooLong = mention.applyMentions(text).trim().length > CHAT_BODY_MAX;

  return (
    <div className="@container/edit mt-1 flex flex-col gap-2">
      <div className="relative">
        <Textarea
          ref={ref}
          value={text}
          aria-label={t.edit.label}
          // The Chat page's channel keys stand down while this is open.
          data-chat-edit=""
          aria-invalid={tooLong || undefined}
          className="min-h-16 resize-none"
          {...shortcode.inputProps}
        />
        {mention.listbox}
        {shortcode.listbox}
      </div>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={save}
          disabled={!trimmed || tooLong || edit.isPending}
        >
          {common.save}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          {common.cancel}
        </Button>
        {/* Beside Save and Cancel or not at all: in a thread's narrow
            column it would wrap under itself. */}
        <span className="whitespace-nowrap text-xs text-muted-foreground @max-xs/edit:hidden pointer-coarse:hidden">
          {t.edit.hint}
        </span>
        <EmojiInsertButton
          textareaRef={ref}
          onChange={setText}
          workspaceId={workspaceId}
          className="ml-auto"
        />
      </div>
    </div>
  );
}
