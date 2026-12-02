import { IconMoodPlus } from '@tabler/icons-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ChatLine } from './chat-cache';
import { warmEmojiPicker } from './emoji-picker-loader';
import { quickReactions } from './reaction-cache';
import { ReactionPicker } from './reaction-picker';
import { ReactionChips, ReactorsPanel } from './reaction-row';
import type { LineReactions } from './use-line-reactions';

/*
 * Everything a message line needs for reactions (docs/design/
 * chat-reactions.md § UI), gathered here so `message-item.tsx` only wires
 * it in (the state is `use-line-reactions.ts`): the hover bar's quick
 * reactions and Add reaction, the chip row and its "who reacted", the
 * picker, and the touch sheet's quick row.
 */

/** The hover bar's reaction half: three quick reactions, then Add. */
export function HoverReactionButtons({
  r,
  tabIndex,
}: {
  r: LineReactions;
  tabIndex?: number;
}) {
  if (!r.canReact) return null;
  return (
    <>
      {quickReactions(r.recents, 3).map((emoji) => {
        const on = r.mine(emoji);
        return (
          <Button
            key={emoji}
            variant="ghost"
            size="icon"
            className={cn(
              'size-7 text-base',
              on && 'bg-selected text-selected-foreground hover:bg-selected',
            )}
            tabIndex={tabIndex}
            aria-pressed={on}
            aria-label={on ? `Remove ${emoji} reaction` : `React with ${emoji}`}
            title={on ? `Remove ${emoji}` : `React with ${emoji}`}
            onClick={() => r.react(emoji, !on)}
          >
            {emoji}
          </Button>
        );
      })}
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        tabIndex={tabIndex}
        aria-label="Add reaction"
        title="Add reaction"
        onPointerEnter={warmEmojiPicker}
        onFocus={warmEmojiPicker}
        onClick={() => r.setPickerOpen(true)}
      >
        <IconMoodPlus />
      </Button>
      <span aria-hidden className="mx-0.5 h-5 w-px bg-muted-foreground/40" />
    </>
  );
}

/** The chip row under a message, with its "who reacted" panel. */
export function LineReactionChips({
  r,
  message,
  workspaceId,
  me,
  readOnly,
  coarse,
  tabIndex,
}: {
  r: LineReactions;
  message: ChatLine;
  workspaceId: string;
  me: number;
  readOnly: boolean;
  coarse: boolean;
  tabIndex?: number;
}) {
  if (!r.hasReactions || !message.reactions) return null;
  return (
    <ReactorsPanel
      workspaceId={workspaceId}
      messageId={message.id}
      reactions={message.reactions}
      emoji={r.reactorsFor}
      coarse={coarse}
      onEmojiChange={r.setReactorsFor}
      onClose={() => r.setReactorsFor(null)}
    >
      <div>
        <ReactionChips
          reactions={message.reactions}
          me={me}
          readOnly={readOnly}
          coarse={coarse}
          tabIndex={tabIndex}
          onToggle={r.canReact ? r.react : () => {}}
          onAdd={r.canReact ? () => r.setPickerOpen(true) : undefined}
          onWarm={warmEmojiPicker}
          onShowReactors={r.setReactorsFor}
          fresh={r.fresh}
        />
      </div>
    </ReactorsPanel>
  );
}

/**
 * The line's picker, hung from the hover bar's corner of the row so every
 * way of opening it (bar, chip row, R, Mod+Shift+\) lands in one place.
 */
export function LineReactionPicker({
  r,
  coarse,
}: {
  r: LineReactions;
  coarse: boolean;
}) {
  if (!r.canReact && !r.pickerOpen) return null;
  return (
    <ReactionPicker
      open={r.pickerOpen && r.canReact}
      onOpenChange={r.setPickerOpen}
      recents={r.recents}
      coarse={coarse}
      // Picking adds; the routes are idempotent, so one already there stays.
      onPick={(emoji) => r.react(emoji, true)}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute top-0 right-3 size-0"
      />
    </ReactionPicker>
  );
}

/**
 * The touch action sheet's reaction row: six quick reactions (the phone has
 * the width and no hover bar), then Add. A tap toggles and closes the sheet.
 */
export function SheetReactionRow({
  r,
  onDone,
}: {
  r: LineReactions;
  /** Close the action sheet, without handing focus back to its trigger. */
  onDone: (then: () => void) => void;
}) {
  if (!r.canReact) return null;
  return (
    <div
      role="group"
      aria-label="React"
      className="flex items-center justify-between px-1 pb-1"
    >
      {quickReactions(r.recents, 6).map((emoji) => {
        const on = r.mine(emoji);
        return (
          <button
            key={emoji}
            type="button"
            aria-pressed={on}
            aria-label={on ? `Remove ${emoji} reaction` : `React with ${emoji}`}
            onClick={() => onDone(() => r.react(emoji, !on))}
            className={cn(
              'inline-flex size-11 items-center justify-center rounded-md text-2xl outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50',
              on && 'bg-selected hover:bg-selected',
            )}
          >
            {emoji}
          </button>
        );
      })}
      <button
        type="button"
        aria-label="Add reaction"
        onClick={() => {
          warmEmojiPicker();
          onDone(() => r.setPickerOpen(true));
        }}
        className="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <IconMoodPlus aria-hidden className="size-6" />
      </button>
    </div>
  );
}
