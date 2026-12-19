import { describe, expect, it } from 'vitest';
import {
  addFormDays,
  checkDateTimeAnswer,
  createDateTimeRange,
  createFormDefinition,
  createFormQuestion,
  dateTimeSlots,
  dateTimeSpanHasWeekday,
  slotAvailability,
  formatFormTime,
  formClock,
  formDateWeekday,
  isDateTimeDateAllowed,
  isFormDate,
  parseDateTimeAnswer,
  parseFormTime,
  validateFormAnswers,
  type FormDateTimeRange,
  type FormQuestion,
} from '../src/forms';

/** The comps' example: Dec 21 – Jan 15, weekdays, 09:00–18:00 by 30. */
const RANGE: FormDateTimeRange = {
  start: '2026-12-21',
  end: '2027-01-15',
  weekdays: [1, 2, 3, 4, 5],
  from: '09:00',
  to: '18:00',
  step: 30,
};
const SAT_NOON = { today: '2026-12-19', minutes: 12 * 60 };

describe('datetime helpers', () => {
  it('parses and formats dates and times', () => {
    expect(isFormDate('2026-02-28')).toBe(true);
    expect(isFormDate('2026-02-30')).toBe(false);
    expect(isFormDate('2026-2-3')).toBe(false);
    expect(parseFormTime('09:30')).toBe(570);
    expect(parseFormTime('24:00')).toBe(1440);
    expect(parseFormTime('24:30')).toBeNull();
    expect(formatFormTime(570)).toBe('09:30');
    expect(formDateWeekday('2026-12-19')).toBe(6);
    expect(addFormDays('2026-12-31', 1)).toBe('2027-01-01');
    // Years below 100 stay as written (Date.UTC would read 1900s).
    expect(isFormDate('0099-12-31')).toBe(true);
    expect(addFormDays('0099-12-31', 1)).toBe('0100-01-01');
    expect(formDateWeekday('0001-01-01')).toBe(1);
  });

  it('reads today and the minute in the form time zone', () => {
    // 2026-12-19T16:30Z is already Dec 20, 01:30 in Seoul.
    const now = new Date('2026-12-19T16:30:00Z');
    expect(formClock(now, 'Asia/Seoul')).toEqual({
      today: '2026-12-20',
      minutes: 90,
    });
    expect(formClock(now)).toEqual({ today: '2026-12-19', minutes: 990 });
    expect(formClock(now, 'Not/AZone')).toEqual({
      today: '2026-12-19',
      minutes: 990,
    });
  });

  it('offers slots from `from` by `step`, stopping before `to`', () => {
    const slots = dateTimeSlots(RANGE, '2026-12-21', SAT_NOON);
    expect(slots[0]).toBe(540);
    expect(slots.at(-1)).toBe(17 * 60 + 30);
    expect(slots).toHaveLength(18);
    expect(
      dateTimeSlots(
        { ...RANGE, to: '24:00', step: 60 },
        '2026-12-21',
        SAT_NOON,
      ).at(-1),
    ).toBe(23 * 60);
  });

  it('closes days outside the range or off the allowed weekdays', () => {
    expect(isDateTimeDateAllowed(RANGE, '2026-12-18', SAT_NOON)).toBe(false); // before start
    expect(isDateTimeDateAllowed(RANGE, '2026-12-26', SAT_NOON)).toBe(false); // Saturday
    expect(isDateTimeDateAllowed(RANGE, '2027-01-15', SAT_NOON)).toBe(true); // end, Friday
    expect(isDateTimeDateAllowed(RANGE, '2027-01-18', SAT_NOON)).toBe(false); // after end
    const open: FormDateTimeRange = { from: '09:00', to: '18:00', step: 30 };
    expect(isDateTimeDateAllowed(open, '1999-01-01', SAT_NOON)).toBe(true);
  });

  it('starts `today` at the response day and drops its passed slots', () => {
    const range: FormDateTimeRange = { ...createDateTimeRange() };
    expect(isDateTimeDateAllowed(range, '2026-12-18', SAT_NOON)).toBe(false);
    const today = dateTimeSlots(range, '2026-12-19', SAT_NOON);
    expect(today[0]).toBe(12 * 60 + 30); // noon itself has started
    expect(
      dateTimeSlots(range, '2026-12-19', {
        today: '2026-12-19',
        minutes: 18 * 60,
      }),
    ).toEqual([]);
    expect(
      isDateTimeDateAllowed(range, '2026-12-19', {
        today: '2026-12-19',
        minutes: 18 * 60,
      }),
    ).toBe(false);
    expect(dateTimeSlots(range, '2026-12-20', SAT_NOON)[0]).toBe(540);
  });

  it('round-trips the stored answer and checks it against the range', () => {
    expect(parseDateTimeAnswer('2026-12-21 14:30')).toEqual({
      date: '2026-12-21',
      minutes: 870,
    });
    expect(parseDateTimeAnswer('2026-12-21T14:30')).toBeNull();
    expect(parseDateTimeAnswer('2026-12-21 24:00')).toBeNull();
    expect(checkDateTimeAnswer(RANGE, '2026-12-21 14:30', SAT_NOON)).toBeNull();
    expect(checkDateTimeAnswer(RANGE, '2026-12-21 14:15', SAT_NOON)).toBe(
      'out-of-range',
    ); // off step
    expect(checkDateTimeAnswer(RANGE, '2026-12-21 18:00', SAT_NOON)).toBe(
      'out-of-range',
    ); // at `to`
    expect(checkDateTimeAnswer(RANGE, '2026-12-26 10:00', SAT_NOON)).toBe(
      'out-of-range',
    ); // Saturday
    expect(checkDateTimeAnswer(RANGE, 'soon', SAT_NOON)).toBe('invalid-value');
  });
});

describe('datetime questions', () => {
  it('start with a range from today, 09:00–18:00 by 30', () => {
    const q = createFormQuestion('datetime');
    expect(q.dateTime).toEqual({
      start: 'today',
      from: '09:00',
      to: '18:00',
      step: 30,
    });
  });

  it('are validated in the form time zone at submit', () => {
    const q: FormQuestion = {
      ...createFormQuestion('datetime', 'When'),
      id: 'q1',
      dateTime: { ...createDateTimeRange() },
    };
    const def = createFormDefinition('Visit');
    def.items = [q];
    def.settings.timeZone = 'Asia/Seoul';
    // 2026-12-19T16:30Z is Dec 20 01:30 in Seoul: Dec 19 is past, Dec 20 09:00 is open.
    const now = new Date('2026-12-19T16:30:00Z');
    expect(
      validateFormAnswers(def, { q1: '2026-12-19 17:00' }, { now }),
    ).toEqual({
      ok: false,
      errors: { q1: 'out-of-range' },
    });
    expect(
      validateFormAnswers(def, { q1: '2026-12-20 09:00' }, { now }),
    ).toEqual({
      ok: true,
      answers: { q1: '2026-12-20 09:00' },
    });
  });
});

describe('dateTimeSpanHasWeekday', () => {
  const base = { from: '09:00', to: '18:00', step: 30 as const };
  it('finds an allowed weekday in a short span, or reports none', () => {
    expect(
      dateTimeSpanHasWeekday({
        ...base,
        start: '2026-12-26',
        end: '2026-12-27',
        weekdays: [1],
      }),
    ).toBe(false);
    expect(
      dateTimeSpanHasWeekday({
        ...base,
        start: '2026-12-26',
        end: '2026-12-28',
        weekdays: [1],
      }),
    ).toBe(true);
    expect(
      dateTimeSpanHasWeekday({
        ...base,
        start: '2026-12-28',
        end: '2026-12-26',
        weekdays: [1],
      }),
    ).toBe(false);
    expect(
      dateTimeSpanHasWeekday({
        ...base,
        start: 'today',
        end: '2026-12-26',
        weekdays: [1],
      }),
    ).toBe(true);
  });

  it('stops at the last representable day instead of stepping past it', () => {
    // 9999-12-31 is a Friday.
    expect(
      dateTimeSpanHasWeekday({
        ...base,
        start: '9999-12-31',
        end: '9999-12-31',
        weekdays: [1],
      }),
    ).toBe(false);
    expect(
      dateTimeSpanHasWeekday({
        ...base,
        start: '9999-12-31',
        end: '9999-12-31',
        weekdays: [5],
      }),
    ).toBe(true);
  });
});

describe('slotAvailability', () => {
  const base = { from: '09:00', to: '18:00', step: 30 as const };
  it('reports seats left, the waitlist, or a closed slot', () => {
    expect(slotAvailability(base, { booked: 9, waiting: 0 })).toEqual({
      state: 'unlimited',
    });
    const cap = { ...base, capacity: 3 };
    expect(slotAvailability(cap, undefined)).toEqual({
      state: 'open',
      remaining: 3,
    });
    expect(slotAvailability(cap, { booked: 2, waiting: 0 })).toEqual({
      state: 'open',
      remaining: 1,
    });
    expect(slotAvailability(cap, { booked: 3, waiting: 0 })).toEqual({
      state: 'full',
    });
    expect(
      slotAvailability({ ...cap, waitlist: true }, { booked: 3, waiting: 2 }),
    ).toEqual({
      state: 'waitlist',
      waiting: 2,
    });
  });
});
