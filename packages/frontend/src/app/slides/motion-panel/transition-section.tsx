import type { SlidesStore, SlideTransition } from '@wafflebase/slides';
import { Button } from '@/components/ui/button';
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
            onValueChange={(value) => {
              const type = value as SlideTransition['type'] | 'none';
              set(
                type === 'none'
                  ? undefined
                  : { type, durationMs: t?.durationMs ?? SPEED_MS.med },
              );
            }}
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
            value={String(t?.durationMs ?? SPEED_MS.med)}
            disabled={!t}
            onValueChange={(value) =>
              t && set({ ...t, durationMs: Number(value) })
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
            </SelectContent>
          </Select>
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
