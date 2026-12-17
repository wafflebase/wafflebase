import { useId, type ReactNode, type TouchEvent } from 'react';
import { IconMoodPlus } from '@tabler/icons-react';
import type { ChatReactionDto } from '@/api/chat';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@/components/ui/popover';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { EmojiGlyph } from './emoji-glyph';
import { reactionLabel, reactionTooltip } from './reaction-cache';
import { resolveCustomKey, type CustomEmojiSet } from './use-custom-emoji';
import { useLongPress } from './use-long-press';
import { useReactors } from './use-reactions';
import { messageMessages } from './message.messages';
import { chatMessages } from './messages';

/*
 * A message's reactions under its body (docs/design/chat-reactions.md §
 * Chip row): one toggle chip per emoji, then an add button. Chips are app
 * chips, not brand pills; "yours" wears the selected wash, because a chip is
 * a toggle.
 */

/**
 * The reactions a row can draw: a custom emoji the workspace no longer has
 * (deleted, its reactions going with it) is dropped, never a blank chip.
 */
function shownReactions(
  reactions: ChatReactionDto[],
  custom: CustomEmojiSet,
): ChatReactionDto[] {
  return reactions.filter((r) => resolveCustomKey(custom, r.emoji) !== null);
}

interface ChipRowProps {
  reactions: ChatReactionDto[];
  /** The workspace's custom emoji, to draw and name `custom:<id>` chips. */
  custom: CustomEmojiSet;
  me: number;
  /** Archived: chips stay as read-only text, still naming who. */
  readOnly: boolean;
  coarse: boolean;
  /** -1 off the roving tab stop. */
  tabIndex?: number;
  onToggle: (emoji: string, add: boolean) => void;
  /** Absent when the line cannot take a new reaction. */
  onAdd?: () => void;
  /** Warm the picker on hover or focus of an add control. */
  onWarm?: () => void;
  onShowReactors: (emoji: string) => void;
  /** Whether a chip is new since the line mounted: it animates in. */
  fresh?: (emoji: string) => boolean;
}

export function ReactionChips({
  reactions: all,
  custom,
  me,
  readOnly,
  coarse,
  tabIndex,
  onToggle,
  onAdd,
  onWarm,
  onShowReactors,
  fresh,
}: ChipRowProps) {
  const reactions = shownReactions(all, custom);
  if (reactions.length === 0) return null;
  // Its own provider: the chat panel also renders inside editors and tests
  // that mount no app-level one.
  return (
    <TooltipProvider delayDuration={300}>
      <div
        role="group"
        aria-label={messageMessages().reactions.group}
        className="mt-1 flex flex-wrap items-center gap-1"
      >
        {reactions.map((r) => (
          <ReactionChip
            key={r.emoji}
            reaction={r}
            custom={custom}
            me={me}
            readOnly={readOnly}
            coarse={coarse}
            tabIndex={tabIndex}
            fresh={fresh?.(r.emoji) ?? false}
            onToggle={() => onToggle(r.emoji, !r.me)}
            onShowReactors={() => onShowReactors(r.emoji)}
          />
        ))}
        {onAdd && !readOnly && (
          <button
            type="button"
            tabIndex={tabIndex}
            aria-label={messageMessages().reactions.add}
            title={messageMessages().reactions.add}
            onClick={onAdd}
            onPointerEnter={onWarm}
            onFocus={onWarm}
            className={cn(
              CHIP,
              'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <IconMoodPlus aria-hidden className="size-4" />
          </button>
        )}
      </div>
    </TooltipProvider>
  );
}

const CHIP = cn(
  'relative inline-flex h-6 items-center gap-1 rounded-md border bg-background px-1.5 text-xs outline-none',
  'focus-visible:ring-[3px] focus-visible:ring-ring/50',
  // A finger gets a 44px target without the row doubling in height.
  "pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:-inset-y-2.5 pointer-coarse:before:content-['']",
);

function ReactionChip({
  reaction,
  custom,
  me,
  readOnly,
  coarse,
  tabIndex,
  fresh,
  onToggle,
  onShowReactors,
}: {
  reaction: ChatReactionDto;
  custom: CustomEmojiSet;
  me: number;
  readOnly: boolean;
  coarse: boolean;
  tabIndex?: number;
  fresh: boolean;
  onToggle: () => void;
  onShowReactors: () => void;
}) {
  const describedBy = useId();
  const tooltip = reactionTooltip(reaction, me, custom);
  // A hold on a chip names who reacted, the touch twin of the tooltip. Its
  // touches stop here, so the row's own hold (the action sheet) stays out.
  const hold = useLongPress(onShowReactors, coarse);
  const stop = (fn?: (e: TouchEvent) => void) => (e: TouchEvent) => {
    e.stopPropagation();
    fn?.(e);
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          tabIndex={tabIndex}
          aria-pressed={reaction.me}
          aria-disabled={readOnly || undefined}
          aria-label={reactionLabel(reaction, custom)}
          aria-describedby={describedBy}
          data-reaction={reaction.emoji}
          onClick={readOnly ? undefined : onToggle}
          onContextMenu={(e) => {
            e.preventDefault();
            onShowReactors();
          }}
          {...hold}
          onTouchStart={stop(hold.onTouchStart)}
          onTouchMove={stop(hold.onTouchMove)}
          onTouchEnd={stop(hold.onTouchEnd)}
          className={cn(
            CHIP,
            // A 120 ms scale-in for a new chip; counts change in place.
            fresh &&
              'motion-safe:animate-in motion-safe:zoom-in-90 motion-safe:duration-[120ms]',
            reaction.me &&
              'border-selected-foreground/40 bg-selected text-selected-foreground',
            !readOnly && !reaction.me && 'hover:bg-muted',
            readOnly && 'cursor-default',
          )}
        >
          <span aria-hidden className="text-base leading-none">
            <EmojiGlyph emoji={reaction.emoji} set={custom} />
          </span>
          <span aria-hidden className="tabular-nums">
            {reaction.count}
          </span>
          <span id={describedBy} className="sr-only">
            {tooltip}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Who reacted, in full: a tab per emoji and its whole list, fetched on
 * open. A popover beside the chips on a fine pointer, a bottom sheet on a
 * coarse one.
 */
export function ReactorsPanel({
  workspaceId,
  messageId,
  reactions,
  custom,
  emoji,
  coarse,
  onEmojiChange,
  onClose,
  children,
}: {
  workspaceId: string;
  messageId: string;
  reactions: ChatReactionDto[];
  custom: CustomEmojiSet;
  /** The tab shown; null when closed. */
  emoji: string | null;
  coarse: boolean;
  onEmojiChange: (emoji: string) => void;
  onClose: () => void;
  /** The anchor a popover hangs from. */
  children: ReactNode;
}) {
  const open = emoji !== null;
  const body = (
    <ReactorsBody
      workspaceId={workspaceId}
      messageId={messageId}
      reactions={shownReactions(reactions, custom)}
      custom={custom}
      emoji={emoji}
      onEmojiChange={onEmojiChange}
    />
  );
  if (coarse) {
    return (
      <>
        {children}
        <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
          <SheetContent
            side="bottom"
            className="gap-0 rounded-t-xl px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          >
            <div className="min-h-11 py-3 pr-12 pl-3">
              <SheetTitle className="text-sm">
                {messageMessages().reactions.group}
              </SheetTitle>
              <SheetDescription className="sr-only">
                {messageMessages().reactions.whoReacted}
              </SheetDescription>
            </div>
            {body}
          </SheetContent>
        </Sheet>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={(o) => !o && onClose()}>
      <PopoverAnchor asChild>{children}</PopoverAnchor>
      <PopoverContent
        align="start"
        className="w-64 p-0"
        aria-label={messageMessages().reactions.group}
      >
        {body}
      </PopoverContent>
    </Popover>
  );
}

function ReactorsBody({
  workspaceId,
  messageId,
  reactions,
  custom,
  emoji,
  onEmojiChange,
}: {
  workspaceId: string;
  messageId: string;
  reactions: ChatReactionDto[];
  custom: CustomEmojiSet;
  emoji: string | null;
  onEmojiChange: (emoji: string) => void;
}) {
  const reactors = useReactors(workspaceId, messageId, emoji);
  const listId = useId();
  return (
    <div className="flex flex-col">
      <div
        role="tablist"
        aria-label={messageMessages().reactions.byEmoji}
        className="flex flex-wrap gap-1 border-b p-2"
      >
        {reactions.map((r) => (
          <button
            key={r.emoji}
            type="button"
            role="tab"
            aria-selected={r.emoji === emoji}
            aria-controls={listId}
            onClick={() => onEmojiChange(r.emoji)}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:h-11',
              r.emoji === emoji &&
                'bg-selected text-selected-foreground hover:bg-selected',
            )}
          >
            <span aria-hidden className="text-base leading-none">
              <EmojiGlyph emoji={r.emoji} set={custom} />
            </span>
            <span className="tabular-nums">{r.count}</span>
            <span className="sr-only">{reactionLabel(r, custom)}</span>
          </button>
        ))}
      </div>
      <ul
        id={listId}
        role="tabpanel"
        aria-busy={reactors.isLoading || undefined}
        className="max-h-64 overflow-y-auto p-1 text-sm"
      >
        {reactors.isLoading && (
          <li className="px-2 py-1.5 text-muted-foreground">
            {chatMessages().common.loading}
          </li>
        )}
        {reactors.error && (
          <li className="px-2 py-1.5 text-muted-foreground">
            {messageMessages().reactions.loadFailed}
          </li>
        )}
        {reactors.data?.map((u) => (
          <li
            key={u.id}
            className="truncate rounded-sm px-2 py-1.5 pointer-coarse:py-3"
          >
            {u.username}
          </li>
        ))}
      </ul>
    </div>
  );
}
