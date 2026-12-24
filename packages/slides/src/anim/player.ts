import type { Step } from './timeline';
import { timingRate } from './timeline';
import { animationTiming, isEndless, runStarts, spanMs, type MediaCommand } from './behaviors';
import { sampleSteps, stepDurationMs, type SampledStep } from './sample';
import type { AnimState } from './state';

export interface AnimationPlayerOptions {
  /**
   * Asked on every step start. When it answers true the step lands on its
   * final state in the same call instead of playing over time: an entrance
   * still appears on the click that triggers it and an exit still removes
   * its element, but nothing moves, scales or fades on the way. Read per
   * step rather than once so a viewer who turns on the OS setting mid-show
   * gets it on the very next click.
   */
  reducedMotion?: () => boolean;
  /** Sequences that play when an element is clicked (`compileTriggers`). */
  triggers?: ReadonlyMap<string, Step[][]>;
  /** An effect tells the video or sound of an element what to do. */
  onMedia?: (elementId: string, command: MediaCommand, at?: number) => void;
  /** The sound of an effect, as stored, that starts now. */
  onSound?: (sound: string, volume: number | undefined) => void;
}

const isEndlessStep = (step: Step): boolean =>
  step.items.some(({ anim }) => {
    const timing = animationTiming(anim);
    return !!timing && isEndless(timing);
  });

/** When the last effect that is not just a video or sound playing ends. */
function motionMs(step: Step): number {
  return step.items.reduce((end, it) => {
    const behaviors = animationTiming(it.anim)?.behaviors;
    const media = !!behaviors?.length && behaviors.every((b) => b.kind === 'media');
    return Math.max(end, media ? it.startAtMs : it.endAtMs);
  }, 0);
}

interface Run {
  /** `null` until the first frame after it began. */
  start: number | null;
  order: number;
  /** Shown at its end, whatever the time. */
  settled: boolean;
  /** Media commands of it that have been given. */
  told: number;
}

/** One sequence of steps, each of which waits for a click. */
class Sequence {
  index = -1;
  readonly runs = new Map<number, Run>();
  private readonly durations: number[];
  private readonly endless: boolean[];
  private readonly cues = new Map<number, Cue[]>();

  constructor(readonly steps: readonly Step[]) {
    this.durations = steps.map(stepDurationMs);
    this.endless = steps.map(isEndlessStep);
  }

  get current(): Run | undefined {
    return this.runs.get(this.index);
  }

  begin(order: number): void {
    this.index += 1;
    this.runs.set(this.index, { start: null, order, settled: false, told: 0 });
  }

  restart(): void {
    this.index = -1;
    this.runs.clear();
  }

  private elapsed(i: number, now: number): number {
    const run = this.runs.get(i);
    if (!run) return -1;
    const at = now - (run.start ?? now);
    if (run.settled) return this.durations[i];
    // One that has ended stays there; an endless one goes on.
    return this.endless[i] ? at : Math.min(at, this.durations[i]);
  }

  /** Whether step `i` still changes with time. */
  private moves(i: number, now: number): boolean {
    const run = this.runs.get(i);
    if (!run || run.settled) return false;
    if (this.endless[i]) return true;
    return run.start === null || now - run.start < this.durations[i];
  }

  /** Whether any step begun so far still changes with time. */
  isMoving(now: number): boolean {
    for (const i of this.runs.keys()) if (this.moves(i, now)) return true;
    return false;
  }

  /** Whether the current step has more to play than a video or a sound. */
  isMidStep(now: number): boolean {
    const run = this.current;
    return !!run && !run.settled && !this.endless[this.index] && (run.start === null || now - run.start < motionMs(this.steps[this.index]));
  }

  sample(now: number): SampledStep[] {
    return this.steps.map((step, i) => {
      const run = this.runs.get(i);
      const next = this.runs.has(i + 1) ? this.elapsed(i + 1, now) : undefined;
      return {
        step,
        elapsedMs: this.elapsed(i, now),
        ...(next !== undefined && { sinceNextMs: next }),
        ...(run && { order: run.order }),
      };
    });
  }

  /** The media commands and sounds that are due by now. */
  dueMedia(now: number): Cue[] {
    const run = this.current;
    if (!run) return [];
    const elapsed = run.settled ? Infinity : this.elapsed(this.index, now);
    let cues = this.cues.get(this.index);
    if (!cues) this.cues.set(this.index, (cues = mediaCues(this.steps[this.index])));
    const due = cues.slice(run.told).filter((cue) => cue.ms <= elapsed);
    run.told += due.length;
    return due;
  }
}

type Cue = { ms: number } & (
  | { elementId: string; command: MediaCommand; at?: number }
  | { sound: string; volume?: number }
);

/** Most cues of one step: its repeats multiply, and a peer may have written them. */
const MAX_CUES = 1024;

function mediaCues(step: Step): Cue[] {
  const cues: Cue[] = [];
  for (const { anim, startAtMs } of step.items) {
    if (typeof anim.sound === 'string') cues.push({ ms: startAtMs, sound: anim.sound, volume: anim.soundVolume });
    const timing = animationTiming(anim);
    if (!timing?.behaviors.some((b) => b.kind === 'media')) continue;
    const rate = timingRate(anim, timing.of.durationMs);
    const runs = runStarts(timing, spanMs(timing));
    for (const b of timing.behaviors) {
      if (b.kind !== 'media') continue;
      const again = runStarts(b, b.dur ?? 0);
      for (let i = 0; i < runs.length * again.length && cues.length < MAX_CUES; i++) {
        const at = runs[Math.floor(i / again.length)] + again[i % again.length];
        cues.push({ ms: startAtMs + (at + (b.delay ?? 0)) * rate, elementId: anim.elementId, command: b.command, at: b.at });
      }
    }
  }
  return cues.sort((a, b) => a.ms - b.ms);
}

export class AnimationPlayer {
  private readonly main: Sequence;
  private readonly triggers = new Map<string, Sequence[]>();
  private now = 0;
  private playing = false;
  private order = 0;
  /** Counts the changes to what is shown. */
  private changes = 0;

  constructor(
    private readonly steps: Step[],
    private readonly size: { w: number; h: number },
    private readonly onFrame: (s: Map<string, AnimState>) => void,
    private readonly options: AnimationPlayerOptions = {},
  ) {
    this.main = new Sequence(steps);
    for (const [id, sequences] of options.triggers ?? []) {
      this.triggers.set(id, sequences.map((s) => new Sequence(s)));
    }
  }

  /** Whether the current step of the main sequence is still playing. */
  get isAnimating(): boolean { return this.playing; }
  /** Whether anything moves: the current step, a trigger or an endless effect. */
  get isMoving(): boolean {
    return this.sequences().some((s) => s.isMoving(this.now));
  }
  get isLastStep(): boolean { return this.main.index >= this.steps.length - 1; }
  get done(): boolean { return this.isLastStep && !this.playing; }
  /** True when the slide has at least one animation step, triggered ones included. */
  get hasSteps(): boolean { return this.steps.length > 0 || this.triggers.size > 0; }
  /** Changes whenever what is shown does. */
  get revision(): number { return this.changes; }

  /** The elements that play something when they are clicked. */
  get triggerIds(): ReadonlySet<string> { return new Set(this.triggers.keys()); }

  /**
   * True when the first step waits for no click ("with" or "after previous"),
   * so that entering the slide plays it.
   */
  get startsOnEntry(): boolean {
    const first = this.steps[0]?.items[0]?.anim.start;
    return this.main.index === -1 && first !== undefined && first !== 'onClick';
  }

  private sequences(): Sequence[] {
    return [this.main, ...[...this.triggers.values()].flat()];
  }

  private emit(): void {
    this.changes += 1;
    for (const s of this.sequences()) {
      const due = s.dueMedia(this.now);
      // Of several at once, as when a step is cut short, the last is heard.
      const heard = due.filter((cue) => 'sound' in cue).at(-1);
      for (const cue of due) {
        if (!('sound' in cue)) this.options.onMedia?.(cue.elementId, cue.command, cue.at);
        else if (cue === heard) this.options.onSound?.(cue.sound, cue.volume);
      }
    }
    this.onFrame(this.sample());
  }

  private sample(): Map<string, AnimState> {
    return sampleSteps(this.sequences().flatMap((s) => s.sample(this.now)), this.size);
  }

  private settle(sequence: Sequence): void {
    const run = sequence.current;
    if (run) run.settled = true;
    if (sequence === this.main) this.playing = false;
  }

  private begin(sequence: Sequence): void {
    this.order += 1;
    this.changes += 1;
    sequence.begin(this.order);
    if (sequence === this.main) this.playing = true;
    if (!this.options.reducedMotion?.()) return;
    this.settle(sequence);
    this.emit();
  }

  /** Next user input. Returns true if it consumed an animation step
   *  (so the caller should NOT also advance the slide). */
  advance(): boolean {
    // Skip to the end, unless there is none or only a video or a sound is left.
    if (this.playing && this.main.isMidStep(this.now)) {
      this.settle(this.main);
      this.emit();
      return true;
    }
    if (this.main.index >= this.steps.length - 1) return false; // nothing left
    this.begin(this.main);
    return true;
  }

  /** `elementId` was clicked. Returns true when that plays something. */
  trigger(elementId: string): boolean {
    const sequences = this.triggers.get(elementId);
    if (!sequences) return false;
    for (const s of sequences) {
      // A click during a step goes on to the next; after the last it starts over.
      if (s.current) this.settle(s);
      if (s.index >= s.steps.length - 1) s.restart();
      this.begin(s);
    }
    return true;
  }

  tick(nowMs: number): void {
    if (!this.playing && !this.isMoving) return;
    this.now = nowMs;
    for (const s of this.sequences()) {
      for (const run of s.runs.values()) run.start ??= nowMs;
    }
    // The full state, so that past steps stay settled and later entrances
    // stay hidden while the current step plays.
    this.emit();
    const run = this.main.current;
    if (this.playing && run?.start != null && nowMs - run.start >= stepDurationMs(this.steps[this.main.index])) {
      this.playing = false;
    }
  }

  /**
   * What to paint when nothing ticks (slide entry, between steps, resize):
   * the steps played so far at their end, the entrances of the others hidden,
   * and anything endless where it is.
   */
  restingState(): Map<string, AnimState> {
    return this.sample();
  }

  reset(): void {
    for (const s of this.sequences()) s.restart();
    this.changes += 1;
    this.playing = false;
  }
}
