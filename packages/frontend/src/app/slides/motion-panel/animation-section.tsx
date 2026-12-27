import type {
  AnimCategory,
  AnimDirection,
  AnimEasing,
  AnimEffect,
  AnimStart,
  SlideAnimation,
  SlidesEditor,
  SlidesStore,
} from '@wafflebase/slides';
import { findElementPath } from '@wafflebase/slides';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  IconArrowDown,
  IconArrowUp,
  IconPlayerPlay,
  IconX,
} from '@tabler/icons-react';
import { randomUuid } from '@wafflebase/core/uuid';
import { motionPanelMessages } from './messages';

const EFFECTS_BY_CATEGORY: Record<AnimCategory, AnimEffect[]> = {
  entrance: ['appear', 'fadeIn', 'flyIn', 'zoomIn', 'spin'],
  exit: ['disappear', 'fadeOut', 'flyOut', 'zoomOut'],
  emphasis: ['pulse', 'grow'],
};

const DEFAULT_EFFECT_BY_CATEGORY: Record<AnimCategory, AnimEffect> = {
  entrance: 'fadeIn',
  exit: 'fadeOut',
  emphasis: 'pulse',
};

const STARTS: AnimStart[] = ['onClick', 'withPrev', 'afterPrev'];

const CATEGORIES: AnimCategory[] = ['entrance', 'exit', 'emphasis'];
const DIRECTIONS: AnimDirection[] = ['up', 'down', 'left', 'right'];
const EASINGS: AnimEasing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut'];

// Static option lists are hoisted so they aren't rebuilt per render/animation.
// (Effect options stay inline since they depend on the row's category.)
/** An imported animation is a PowerPoint preset until its effect is picked here. */
const OWN_EFFECT = { pptxPreset: undefined, motionPath: undefined, timing: undefined } as const;

/** Select options for `values`, labelled from `labels` at render time. */
function options<T extends string>(
  values: readonly T[],
  labels: Record<T, string>,
): { value: T; label: string }[] {
  return values.map((value) => ({ value, label: labels[value] }));
}

const FLY_EFFECTS: AnimEffect[] = ['flyIn', 'flyOut'];

/** Compact labelled Select row used for each animation field. */
function MotionSelect<T extends string>({
  label,
  ariaLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  ariaLabel: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="flex items-center gap-2">
      <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger
          size="sm"
          aria-label={ariaLabel}
          className="h-7 flex-1 px-2 md:pointer-fine:text-xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

export function AnimationSection(props: {
  store: SlidesStore;
  slideId: string;
  selectedElementIds: string[];
  editor: SlidesEditor;
}) {
  const t = motionPanelMessages().animation;
  const effectLabels: Record<AnimEffect, string> = t.effects;
  const categoryOptions = options<AnimCategory>(CATEGORIES, t.categories);
  const startOptions = options<AnimStart>(STARTS, t.starts);
  const easingOptions = options<AnimEasing>(EASINGS, t.easings);
  const directionOptions = options<AnimDirection>(DIRECTIONS, t.directions);
  const slide = props.store.read().slides.find((s) => s.id === props.slideId);
  const list: SlideAnimation[] = slide?.animations ?? [];
  const target = props.selectedElementIds[0];
  const hasAnimations = list.length > 0;

  const add = () => {
    if (!target) return;
    const a: SlideAnimation = {
      id: randomUuid(),
      elementId: target,
      category: 'entrance',
      effect: 'fadeIn',
      start: 'onClick',
      durationMs: 500,
    };
    props.store.batch(() => props.store.addAnimation(props.slideId, a));
  };

  const isTextElement = (elementId: string): boolean => {
    if (!slide) return false;
    const path = findElementPath(slide.elements, elementId);
    if (!path || path.length === 0) return false;
    return path[path.length - 1].type === 'text';
  };

  return (
    <section aria-labelledby="motion-animation-label" className="p-3">
      <h3 id="motion-animation-label" className="mb-3 text-xs font-semibold">
        {t.title}
      </h3>
      <div className="space-y-2">
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 flex-1 px-2 md:pointer-fine:text-xs"
            disabled={!target}
            onClick={add}
          >
            {t.add}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t.preview}
            className="h-7 px-2"
            disabled={!hasAnimations}
            onClick={() => props.editor.previewAnimations()}
          >
            <IconPlayerPlay size={14} />
          </Button>
        </div>
        {list.length > 0 && (
          <ol data-testid="anim-list" className="space-y-2 pt-1">
            {list.map((a, i) => {
              const effects = EFFECTS_BY_CATEGORY[a.category];
              const showDirection = FLY_EFFECTS.includes(a.effect);
              const showByParagraph = isTextElement(a.elementId);

              return (
                <li key={a.id} className="rounded-md border bg-muted/30 p-2 text-xs">
                  <div className="mb-2 flex items-center gap-1">
                    <span className="flex-1 truncate font-medium">
                      {t.item(i + 1, effectLabels[a.effect], a.elementId)}
                    </span>
                    <button
                      type="button"
                      aria-label={t.moveUp}
                      disabled={i === 0}
                      onClick={() =>
                        props.store.batch(() =>
                          props.store.reorderAnimation(props.slideId, a.id, i - 1),
                        )
                      }
                      className="focus-ring rounded p-0.5 hover:bg-muted disabled:opacity-30"
                    >
                      <IconArrowUp size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={t.moveDown}
                      disabled={i === list.length - 1}
                      onClick={() =>
                        props.store.batch(() =>
                          props.store.reorderAnimation(props.slideId, a.id, i + 1),
                        )
                      }
                      className="focus-ring rounded p-0.5 hover:bg-muted disabled:opacity-30"
                    >
                      <IconArrowDown size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={t.remove}
                      onClick={() =>
                        props.store.batch(() =>
                          props.store.removeAnimation(props.slideId, a.id),
                        )
                      }
                      className="focus-ring rounded p-0.5 text-destructive hover:bg-muted"
                    >
                      <IconX size={14} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    <MotionSelect
                      label={t.fields.category.label}
                      ariaLabel={t.fields.category.aria}
                      value={a.category}
                      options={categoryOptions}
                      onChange={(category) => {
                        const effect = DEFAULT_EFFECT_BY_CATEGORY[category];
                        props.store.batch(() =>
                          props.store.updateAnimation(props.slideId, a.id, {
                            category,
                            effect,
                            ...OWN_EFFECT,
                          }),
                        );
                      }}
                    />
                    <MotionSelect
                      label={t.fields.effect.label}
                      ariaLabel={t.fields.effect.aria}
                      value={a.effect}
                      options={effects.map((ef) => ({
                        value: ef,
                        label: effectLabels[ef],
                      }))}
                      onChange={(effect) =>
                        props.store.batch(() =>
                          props.store.updateAnimation(props.slideId, a.id, {
                            effect,
                            ...OWN_EFFECT,
                          }),
                        )
                      }
                    />
                    {showDirection && (
                      <MotionSelect
                        label={t.fields.direction.label}
                        ariaLabel={t.fields.direction.aria}
                        value={a.direction ?? 'right'}
                        options={directionOptions}
                        onChange={(direction) =>
                          props.store.batch(() =>
                            props.store.updateAnimation(props.slideId, a.id, {
                              direction,
                              ...OWN_EFFECT,
                            }),
                          )
                        }
                      />
                    )}
                    <MotionSelect
                      label={t.fields.start.label}
                      ariaLabel={t.fields.start.aria}
                      value={a.start}
                      options={startOptions}
                      onChange={(start) =>
                        props.store.batch(() =>
                          props.store.updateAnimation(props.slideId, a.id, {
                            start,
                          }),
                        )
                      }
                    />
                    <label className="flex items-center gap-2">
                      <span className="w-16 shrink-0 text-muted-foreground">{t.duration}</span>
                      <Slider
                        aria-label={t.durationLabel}
                        min={100}
                        max={3000}
                        step={100}
                        value={[a.durationMs]}
                        onValueChange={([v]) =>
                          props.store.batch(() =>
                            props.store.updateAnimation(props.slideId, a.id, {
                              durationMs: v,
                            }),
                          )
                        }
                        className="flex-1"
                      />
                      <span className="w-10 text-right text-muted-foreground">
                        {t.seconds((a.durationMs / 1000).toFixed(1))}
                      </span>
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="w-16 shrink-0 text-muted-foreground">{t.delay}</span>
                      <Input
                        type="number"
                        aria-label={t.delayLabel}
                        min={0}
                        step={100}
                        value={a.delayMs ?? 0}
                        onChange={(e) =>
                          props.store.batch(() =>
                            props.store.updateAnimation(props.slideId, a.id, {
                              delayMs: Math.max(0, Number(e.target.value)),
                            }),
                          )
                        }
                        className="h-7 flex-1 px-2 md:pointer-fine:text-xs"
                      />
                      <span className="shrink-0 text-muted-foreground">{t.ms}</span>
                    </label>
                    <MotionSelect
                      label={t.fields.easing.label}
                      ariaLabel={t.fields.easing.aria}
                      value={a.easing ?? 'easeInOut'}
                      options={easingOptions}
                      onChange={(easing) =>
                        props.store.batch(() =>
                          props.store.updateAnimation(props.slideId, a.id, {
                            easing,
                          }),
                        )
                      }
                    />
                    {showByParagraph && (
                      <label className="flex items-center gap-2">
                        <Checkbox
                          aria-label={t.byParagraph}
                          checked={a.byParagraph ?? false}
                          onCheckedChange={(checked) =>
                            props.store.batch(() =>
                              props.store.updateAnimation(props.slideId, a.id, {
                                byParagraph: checked === true,
                                paragraphs: undefined,
                              }),
                            )
                          }
                          className="size-3.5"
                        />
                        <span className="text-muted-foreground">{t.byParagraph}</span>
                      </label>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
