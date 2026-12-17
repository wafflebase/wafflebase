import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PRESET_ORDER, type RangePreset } from "./presets";
import { analyticsMessages } from "./messages";

export function DateRangePicker({
  value,
  onChange,
}: {
  value: RangePreset;
  onChange: (preset: RangePreset) => void;
}) {
  const t = analyticsMessages();
  return (
    <Select value={value} onValueChange={(v) => onChange(v as RangePreset)}>
      <SelectTrigger className="w-40" aria-label={t.dateRange}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PRESET_ORDER.map((p) => (
          <SelectItem key={p} value={p}>
            {t.presets[p]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
