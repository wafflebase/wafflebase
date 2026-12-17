import type { AutofitMode, TextElement } from '@wafflebase/slides';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { getCommonValue } from './units';
import { formatPanelMessages } from './messages';

export interface TextFittingSectionProps {
  elements: readonly TextElement[];
  onCommit: (ids: readonly string[], mode: AutofitMode) => void;
}

const MODES: AutofitMode[] = ['none', 'shrink', 'grow'];

export function TextFittingSection({
  elements,
  onCommit,
}: TextFittingSectionProps) {
  // Absent autofit defaults to 'grow' per slides-text-autofit.md.
  const t = formatPanelMessages().textFitting;
  const common = getCommonValue(
    elements,
    (el): AutofitMode => el.data.autofit ?? 'grow',
  );
  return (
    <section aria-labelledby="format-text-fitting-label">
      <h3 id="format-text-fitting-label" className="mb-3 text-xs font-semibold">
        {t.title}
      </h3>
      <RadioGroup
        className="gap-2"
        value={common ?? undefined}
        onValueChange={(value) =>
          onCommit(
            elements.map((el) => el.id),
            value as AutofitMode,
          )
        }
      >
        {MODES.map((mode) => (
          <label key={mode} className="flex items-center gap-2 text-xs">
            <RadioGroupItem value={mode} aria-label={t[mode]} />
            {t[mode]}
          </label>
        ))}
      </RadioGroup>
    </section>
  );
}
