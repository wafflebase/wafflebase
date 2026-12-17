import { useEffect, useState } from "react";
import { useBoardTimer, type TimerStore } from "./use-board-timer";
import {
  IconFocus2,
  IconPlayerPause,
  IconPlayerPlay,
  IconRefresh,
  IconStopwatch,
} from "@tabler/icons-react";
import type { BoardTimerState } from "@/types/board-document";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  addMinute,
  formatTimer,
  normalizeTimer,
  pauseTimer,
  resetTimer,
  setTimerDuration,
  startTimer,
} from "./board-timer";
import type { BoardPresenceController } from "./board-presence";
import { useSpotlighting } from "./use-spotlighting";
import { boardToolsMessages } from "./tools.messages";

const PULSE_CSS = `
@keyframes wfb-board-timer-pulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.08); } }
.wfb-board-timer-done { animation: wfb-board-timer-pulse 1.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .wfb-board-timer-done { animation: none; } }
`;

/**
 * The countdown everyone sees — editors and viewers alike — over the
 * canvas's top-left corner: the top-right one holds the Download button
 * and the find box, which the chip used to sit under. Hidden while the timer is idle. At zero it
 * turns to "Time's up" with a gentle pulse (none under reduced motion).
 */
export function BoardTimerChip({ store }: { store: TimerStore | null }) {
  const { phase, remaining } = useBoardTimer(store);
  if (phase === "idle") return null;
  const done = phase === "done";
  const t = boardToolsMessages().timer;
  return (
    <div
      role="timer"
      aria-live={done ? "assertive" : "off"}
      aria-label={done ? t.ariaDone : t.ariaRunning(formatTimer(remaining))}
      className={
        "pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium tabular-nums shadow-sm " +
        (done
          ? "wfb-board-timer-done border-transparent bg-primary text-primary-foreground"
          : "bg-popover text-popover-foreground")
      }
    >
      <style>{PULSE_CSS}</style>
      <IconStopwatch size={14} aria-hidden="true" />
      {done ? t.timesUp : formatTimer(remaining)}
      {phase === "paused" && <span className="text-muted-foreground"> {t.paused}</span>}
    </div>
  );
}

/**
 * The toolbar's timer control (editors only — the toolbar is not mounted
 * for viewers). Non-modal on purpose: a modal Radix layer swallows the
 * first click on the canvas that dismisses it (see the report on issue
 * #882's follow-up in `board-toolbar-dismiss.test.tsx`).
 */
export function BoardTimerControl({
  store,
  disabled,
}: {
  store: TimerStore | null;
  disabled?: boolean;
}) {
  const { timer, phase, remaining } = useBoardTimer(store);
  const [minutes, setMinutes] = useState(String(Math.round(timer.durationMs / 60_000)));
  useEffect(() => {
    if (phase === "idle") setMinutes(String(Math.round(timer.durationMs / 60_000)));
  }, [phase, timer.durationMs]);

  const write = (fn: (t: BoardTimerState, now: number) => BoardTimerState) => {
    if (!store) return;
    store.writeTimer(fn(normalizeTimer(store.readTimer()), Date.now()));
  };
  const start = () =>
    write((t, now) => {
      if (phase === "idle") {
        const m = Number(minutes);
        const sized = Number.isFinite(m) && m > 0 ? setTimerDuration(m * 60_000) : t;
        return startTimer(sized, now);
      }
      return startTimer(t, now);
    });

  const t = boardToolsMessages().timer;
  const label = phase === "idle" ? t.timer : t.running(formatTimer(remaining));
  return (
    <Popover modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              className="h-8 min-w-8 gap-1 px-1.5 tabular-nums has-[>svg]:px-1.5"
              aria-label={label}
              disabled={disabled || !store}
            >
              <IconStopwatch size={16} />
              {phase !== "idle" && (
                <span className="text-xs">
                  {phase === "done" ? "0:00" : formatTimer(remaining)}
                </span>
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t.timer}</TooltipContent>
      </Tooltip>
      <PopoverContent align="start" className="w-60 p-3">
        <div className="flex flex-col gap-3">
          <div className="text-center text-2xl font-semibold tabular-nums">
            {phase === "done" ? t.timesUp : formatTimer(remaining)}
          </div>
          {phase === "idle" && (
            <label className="flex items-center justify-between gap-2 text-sm">
              {t.minutes}
              <input
                type="number"
                min={1}
                max={99}
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") start();
                }}
                className="h-8 w-16 rounded-md border border-input-border bg-background px-2 text-right text-base md:pointer-fine:text-sm"
                aria-label={t.minutesLabel}
              />
            </label>
          )}
          <div className="flex gap-1.5">
            {phase === "running" ? (
              <Button size="sm" className="flex-1" onClick={() => write(pauseTimer)}>
                <IconPlayerPause size={14} /> {t.pause}
              </Button>
            ) : (
              <Button size="sm" className="flex-1" onClick={start}>
                <IconPlayerPlay size={14} /> {phase === "paused" ? t.resume : t.start}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => write(addMinute)}
              aria-label={t.addMinute}
            >
              +1m
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => write((t) => resetTimer(t))}
              disabled={phase === "idle"}
              aria-label={t.reset}
            >
              <IconRefresh size={14} />
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * "Spotlight me": every other client follows this user's view until they
 * stop it or the spotlighter turns it off.
 */
export function BoardSpotlightToggle({
  presence,
}: {
  presence: BoardPresenceController | null;
}) {
  const on = useSpotlighting(presence);
  const t = boardToolsMessages().spotlight;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={on}
          onPressedChange={(pressed) => presence?.setSpotlight(pressed)}
          aria-label={t.label}
          disabled={!presence}
        >
          <IconFocus2 size={16} />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>
        {on ? t.stop : t.tooltip}
      </TooltipContent>
    </Tooltip>
  );
}
