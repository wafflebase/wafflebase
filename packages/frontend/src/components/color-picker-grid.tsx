import { NoneSwatch } from "./none-swatch";
import { ColorSwatch } from "./color-swatch";
import { toolbarMessages } from "./toolbar.messages";

interface ColorPickerGridProps {
  colors: string[];
  onSelect: (color: string) => void;
  onReset: () => void;
  /**
   * Label for the clear/none control. Defaults to "Reset" (restore the
   * default color — used by text-color pickers). Fill / highlight pickers
   * pass "None" since clearing there means transparent.
   */
  noneLabel?: string;
  /**
   * What kind of color this grid sets, woven into each swatch's
   * `aria-label` (e.g. "text color" → "Select text color #ff0000") so a
   * screen reader can tell a text-color grid apart from a background /
   * highlight grid. Defaults to the generic "color".
   */
  colorKind?: string;
}

export function ColorPickerGrid({
  colors,
  onSelect,
  onReset,
  noneLabel,
  colorKind,
}: ColorPickerGridProps) {
  const t = toolbarMessages().colorGrid;
  const resetLabel = noneLabel ?? t.reset;
  const kind = colorKind ?? t.color;
  return (
    <>
      <button
        type="button"
        data-none-control
        aria-label={resetLabel}
        className="mb-2 flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-muted"
        onClick={onReset}
      >
        <NoneSwatch />
        {resetLabel}
      </button>
      <div className="grid grid-cols-8 gap-1">
        {colors.map((color) => (
          <ColorSwatch
            key={color}
            color={color}
            label={t.select(kind, color)}
            title={color}
            onClick={() => onSelect(color)}
          />
        ))}
      </div>
    </>
  );
}
