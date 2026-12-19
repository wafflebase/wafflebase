import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  IconChevronLeft,
  IconChevronRight,
  IconAlertTriangle,
} from '@tabler/icons-react';
import {
  DATETIME_STEPS,
  addFormDays,
  createDateTimeRange,
  dateTimeSpanHasWeekday,
  formClock,
  formDateWeekday,
  formatFormTime,
  parseFormTime,
  type FormDateTimeRange,
  type FormDateTimeStep,
  type FormQuestion,
} from '@wafflebase/core/forms';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/ui/toggle';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { FormStore } from './form-store';
import { formsMessages } from './messages';
import {
  WEEK_ORDER,
  arrowDayDelta,
  monthCells,
  monthOf,
  shiftMonth,
  FIRST_MONTH,
  LAST_MONTH,
} from './calendar-month';
import {
  describeDateTimeRange,
  formatDate,
  weekdayName,
} from './form-datetime-summary';

const LABEL = 'mb-2 block text-xs font-medium text-muted-foreground';

/** Time select choices: every half hour of the day. */
const HALF_HOURS = Array.from({ length: 49 }, (_, i) => i * 30);

type Props = {
  question: FormQuestion;
  store: FormStore;
  /** The form's time zone, which decides what "today" is. */
  timeZone?: string;
  readOnly?: boolean;
  /** Clock override for tests. */
  now?: Date;
};

/**
 * A datetime question's allowed range: the author paints the dates on a
 * month calendar, then narrows them to weekdays and a daily time window.
 */
export function FormDateTimeRangeEditor({
  question,
  store,
  timeZone,
  readOnly,
  now,
}: Props) {
  const t = formsMessages().inspector.dateTime;
  const range = question.dateTime ?? createDateTimeRange();
  // Read per render, not memoized: an editor left open past midnight must
  // not pin yesterday. A tab coming back to view re-renders to catch up.
  const [, setWake] = useState(0);
  useEffect(() => {
    if (now) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') setWake((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [now]);
  const today = formClock(now ?? new Date(), timeZone).today;
  const start = range.start === 'today' ? today : range.start;

  // Publish refuses a fixed span with no allowed weekday; a passed end
  // publishes but offers nothing. Say so before either surprises the author.
  const emptyReason = !dateTimeSpanHasWeekday(range)
    ? t.noWeekdayInSpan
    : range.end !== undefined && range.end < today
      ? t.endPassed
      : null;

  const write = (patch: Partial<FormDateTimeRange>) =>
    store.setDateTime(question.id, { ...range, ...patch });

  // After the first click the next one closes the range.
  const [pickingEnd, setPickingEnd] = useState(false);
  const [month, setMonth] = useState(() => monthOf(start ?? today));
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const id = useId();

  const pick = (date: string) => {
    if (!pickingEnd) {
      write({ start: date, end: undefined });
      setPickingEnd(true);
      return;
    }
    if (start !== undefined && date < start) write({ start: date, end: start });
    else write({ end: date });
    setPickingEnd(false);
  };

  const cells = useMemo(() => monthCells(month), [month]);
  const allowed = range.weekdays ? new Set(range.weekdays) : null;
  const inRange = (date: string) =>
    (start === undefined || date >= start) &&
    (range.end === undefined || date <= range.end);

  // One day takes the tab stop; arrow keys move between days.
  const tabDate =
    focusDate && focusDate.startsWith(month)
      ? focusDate
      : start?.startsWith(month)
        ? start
        : today.startsWith(month)
          ? today
          : `${month}-01`;

  const moveFocus = (date: string) => {
    setFocusDate(date);
    setMonth(monthOf(date));
    requestAnimationFrame(() =>
      gridRef.current
        ?.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)
        ?.focus(),
    );
  };

  const onDayKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    date: string,
  ) => {
    const delta = arrowDayDelta(event.key);
    if (delta === undefined) return;
    event.preventDefault();
    moveFocus(addFormDays(date, delta));
  };

  const hint = pickingEnd
    ? t.hintEnd
    : range.start && range.start !== 'today' && range.end
      ? t.hintRestart
      : t.hintStart;

  const selectedDays = new Set<number>(range.weekdays ?? WEEK_ORDER);
  const toggleWeekday = (day: number) => {
    const next = new Set(selectedDays);
    if (next.has(day)) next.delete(day);
    else next.add(day);
    if (next.size === 0) return;
    write({
      weekdays: next.size === 7 ? undefined : [...next].sort((a, b) => a - b),
    });
  };

  const from = parseFormTime(range.from) ?? 0;
  const to = parseFormTime(range.to) ?? 1440;
  // Keep a value written off the half-hour grid (by the CLI) selectable.
  const fromChoices = [...new Set([...HALF_HOURS.slice(0, -1), from])].sort(
    (a, b) => a - b,
  );
  const toChoices = [...new Set([...HALF_HOURS.slice(1), to])].sort(
    (a, b) => a - b,
  );

  return (
    <div className="mt-6 flex flex-col gap-6">
      <section aria-labelledby={`${id}-dt-range`}>
        <span id={`${id}-dt-range`} className={LABEL}>
          {t.dateRange}
        </span>
        <div className="w-full max-w-80 rounded-md border p-3">
          <div className="mb-2 flex items-center justify-between">
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t.previousMonth}
              disabled={month <= FIRST_MONTH}
              onClick={() => setMonth(shiftMonth(month, -1))}
            >
              <IconChevronLeft size={16} aria-hidden />
            </Button>
            <span className="text-sm font-medium" aria-live="polite">
              {formatDate(`${month}-01`, { year: 'numeric', month: 'long' })}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t.nextMonth}
              disabled={month >= LAST_MONTH}
              onClick={() => setMonth(shiftMonth(month, 1))}
            >
              <IconChevronRight size={16} aria-hidden />
            </Button>
          </div>
          <div
            className="grid grid-cols-7 text-center text-xs text-muted-foreground"
            aria-hidden
          >
            {WEEK_ORDER.map((d) => (
              <span key={d} className="py-1">
                {weekdayName(d, 'short')}
              </span>
            ))}
          </div>
          <div ref={gridRef} className="grid grid-cols-7 gap-y-0.5">
            {cells.map((date, i) => {
              if (!date) return <span key={`pad-${i}`} />;
              const isStart = date === start;
              const isEnd = date === range.end;
              const within = inRange(date);
              const excluded =
                allowed !== null && !allowed.has(formDateWeekday(date));
              return (
                <div
                  key={date}
                  className={cn(
                    'flex justify-center',
                    within && 'bg-primary/10',
                    within && isStart && 'rounded-l-md',
                    within && isEnd && 'rounded-r-md',
                  )}
                >
                  <button
                    type="button"
                    data-date={date}
                    tabIndex={date === tabDate ? 0 : -1}
                    disabled={readOnly}
                    aria-label={formatDate(date, { dateStyle: 'full' })}
                    aria-pressed={isStart || isEnd}
                    aria-current={date === today ? 'date' : undefined}
                    onClick={() => pick(date)}
                    onKeyDown={(e) => onDayKeyDown(e, date)}
                    onFocus={() => setFocusDate(date)}
                    className={cn(
                      'focus-ring h-8 w-full cursor-pointer rounded-md text-sm tabular-nums disabled:cursor-default',
                      isStart || isEnd
                        ? 'bg-primary font-medium text-primary-foreground'
                        : 'hover:bg-muted',
                      !isStart &&
                        !isEnd &&
                        within &&
                        excluded &&
                        'text-muted-foreground line-through',
                      date === today &&
                        !isStart &&
                        !isEnd &&
                        'font-semibold underline underline-offset-4',
                    )}
                  >
                    {Number(date.slice(8))}
                  </button>
                </div>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-muted-foreground" aria-live="polite">
            {hint}
          </p>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Toggle
            variant="outline"
            size="sm"
            pressed={range.start === 'today'}
            disabled={readOnly}
            onPressedChange={(on) => {
              // Off pins the start to today's date, or to a passed end so
              // the range never runs backwards.
              const fresh = formClock(now ?? new Date(), timeZone).today;
              const pinned =
                range.end !== undefined && range.end < fresh
                  ? range.end
                  : fresh;
              write({ start: on ? 'today' : pinned });
              setPickingEnd(false);
            }}
          >
            {t.fromResponseDay}
          </Toggle>
          <Toggle
            variant="outline"
            size="sm"
            pressed={range.end === undefined && !pickingEnd}
            disabled={readOnly}
            onPressedChange={(on) => {
              if (on) write({ end: undefined });
              // Off: the next day clicked closes the range.
              setPickingEnd(!on);
            }}
          >
            {t.noEndDate}
          </Toggle>
        </div>
      </section>

      <section aria-labelledby={`${id}-dt-weekdays`}>
        <span id={`${id}-dt-weekdays`} className={LABEL}>
          {t.weekdays}
        </span>
        <div
          role="group"
          aria-labelledby={`${id}-dt-weekdays`}
          className="flex flex-wrap gap-1"
        >
          {WEEK_ORDER.map((d) => {
            const on = selectedDays.has(d);
            return (
              <Toggle
                key={d}
                variant="outline"
                size="sm"
                pressed={on}
                aria-label={weekdayName(d, 'long')}
                // The last day left stays on: a range needs at least one.
                disabled={readOnly || (on && selectedDays.size === 1)}
                onPressedChange={() => toggleWeekday(d)}
                className="min-w-10"
              >
                {weekdayName(d, 'short')}
              </Toggle>
            );
          })}
        </div>
      </section>

      <section aria-labelledby={`${id}-dt-time`}>
        <span id={`${id}-dt-time`} className={LABEL}>
          {t.time}
        </span>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
          <Select
            value={range.from}
            disabled={readOnly}
            onValueChange={(value) => write({ from: value })}
          >
            <SelectTrigger className="w-full" aria-label={t.from}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {fromChoices.map((m) => (
                <SelectItem
                  key={m}
                  value={formatFormTime(m)}
                  disabled={m >= to}
                >
                  {formatFormTime(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground" aria-hidden>
            –
          </span>
          <Select
            value={range.to}
            disabled={readOnly}
            onValueChange={(value) => write({ to: value })}
          >
            <SelectTrigger className="w-full" aria-label={t.to}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {toChoices.map((m) => (
                <SelectItem
                  key={m}
                  value={formatFormTime(m)}
                  disabled={m <= from}
                >
                  {formatFormTime(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div
          role="group"
          aria-label={t.step}
          className="mt-2 flex w-max rounded-md border bg-background p-0.5"
        >
          {DATETIME_STEPS.map((step: FormDateTimeStep) => (
            <Toggle
              key={step}
              size="sm"
              pressed={range.step === step}
              disabled={readOnly}
              onPressedChange={() => write({ step })}
            >
              {t.steps[step]}
            </Toggle>
          ))}
        </div>
      </section>

      <p
        className="text-xs text-muted-foreground"
        data-testid="datetime-summary"
      >
        {describeDateTimeRange(range)}
      </p>
      {emptyReason && (
        <p
          className="flex items-start gap-1.5 text-xs text-foreground"
          role="status"
        >
          <IconAlertTriangle
            size={14}
            className="mt-px shrink-0 text-warning"
            aria-hidden
          />
          {emptyReason}
        </p>
      )}
    </div>
  );
}
