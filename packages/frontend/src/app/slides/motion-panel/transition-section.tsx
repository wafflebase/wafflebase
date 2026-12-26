import type { SlidesStore, SlideTransition } from '@wafflebase/slides';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { motionPanelMessages } from './messages';

const TRIGGER_CLASS = 'h-7 flex-1 px-2 text-xs';

const TYPES: Array<SlideTransition['type'] | 'none'> = [
  'none',
  'fade',
  'dissolve',
  'slide',
  'flip',
  'cube',
  'wipe',
  'push',
];

const SPEED_MS = { slow: 1000, med: 500, fast: 250 } as const;


export function TransitionSection(props: {
  store: SlidesStore;
  slideId: string;
}) {
  const m = motionPanelMessages().transition;
  const typeLabels: Record<SlideTransition['type'] | 'none', string> = m.types;
  const slide = props.store.read().slides.find((s) => s.id === props.slideId);
  const t = slide?.transition;

  // Auto-advance stands on its own: a slide may have it without a transition.
  const change = (patch: Partial<SlideTransition>) => {
    const { advanceAfterMs, advanceOnClick, ...look }: SlideTransition = {
      type: 'none',
      durationMs: SPEED_MS.med,
      ...t,
      ...patch,
    };
    // An imported transition is one of PowerPoint's until its type is picked here.
    if (patch.type !== undefined || patch.direction !== undefined) delete look.effect;
    // And so is its sound, which there is no other way to take away here.
    if (patch.type === 'none') {
      delete look.sound;
      delete look.soundLoop;
    }
    const advance = {
      ...(advanceAfterMs !== undefined && { advanceAfterMs }),
      ...(advanceOnClick === false && { advanceOnClick }),
    };
    const isEmpty = look.type === 'none' && !look.sound && Object.keys(advance).length === 0;
    set(isEmpty ? undefined : { ...look, ...advance });
  };

  const durationMs = t?.durationMs ?? SPEED_MS.med;
  const isPreset = Object.values<number>(SPEED_MS).includes(durationMs);

  const set = (next: SlideTransition | undefined) =>
    props.store.batch(() =>
      props.store.setSlideTransition(props.slideId, next),
    );

  return (
    <section aria-labelledby="motion-transition-label" className="p-3">
      <h3
        id="motion-transition-label"
        className="mb-3 text-xs font-semibold"
      >
        {m.title}
      </h3>
      <div className="space-y-2">
        <label className="flex items-center gap-2 text-xs">
          <span className="w-20 shrink-0">{m.type}</span>
          <Select
            value={t?.type ?? 'none'}
            onValueChange={(value) =>
              // A direction belongs to the type it came with.
              change({ type: value as SlideTransition['type'], direction: undefined })
            }
          >
            <SelectTrigger
              size="sm"
              aria-label={m.typeLabel}
              className={TRIGGER_CLASS}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TYPES.map((ty) => (
                <SelectItem key={ty} value={ty}>
                  {typeLabels[ty]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <label className="flex items-center gap-2 text-xs">
          <span className="w-20 shrink-0">{m.speed}</span>
          <Select
            value={String(durationMs)}
            disabled={!t || t.type === 'none'}
            onValueChange={(value) =>
              t && change({ durationMs: Number(value) })
            }
          >
            <SelectTrigger
              size="sm"
              aria-label={m.speedLabel}
              className={TRIGGER_CLASS}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={String(SPEED_MS.slow)}>{m.slow}</SelectItem>
              <SelectItem value={String(SPEED_MS.med)}>{m.medium}</SelectItem>
              <SelectItem value={String(SPEED_MS.fast)}>{m.fast}</SelectItem>
              {!isPreset && (
                <SelectItem value={String(durationMs)}>
                  {m.seconds(String(durationMs / 1000))}
                </SelectItem>
              )}
            </SelectContent>
          </Select>
        </label>
        <label className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={t?.advanceOnClick !== false}
            onCheckedChange={(checked) =>
              change({ advanceOnClick: checked === true ? undefined : false })
            }
            className="size-3.5"
          />
          <span>{m.advanceOnClick}</span>
        </label>
        <label className="flex items-center gap-2 text-xs">
          <span className="w-20 shrink-0">{m.advanceAfter}</span>
          <Input
            type="number"
            aria-label={m.advanceAfterLabel}
            placeholder={m.off}
            min={0}
            step={0.5}
            value={t?.advanceAfterMs === undefined ? '' : t.advanceAfterMs / 1000}
            onChange={(e) => {
              const seconds = Number(e.target.value);
              const valid = e.target.value !== '' && seconds >= 0;
              change({
                advanceAfterMs: valid ? Math.round(seconds * 1000) : undefined,
              });
            }}
            className="h-7 flex-1 px-2 md:pointer-fine:text-xs"
          />
        </label>
        <div className="pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 w-full px-2 text-xs"
            onClick={() =>
              props.store.batch(() => {
                for (const s of props.store.read().slides) {
                  props.store.setSlideTransition(
                    s.id,
                    t ? { ...t } : undefined,
                  );
                }
              })
            }
          >
            {m.applyToAll}
          </Button>
        </div>
      </div>
    </section>
  );
}
