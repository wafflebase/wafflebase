import {
  IconMessagePlus,
  IconCircleCheck,
} from "@tabler/icons-react";

import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { YorkieBoardStore } from "../yorkie-board-store";
import { useBoardCollab } from "./board-collab-hook";
import { useRitualToolState } from "./use-ritual-tool-state";
import { STAMP_KINDS, stampLabel as stampKindLabel } from "./stamps";
import { StampBadge, StampGlyph } from "./stamp-badge";
import { useBoardVoting } from "./use-board-voting";
import { canVote, votesLeft } from "./voting";
import { boardRitualsMessages } from "./messages";
import { COMMENT_SHORTCUT } from "./ritual-tool";
import { ariaKeyShortcuts, formatCombo } from "@wafflebase/core/keymap";

interface RitualToolProps {
  store: YorkieBoardStore | null;
  disabled?: boolean;
}

/**
 * What the ritual tools share: the collab tool and its state, and whether
 * a vote is open for you. Null without a `BoardCollabProvider` (the
 * share-link route), a signed-in user, or edit rights, where every ritual
 * tool renders nothing.
 */
function useRitualTools() {
  const collab = useBoardCollab();
  const state = useRitualToolState();
  const voting = useBoardVoting();
  if (!collab || !state || !collab.user || collab.readOnly) return null;
  const voteMode = canVote(voting ?? undefined, collab.user.key);
  const left = voteMode ? votesLeft(voting ?? undefined, collab.user.key) : 0;
  return { tool: collab.tool, state, voteMode, left };
}

/**
 * The dock's Stamp tool, a Vote tool while a session is open for you.
 * The stamp kinds are in `BoardStampTray`, shown above the dock while the
 * tool is armed. Starting a vote is a facilitation act, so it lives in
 * the top bar's Facilitate group (`BoardVoteControl`), not here.
 */
export function BoardStampTool({ store, disabled }: RitualToolProps) {
  const r = useRitualTools();
  if (!r) return null;
  const { tool, state, voteMode, left } = r;
  const t = boardRitualsMessages();
  const stampLabel = voteMode
    ? t.voting.voteLeft(left)
    : t.stamps.stampKind(stampKindLabel(state.stampKind));
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={state.mode === "stamp"}
          onPressedChange={(pressed) => tool.setMode(pressed ? "stamp" : "none")}
          aria-label={voteMode ? t.voting.vote : t.stamps.stamp}
          disabled={disabled || !store}
          className={voteMode ? "gap-1 px-2" : undefined}
        >
          {voteMode ? (
            <>
              <IconCircleCheck size={16} />
              <span className="text-xs tabular-nums">{left}</span>
            </>
          ) : state.mode === "stamp" ? (
            // Armed: the coloured sticker a click will place.
            <StampBadge kind={state.stampKind} />
          ) : (
            // Idle: a monochrome glyph, so the dock's one chromatic
            // signal stays syrup (DESIGN.md, The One Accent Rule).
            <StampGlyph kind={state.stampKind} />
          )}
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>
        {voteMode
          ? t.voting.voteTooltip(stampLabel)
          : t.stamps.stampTooltip(stampLabel)}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The Stamp tool's tray: one button per stamp kind; picking one arms the
 * tool with it. Nothing while voting, where a click casts a ballot.
 */
export function BoardStampTray({ store, disabled }: RitualToolProps) {
  const r = useRitualTools();
  if (!r || r.voteMode) return null;
  const { tool, state } = r;
  const t = boardRitualsMessages();
  return (
    <div role="group" aria-label={t.stamps.label} className="flex flex-wrap items-center gap-0.5">
      {STAMP_KINDS.map((s) => (
        <Tooltip key={s.kind}>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              pressed={state.mode === "stamp" && state.stampKind === s.kind}
              onPressedChange={() => {
                tool.setStampKind(s.kind);
                tool.setMode("stamp");
              }}
              aria-label={stampKindLabel(s.kind)}
              disabled={disabled || !store}
            >
              <StampBadge kind={s.kind} size={16} />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>{stampKindLabel(s.kind)}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

/** The Comment tool: a click on the canvas drops a pin. */
export function BoardCommentTool({ disabled }: { disabled?: boolean }) {
  const r = useRitualTools();
  if (!r) return null;
  const t = boardRitualsMessages();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={r.state.mode === "comment"}
          onPressedChange={(pressed) => r.tool.setMode(pressed ? "comment" : "none")}
          aria-label={t.comment}
          aria-keyshortcuts={ariaKeyShortcuts(COMMENT_SHORTCUT)}
          disabled={disabled}
        >
          <IconMessagePlus size={16} />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{t.commentTooltip(formatCombo(COMMENT_SHORTCUT))}</TooltipContent>
    </Tooltip>
  );
}
