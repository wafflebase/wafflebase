import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight, Clock } from "lucide-react";
import {
  addFormDays,
  dateTimeRangeStart,
  dateTimeSlots,
  formatDateTimeAnswer,
  formatFormTime,
  formClock,
  formDateWeekday,
  isDateTimeDateAllowed,
  parseDateTimeAnswer,
  type FormClock,
  type FormDateTimeRange,
} from "@wafflebase/core/forms";
import { getLocale } from "@wafflebase/core/i18n";
import { cn } from "@/lib/utils";
import { FORM_TYPE } from "./form-type";
import { formRendererMessages } from "./messages";

type Props = {
  range: FormDateTimeRange | undefined;
  /** `YYYY-MM-DD HH:MM`, or undefined while unanswered. */
  value: string | undefined;
  /** The form's `settings.timeZone`; UTC when absent. */
  timeZone: string | undefined;
  invalid: boolean;
  idPrefix: string;
  onChange: (value: string | undefined) => void;
};

/** How far ahead the first open day is looked for: two years. */
const SCAN_DAYS = 731;
/** Slots at or after noon list under the afternoon heading. */
const NOON = 12 * 60;

const FOCUS_RING =
  "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--form-accent)";

/** `YYYY-MM`, the month a `YYYY-MM-DD` date falls in. */
function monthOf(date: string): string {
  return date.slice(0, 7);
}

function monthStart(month: string): string {
  return `${month}-01`;
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function utcDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** The first day from `max(today, start)` that offers a slot, if any soon. */
function firstOpenDate(range: FormDateTimeRange, clock: FormClock): string | undefined {
  const start = dateTimeRangeStart(range, clock);
  let date = start && start > clock.today ? start : clock.today;
  for (let i = 0; i < SCAN_DAYS; i++) {
    if (range.end !== undefined && date > range.end) return undefined;
    if (isDateTimeDateAllowed(range, date, clock)) return date;
    date = addFormDays(date, 1);
  }
  return undefined;
}

/** "Korean Standard Time (GMT+9)", in the respondent's language. */
function timeZoneLabel(locale: string, timeZone: string | undefined, now: Date): string {
  const name = (style: "long" | "short") => {
    try {
      return new Intl.DateTimeFormat(locale, {
        timeZone: timeZone || "UTC",
        timeZoneName: style,
      })
        .formatToParts(now)
        .find((p) => p.type === "timeZoneName")?.value;
    } catch {
      return undefined;
    }
  };
  const long = name("long");
  const short = name("short");
  if (!long) return "UTC";
  return short && short !== long ? `${long} (${short})` : long;
}

/**
 * The `datetime` question's control: a month calendar whose closed days stay
 * visible but inert, then the chosen day's time slots, then the form's time
 * zone. Which days and slots are open comes from the core range rules, read
 * in the form's zone, so the page and the server agree.
 */
export function FormDateTimeField({
  range,
  value,
  timeZone,
  invalid,
  idPrefix,
  onChange,
}: Props) {
  const t = formRendererMessages().dateTime;
  const locale = getLocale();
  const now = new Date();
  const clock = formClock(now, timeZone);
  const answer = value ? parseDateTimeAnswer(value) : null;

  // A day picked before any time, so its slots show; the answer's own date
  // wins once a time is chosen.
  const [pickedDate, setPickedDate] = useState<string | undefined>(answer?.date);
  const selectedDate = answer?.date ?? pickedDate;
  const [month, setMonth] = useState(() =>
    monthOf(answer?.date ?? (range && firstOpenDate(range, clock)) ?? clock.today),
  );
  const [focusDate, setFocusDate] = useState<string | undefined>(undefined);
  const gridRef = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);

  const allowed = (date: string) => !!range && isDateTimeDateAllowed(range, date, clock);

  const first = monthStart(month);
  const count = daysInMonth(month);
  const days: string[] = [];
  for (let i = 0; i < count; i++) days.push(addFormDays(first, i));
  const lead = formDateWeekday(first);

  // The one day in the tab order: the focused day, else the selected day,
  // else the first open day, else today, else the 1st.
  const inMonth = (date: string | undefined): date is string =>
    !!date && monthOf(date) === month;
  const rovingDate = inMonth(focusDate)
    ? focusDate
    : inMonth(selectedDate)
      ? selectedDate
      : (days.find(allowed) ?? (inMonth(clock.today) ? clock.today : first));

  const rangeStart = range ? dateTimeRangeStart(range, clock) : undefined;
  const canPrev = !rangeStart || monthOf(rangeStart) < month;
  const canNext = !range?.end || monthOf(range.end) > month;

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    gridRef.current
      ?.querySelector<HTMLButtonElement>(`[data-date="${rovingDate}"]`)
      ?.focus();
  });

  const monthTitle = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(utcDate(first));
  const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const weekdayLong = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
  // 2023-01-01 was a Sunday.
  const weekdays = Array.from({ length: 7 }, (_, i) => utcDate(addFormDays("2023-01-01", i)));
  const fullDate = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" });

  const pickDate = (date: string) => {
    if (!range || !allowed(date)) return;
    setPickedDate(date);
    setFocusDate(date);
    if (!answer) return;
    // Keep the time when the new day offers it too; otherwise drop it.
    if (dateTimeSlots(range, date, clock).includes(answer.minutes)) {
      if (date !== answer.date) onChange(formatDateTimeAnswer(date, answer.minutes));
    } else {
      onChange(undefined);
    }
  };

  const goMonth = (delta: number) => {
    setMonth(shiftMonth(month, delta));
    setFocusDate(undefined);
  };

  const onGridKey = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const delta =
      event.key === "ArrowLeft"
        ? -1
        : event.key === "ArrowRight"
          ? 1
          : event.key === "ArrowUp"
            ? -7
            : event.key === "ArrowDown"
              ? 7
              : 0;
    if (delta === 0) return;
    event.preventDefault();
    const next = addFormDays(date, delta);
    const nextMonth = monthOf(next);
    if (nextMonth < month && !canPrev) return;
    if (nextMonth > month && !canNext) return;
    if (nextMonth !== month) setMonth(nextMonth);
    setFocusDate(next);
    moveFocus.current = true;
  };

  const slots = range && selectedDate ? dateTimeSlots(range, selectedDate, clock) : [];
  const groups = [
    { id: "am", label: t.morning, slots: slots.filter((m) => m < NOON) },
    { id: "pm", label: t.afternoon, slots: slots.filter((m) => m >= NOON) },
  ].filter((g) => g.slots.length > 0);

  const navButton = cn(
    "flex size-10 items-center justify-center rounded-md text-(--form-ink) hover:bg-(--form-wash) disabled:cursor-default disabled:text-(--form-rule) disabled:hover:bg-transparent",
    FOCUS_RING,
  );
  const monthId = `${idPrefix}-month`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 @xl:grid @xl:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] @xl:gap-6">
        <div className="w-full max-w-[22rem]">
          <div className="mb-1 flex items-center justify-between gap-2">
            <button
              type="button"
              className={navButton}
              aria-label={t.previousMonth}
              disabled={!canPrev}
              onClick={() => goMonth(-1)}
            >
              <ChevronLeft aria-hidden="true" className="size-5" />
            </button>
            <div
              id={monthId}
              aria-live="polite"
              className={cn("font-semibold text-(--form-ink)", FORM_TYPE.figures)}
            >
              {monthTitle}
            </div>
            <button
              type="button"
              className={navButton}
              aria-label={t.nextMonth}
              disabled={!canNext}
              onClick={() => goMonth(1)}
            >
              <ChevronRight aria-hidden="true" className="size-5" />
            </button>
          </div>
          <div
            ref={gridRef}
            role="grid"
            aria-labelledby={monthId}
            className="flex flex-col gap-0.5"
          >
            <div role="row" className="grid grid-cols-7">
              {weekdays.map((d) => (
                <div
                  key={d.toISOString()}
                  role="columnheader"
                  aria-label={weekdayLong.format(d)}
                  className={cn("py-1 text-center text-(--form-sub)", FORM_TYPE.meta)}
                >
                  {weekdayFormat.format(d)}
                </div>
              ))}
            </div>
            {Array.from({ length: Math.ceil((lead + count) / 7) }, (_, week) => (
              <div key={week} role="row" className="grid grid-cols-7 gap-0.5">
                {Array.from({ length: 7 }, (_, col) => {
                  const index = week * 7 + col - lead;
                  if (index < 0 || index >= count) {
                    return <div key={col} role="gridcell" />;
                  }
                  const date = days[index];
                  const open = allowed(date);
                  const selected = date === selectedDate;
                  const isToday = date === clock.today;
                  return (
                    <div key={col} role="gridcell">
                      <button
                        type="button"
                        data-date={date}
                        tabIndex={date === rovingDate ? 0 : -1}
                        aria-disabled={!open || undefined}
                        aria-pressed={selected}
                        aria-label={t.day(fullDate.format(utcDate(date)), isToday, !open)}
                        aria-invalid={invalid && date === rovingDate ? true : undefined}
                        className={cn(
                          "relative flex h-10 w-full items-center justify-center rounded-md text-base",
                          FORM_TYPE.figures,
                          FOCUS_RING,
                          selected
                            ? "bg-(--form-accent) font-semibold text-(--form-on-accent)"
                            : open
                              ? "cursor-pointer font-medium text-(--form-ink) hover:bg-(--form-wash)"
                              : "cursor-default text-(--form-edge) opacity-60",
                        )}
                        onClick={() => pickDate(date)}
                        onKeyDown={(e) => onGridKey(e, date)}
                        onFocus={() => setFocusDate(date)}
                      >
                        {Number(date.slice(8))}
                        {isToday && (
                          <span
                            aria-hidden="true"
                            className={cn(
                              "absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full",
                              selected ? "bg-(--form-on-accent)" : "bg-(--form-accent)",
                            )}
                          />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        <div className="min-w-0">
          {groups.length === 0 ? (
            <p
              className={cn(
                "flex min-h-20 items-center justify-center rounded-md border border-dashed border-(--form-edge) px-4 py-6 text-center text-(--form-sub)",
                FORM_TYPE.meta,
              )}
            >
              {t.pickDateFirst}
            </p>
          ) : (
            <div role="group" aria-label={t.times} className="flex flex-col gap-3">
              {groups.map((group) => (
                <div key={group.id} role="group" aria-labelledby={`${idPrefix}-${group.id}`}>
                  <div
                    id={`${idPrefix}-${group.id}`}
                    className={cn("mb-1.5 text-(--form-sub)", FORM_TYPE.meta)}
                  >
                    {group.label}
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(4.125rem,1fr))] gap-1.5">
                    {group.slots.map((minutes) => {
                      const pressed =
                        !!answer && answer.date === selectedDate && answer.minutes === minutes;
                      return (
                        <button
                          key={minutes}
                          type="button"
                          aria-pressed={pressed}
                          className={cn(
                            "flex min-h-10 items-center justify-center rounded-md border px-2 text-base",
                            FORM_TYPE.figures,
                            FOCUS_RING,
                            pressed
                              ? "border-(--form-accent) bg-(--form-accent) font-semibold text-(--form-on-accent)"
                              : "cursor-pointer border-(--form-edge) bg-(--form-surface) text-(--form-ink) hover:bg-(--form-wash)",
                          )}
                          onClick={() => {
                            if (!pressed && selectedDate) {
                              onChange(formatDateTimeAnswer(selectedDate, minutes));
                            }
                          }}
                        >
                          {formatFormTime(minutes)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <p className={cn("flex items-center gap-1.5 text-(--form-sub)", FORM_TYPE.meta)}>
        <Clock aria-hidden="true" className="size-4 shrink-0" />
        <span>{t.timeZone(timeZoneLabel(locale, timeZone, now))}</span>
      </p>
    </div>
  );
}
