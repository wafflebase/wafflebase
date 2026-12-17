import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  formatExactDate,
  formatRelativeTime,
} from "@/app/documents/document-list-utils";
import {
  setDateFormat,
  useDateFormat,
  type DateDisplayFormat,
} from "@/lib/date-format-preference";
import { settingsMessages } from "./messages";

import { useId } from "react";
/**
 * How document lists show the Modified and Created dates.
 */
export function DatesSection() {
  const t = settingsMessages();
  const dateFormat = useDateFormat();
  // Generated: the dialog can open over the `/settings` page (see Appearance).
  const selectId = `${useId()}-date-format`;

  // Shown as the option's example so the choice is concrete: a week-old date
  // reads relatively as "7 days ago" and exactly as a same-year "Jul 25".
  const sample = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{t.sections.dates}</h2>
      {/* Stacked on a phone: beside a 220px trigger the label and its
          description would be squeezed to a word or two per line. */}
      <div className="flex flex-col gap-3 rounded-md border p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div>
          <label htmlFor={selectId} className="text-sm font-medium">
            {t.dates.label}
          </label>
          <p className="text-xs text-muted-foreground">
            {t.dates.hint}
          </p>
        </div>
        <Select
          value={dateFormat}
          onValueChange={(value) => setDateFormat(value as DateDisplayFormat)}
        >
          <SelectTrigger id={selectId} className="w-full shrink-0 sm:w-[220px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="relative">
              {t.dates.relative(formatRelativeTime(sample))}
            </SelectItem>
            <SelectItem value="exact">
              {t.dates.exact(formatExactDate(sample))}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
    </section>
  );
}
