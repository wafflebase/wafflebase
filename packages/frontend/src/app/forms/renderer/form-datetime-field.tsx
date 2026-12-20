import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import {
  addFormDays,
  dateTimeRangeStart,
  dateTimeSlots,
  formatDateTimeAnswer,
  formatFormTime,
  formClock,
  isDateTimeDateAllowed,
  parseDateTimeAnswer,
  slotAvailability,
  type FormClock,
  type FormDateTimeRange,
  type FormSlotAvailability,
  type FormSlotCount,
} from '@wafflebase/core/forms';
import { getLocale } from '@wafflebase/core/i18n';
import { cn } from '@/lib/utils';
import {
  WEEK_ORDER,
  arrowDayDelta,
  monthCells,
  monthOf,
  shiftMonth,
} from '../calendar-month';
import { FORM_TYPE } from './form-type';
import { formRendererMessages } from './messages';

/**
 * A capacity question's bookings, as the respondent page loaded them.
 * Without it (the builder preview) every slot reads as unbooked.
 */
export type FormSlotBookings = {
  /** Bookings by slot answer (`YYYY-MM-DD HH:MM`); an absent slot has none. */
  counts: Readonly<Record<string, FormSlotCount>> | undefined;
  /**
   * Months (`YYYY-MM`) whose counts are loaded. Slots in other months show
   * no availability and stay open; the server still decides on submit.
   */
  months: ReadonlySet<string>;
  /** The calendar shows `month` (`YYYY-MM`): load or refresh its counts. */
  onMonth: (month: string) => void;
};

type Props = {
  range: FormDateTimeRange | undefined;
  /** `YYYY-MM-DD HH:MM`, or undefined while unanswered. */
  value: string | undefined;
  /** The form's `settings.timeZone`; UTC when absent. */
  timeZone: string | undefined;
  /** Booking counts, for a range with a `capacity`. */
  slots?: FormSlotBookings;
  invalid: boolean;
  idPrefix: string;
  onChange: (value: string | undefined) => void;
};

/** How far ahead the first open day is looked for: two years. */
const SCAN_DAYS = 731;
/** Slots at or after noon list under the afternoon heading. */
const NOON = 12 * 60;

/** Seats left at or under this read in the accent, as a quiet nudge. */
const FEW_SEATS = 3;

type DateTimeMessages = ReturnType<typeof formRendererMessages>['dateTime'];

/** The line under a capacity slot's time; none for an unlimited one. */
function availabilityText(
  offer: FormSlotAvailability,
  t: DateTimeMessages,
): string | undefined {
  switch (offer.state) {
    case 'unlimited':
      return undefined;
    case 'open':
      return t.seatsLeft(offer.remaining);
    case 'waitlist':
      return t.waitlist(offer.waiting);
    case 'full':
      return t.full;
  }
}

const FOCUS_RING =
  'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--form-accent)';

function utcDate(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** The first day from `max(today, start)` that offers a slot, if any soon. */
function firstOpenDate(
  range: FormDateTimeRange,
  clock: FormClock,
): string | undefined {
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
function timeZoneLabel(
  locale: string,
  timeZone: string | undefined,
  now: Date,
): string {
  const name = (style: 'long' | 'short') => {
    try {
      return new Intl.DateTimeFormat(locale, {
        timeZone: timeZone || 'UTC',
        timeZoneName: style,
      })
        .formatToParts(now)
        .find((p) => p.type === 'timeZoneName')?.value;
    } catch {
      return undefined;
    }
  };
  const long = name('long');
  const short = name('short');
  if (!long) return 'UTC';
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
  slots,
  invalid,
  idPrefix,
  onChange,
}: Props) {
  const t = formRendererMessages().dateTime;
  const locale = getLocale();
  // A range that starts `today` loses slots as the clock passes them, so
  // re-read the clock each minute; others only change on a new day.
  const [, setTick] = useState(0);
  const startsToday = range?.start === 'today';
  useEffect(() => {
    if (!startsToday) return;
    const id = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [startsToday]);
  const now = new Date();
  const clock = formClock(now, timeZone);
  const answer = value ? parseDateTimeAnswer(value) : null;

  // A day picked before any time, so its slots show; the answer's own date
  // wins once a time is chosen.
  const [pickedDate, setPickedDate] = useState<string | undefined>(
    answer?.date,
  );
  const selectedDate = answer?.date ?? pickedDate;
  const [month, setMonth] = useState(() =>
    monthOf(
      answer?.date ?? (range && firstOpenDate(range, clock)) ?? clock.today,
    ),
  );
  const [focusDate, setFocusDate] = useState<string | undefined>(undefined);
  const gridRef = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);

  const hasCapacity = range?.capacity !== undefined;
  const onMonth = slots?.onMonth;
  useEffect(() => {
    if (hasCapacity) onMonth?.(month);
  }, [hasCapacity, month, onMonth]);

  /** What a slot offers, or undefined while its month's counts are unknown. */
  const availability = (
    date: string,
    minutes: number,
  ): FormSlotAvailability | undefined => {
    if (!range) return undefined;
    if (hasCapacity && slots && !slots.months.has(monthOf(date))) {
      return undefined;
    }
    return slotAvailability(
      range,
      slots?.counts?.[formatDateTimeAnswer(date, minutes)],
    );
  };

  /** A day whose every slot is known to be closed reads as a closed day. */
  const bookedOut = (date: string) => {
    if (!range || !hasCapacity) return false;
    const daySlots = dateTimeSlots(range, date, clock);
    return (
      daySlots.length > 0 &&
      daySlots.every((m) => availability(date, m)?.state === 'full')
    );
  };

  const allowed = (date: string) =>
    !!range && isDateTimeDateAllowed(range, date, clock) && !bookedOut(date);

  const cells = monthCells(month);
  const first = `${month}-01`;
  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, w) =>
    cells.slice(w * 7, w * 7 + 7),
  );

  // The one day in the tab order: the focused day, else the selected day,
  // else the first open day, else today, else the 1st.
  const inMonth = (date: string | undefined): date is string =>
    !!date && monthOf(date) === month;
  const rovingDate = inMonth(focusDate)
    ? focusDate
    : inMonth(selectedDate)
      ? selectedDate
      : (cells.find((d): d is string => !!d && allowed(d)) ??
        (inMonth(clock.today) ? clock.today : first));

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
    year: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(utcDate(first));
  const weekdayFormat = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    timeZone: 'UTC',
  });
  const weekdayLong = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    timeZone: 'UTC',
  });
  // 2023-01-01 was a Sunday, so day `d` of the week is 2023-01-0(1 + d).
  const weekdays = WEEK_ORDER.map((d) => utcDate(addFormDays('2023-01-01', d)));
  const fullDate = new Intl.DateTimeFormat(locale, {
    dateStyle: 'full',
    timeZone: 'UTC',
  });

  const pickDate = (date: string) => {
    if (!range || !allowed(date)) return;
    setPickedDate(date);
    setFocusDate(date);
    if (!answer) return;
    // Keep the time when the new day offers it too; otherwise drop it.
    if (
      dateTimeSlots(range, date, clock).includes(answer.minutes) &&
      availability(date, answer.minutes)?.state !== 'full'
    ) {
      if (date !== answer.date)
        onChange(formatDateTimeAnswer(date, answer.minutes));
    } else {
      onChange(undefined);
    }
  };

  const goMonth = (delta: number) => {
    setMonth(shiftMonth(month, delta));
    setFocusDate(undefined);
  };

  const onGridKey = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const delta = arrowDayDelta(event.key);
    if (delta === undefined) return;
    event.preventDefault();
    const next = addFormDays(date, delta);
    const nextMonth = monthOf(next);
    if (nextMonth < month && !canPrev) return;
    if (nextMonth > month && !canNext) return;
    if (nextMonth !== month) setMonth(nextMonth);
    setFocusDate(next);
    moveFocus.current = true;
  };

  const times =
    range && selectedDate ? dateTimeSlots(range, selectedDate, clock) : [];
  const groups = [
    { id: 'am', label: t.morning, slots: times.filter((m) => m < NOON) },
    { id: 'pm', label: t.afternoon, slots: times.filter((m) => m >= NOON) },
  ].filter((g) => g.slots.length > 0);

  const navButton = cn(
    'flex size-10 items-center justify-center rounded-md text-(--form-ink) hover:bg-(--form-wash) disabled:cursor-default disabled:text-(--form-rule) disabled:hover:bg-transparent',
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
              className={cn(
                'font-semibold text-(--form-ink)',
                FORM_TYPE.figures,
              )}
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
                  className={cn(
                    'py-1 text-center text-(--form-sub)',
                    FORM_TYPE.meta,
                  )}
                >
                  {weekdayFormat.format(d)}
                </div>
              ))}
            </div>
            {weeks.map((week, w) => (
              <div key={w} role="row" className="grid grid-cols-7 gap-0.5">
                {Array.from({ length: 7 }, (_, col) => {
                  const date = week[col];
                  if (!date) {
                    return <div key={col} role="gridcell" />;
                  }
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
                        aria-label={t.day(
                          fullDate.format(utcDate(date)),
                          isToday,
                          !open,
                        )}
                        aria-invalid={
                          invalid && date === rovingDate ? true : undefined
                        }
                        className={cn(
                          'relative flex h-10 w-full items-center justify-center rounded-md text-base',
                          FORM_TYPE.figures,
                          FOCUS_RING,
                          selected
                            ? 'bg-(--form-accent) font-semibold text-(--form-on-accent)'
                            : open
                              ? 'cursor-pointer font-medium text-(--form-ink) hover:bg-(--form-wash)'
                              : 'cursor-default text-(--form-edge) opacity-60',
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
                              'absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full',
                              selected
                                ? 'bg-(--form-on-accent)'
                                : 'bg-(--form-accent)',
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
                'flex min-h-20 items-center justify-center rounded-md border border-dashed border-(--form-edge) px-4 py-6 text-center text-(--form-sub)',
                FORM_TYPE.meta,
              )}
            >
              {t.pickDateFirst}
            </p>
          ) : (
            <div
              role="group"
              aria-label={t.times}
              className="flex flex-col gap-3"
            >
              {groups.map((group) => (
                <div
                  key={group.id}
                  role="group"
                  aria-labelledby={`${idPrefix}-${group.id}`}
                >
                  <div
                    id={`${idPrefix}-${group.id}`}
                    className={cn('mb-1.5 text-(--form-sub)', FORM_TYPE.meta)}
                  >
                    {group.label}
                  </div>
                  <div
                    className={cn(
                      'grid gap-1.5',
                      // A second line names the seats, so capacity slots
                      // take wider cells: three across at phone width.
                      hasCapacity
                        ? 'grid-cols-[repeat(auto-fill,minmax(6rem,1fr))]'
                        : 'grid-cols-[repeat(auto-fill,minmax(4.125rem,1fr))]',
                    )}
                  >
                    {group.slots.map((minutes) => {
                      const pressed =
                        !!answer &&
                        answer.date === selectedDate &&
                        answer.minutes === minutes;
                      const offer = selectedDate
                        ? availability(selectedDate, minutes)
                        : undefined;
                      const full = offer?.state === 'full';
                      const queued = offer?.state === 'waitlist';
                      const note = offer && availabilityText(offer, t);
                      const time = formatFormTime(minutes);
                      return (
                        <button
                          key={minutes}
                          type="button"
                          aria-pressed={pressed}
                          aria-label={note ? t.slot(time, note) : undefined}
                          // A chosen slot that filled since stays shown as
                          // chosen; the server answers for it on submit.
                          disabled={full && !pressed}
                          className={cn(
                            'flex min-h-10 flex-col items-center justify-center rounded-md border px-2 text-base',
                            note && 'py-1',
                            FORM_TYPE.figures,
                            FOCUS_RING,
                            pressed
                              ? 'border-(--form-accent) bg-(--form-accent) font-semibold text-(--form-on-accent)'
                              : full
                                ? 'cursor-default border-(--form-rule) bg-transparent text-(--form-sub)'
                                : queued
                                  ? 'cursor-pointer border-dashed border-(--form-edge) bg-transparent text-(--form-ink) hover:bg-(--form-wash)'
                                  : 'cursor-pointer border-(--form-edge) bg-(--form-surface) text-(--form-ink) hover:bg-(--form-wash)',
                          )}
                          onClick={() => {
                            if (pressed || full || !selectedDate || !range)
                              return;
                            // The slot may have passed since this render.
                            const fresh = formClock(new Date(), timeZone);
                            if (
                              !dateTimeSlots(
                                range,
                                selectedDate,
                                fresh,
                              ).includes(minutes)
                            ) {
                              setTick((n) => n + 1);
                              return;
                            }
                            onChange(
                              formatDateTimeAnswer(selectedDate, minutes),
                            );
                          }}
                        >
                          <span
                            className={cn(full && !pressed && 'line-through')}
                          >
                            {time}
                          </span>
                          {note && (
                            <span
                              aria-hidden="true"
                              className={cn(
                                'text-center text-sm leading-[1.25] font-normal',
                                pressed
                                  ? 'text-(--form-on-accent)'
                                  : offer?.state === 'open' &&
                                      offer.remaining <= FEW_SEATS
                                    ? 'font-medium text-(--form-accent)'
                                    : 'text-(--form-sub)',
                              )}
                            >
                              {note}
                            </span>
                          )}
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

      <p
        className={cn(
          'flex items-center gap-1.5 text-(--form-sub)',
          FORM_TYPE.meta,
        )}
      >
        <Clock aria-hidden="true" className="size-4 shrink-0" />
        <span>{t.timeZone(timeZoneLabel(locale, timeZone, now))}</span>
      </p>
    </div>
  );
}
