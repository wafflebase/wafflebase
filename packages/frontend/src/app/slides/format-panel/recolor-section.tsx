import type { ImageElement, ImageRecolor } from '@wafflebase/slides';
import { Button } from '@/components/ui/button';
import { getCommonValue } from './units';
import { formatPanelMessages } from './messages';

export interface RecolorSectionProps {
  elements: readonly ImageElement[];
  onCommit: (ids: readonly string[], recolor: ImageRecolor) => void;
}

const PRESETS: ReadonlyArray<ImageRecolor> = ['none', 'grayscale', 'sepia'];

export function RecolorSection({ elements, onCommit }: RecolorSectionProps) {
  // `undefined` when the selection mixes recolor values; treat absent as
  // 'none' so a single fresh image shows the default selected.
  const t = formatPanelMessages().recolor;
  const common = getCommonValue(elements, (el) => el.data.recolor ?? 'none');
  const ids = elements.map((el) => el.id);

  return (
    <section aria-labelledby="format-recolor-label">
      <h3 id="format-recolor-label" className="mb-3 text-xs font-semibold">
        {t.title}
      </h3>
      <div className="grid grid-cols-3 gap-1">
        {PRESETS.map((preset) => {
          const selected = common === preset;
          return (
            <Button
              key={preset}
              type="button"
              size="sm"
              variant={selected ? 'secondary' : 'outline'}
              aria-pressed={selected}
              onClick={() => onCommit(ids, preset)}
              className="h-7 px-2 text-xs"
            >
              {t[preset]}
            </Button>
          );
        })}
      </div>
    </section>
  );
}
