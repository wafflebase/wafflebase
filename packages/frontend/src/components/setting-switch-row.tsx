import { useId } from "react";
import { Switch } from "@/components/ui/switch";

/**
 * One on/off row in account settings: a label with its helper line, and a
 * switch named by both. Shared by settings owned elsewhere (chat presence,
 * view analytics), so their logic stays with their feature.
 */
export function SettingSwitchRow({
  label,
  hint,
  checked,
  disabled,
  onCheckedChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 p-4">
      <div>
        <label htmlFor={`${id}-switch`} className="text-sm font-medium">
          {label}
        </label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      </div>
      <Switch
        id={`${id}-switch`}
        aria-describedby={`${id}-hint`}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}
