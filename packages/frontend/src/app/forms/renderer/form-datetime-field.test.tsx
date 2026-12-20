import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createFormDefinition,
  type FormDateTimeRange,
  type FormDefinition,
  type FormQuestion,
} from '@wafflebase/core/forms';
import { DEFAULT_LOCALE, setLocale } from '@wafflebase/core/i18n';
import {
  FormDateTimeField,
  type FormSlotBookings,
} from './form-datetime-field';
import { formErrorMessage } from './form-errors';
import { FormRenderer } from './form-renderer';

/** Mon, Wed, Fri from Mon 21 Dec to 31 Dec 2026, 09:00–13:00 hourly. */
const WEEKDAYS_RANGE: FormDateTimeRange = {
  start: '2026-12-21',
  end: '2026-12-31',
  weekdays: [1, 3, 5],
  from: '09:00',
  to: '13:00',
  step: 60,
};

function Harness({
  range,
  timeZone = 'Asia/Seoul',
  initial,
  slots,
  onChange,
}: {
  range: FormDateTimeRange;
  /** Null: the form has no zone. */
  timeZone?: string | null;
  initial?: string;
  slots?: FormSlotBookings;
  onChange?: (value: string | undefined) => void;
}) {
  const [value, setValue] = useState<string | undefined>(initial);
  return (
    <FormDateTimeField
      range={range}
      value={value}
      timeZone={timeZone ?? undefined}
      slots={slots}
      invalid={false}
      idPrefix="t"
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

function day(name: RegExp) {
  return screen.getByRole('button', { name });
}

describe('FormDateTimeField', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Sat 19 Dec 2026, 10:30 in Seoul.
    vi.setSystemTime(new Date('2026-12-19T01:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    setLocale(DEFAULT_LOCALE);
  });

  it('opens on the first open month and keeps closed days visible but inert', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness range={WEEKDAYS_RANGE} onChange={onChange} />);

    expect(
      screen.getByRole('grid', { name: 'December 2026' }),
    ).toBeInTheDocument();
    // Sunday first; 1 Dec 2026 is a Tuesday, so two blank cells lead.
    expect(
      screen
        .getAllByRole('columnheader')
        .map((h) => h.getAttribute('aria-label')),
    ).toEqual([
      'Sunday',
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
    ]);
    expect(
      within(screen.getAllByRole('row')[1])
        .getAllByRole('gridcell')
        .map((c) => c.textContent),
    ).toEqual(['', '', '1', '2', '3', '4', '5']);
    expect(day(/^Monday, December 21, 2026$/)).not.toHaveAttribute(
      'aria-disabled',
    );
    expect(day(/^Wednesday, December 23, 2026$/)).not.toHaveAttribute(
      'aria-disabled',
    );
    const tuesday = day(/^Tuesday, December 22, 2026, unavailable$/);
    expect(tuesday).toHaveAttribute('aria-disabled', 'true');
    // Today is before the start: shown, marked, closed.
    expect(
      day(/^Saturday, December 19, 2026, today, unavailable$/),
    ).toHaveAttribute('aria-disabled', 'true');
    // The range sits inside December, so neither month button goes anywhere.
    expect(
      screen.getByRole('button', { name: 'Previous month' }),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();

    await user.click(tuesday);
    expect(screen.getByText('Pick a date to see times')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("lists the picked day's slots by morning and afternoon and emits the answer", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness range={WEEKDAYS_RANGE} onChange={onChange} />);

    await user.click(day(/^Monday, December 21, 2026$/));
    const morning = screen.getByRole('group', { name: 'Morning' });
    const afternoon = screen.getByRole('group', { name: 'Afternoon' });
    expect(
      within(morning)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['09:00', '10:00', '11:00']);
    expect(
      within(afternoon)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['12:00']);

    await user.click(screen.getByRole('button', { name: '10:00' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-21 10:00');
    expect(screen.getByRole('button', { name: '10:00' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Another day offering the same time keeps it.
    await user.click(day(/^Wednesday, December 23, 2026$/));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-23 10:00');
  });

  it("drops a chosen time the newly picked day doesn't offer", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const range: FormDateTimeRange = {
      start: 'today',
      from: '09:00',
      to: '12:00',
      step: 60,
    };
    render(
      <Harness range={range} initial="2026-12-21 09:00" onChange={onChange} />,
    );

    // Today (10:30 in Seoul) has only 11:00 left.
    await user.click(day(/^Saturday, December 19, 2026, today$/));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(
      screen
        .getAllByRole('button', { name: /^\d\d:\d\d$/ })
        .map((b) => b.textContent),
    ).toEqual(['11:00']);
  });

  it("names the form's time zone, or UTC without one", () => {
    const range: FormDateTimeRange = {
      start: 'today',
      from: '09:00',
      to: '12:00',
      step: 60,
    };
    const { unmount } = render(<Harness range={range} />);
    expect(
      screen.getByText(/^Times in Korean Standard Time/),
    ).toBeInTheDocument();
    unmount();

    render(<Harness range={range} timeZone={null} />);
    expect(
      screen.getByText('Times in Coordinated Universal Time (UTC)'),
    ).toBeInTheDocument();
  });

  it('speaks Korean: month, zone and slot headings', async () => {
    setLocale('ko');
    const user = userEvent.setup();
    render(<Harness range={WEEKDAYS_RANGE} />);
    expect(
      screen.getByRole('grid', { name: '2026년 12월' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('날짜를 고르면 시간이 나타납니다'),
    ).toBeInTheDocument();
    expect(screen.getByText(/표준시.* 기준$/)).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: /^2026년 12월 21일 월요일$/ }),
    );
    expect(screen.getByRole('group', { name: '오전' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '오후' })).toBeInTheDocument();
  });

  it('moves between days with the arrow keys and picks one with Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness range={WEEKDAYS_RANGE} onChange={onChange} />);

    const monday = day(/^Monday, December 21, 2026$/);
    expect(monday).toHaveAttribute('tabindex', '0');
    act(() => monday.focus());
    expect(monday).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(day(/December 22, 2026/)).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(day(/December 29, 2026/)).toHaveFocus();
    await user.keyboard('{ArrowLeft}{ArrowUp}');
    expect(day(/December 21, 2026/)).toHaveFocus();
    await user.keyboard('{ArrowRight}{ArrowRight}{Enter}');
    expect(day(/^Wednesday, December 23, 2026$/)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('group', { name: 'Morning' })).toBeInTheDocument();
    // December is the whole range: arrows don't leave it.
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(day(/December 30, 2026/)).toHaveFocus();
  });
});

describe('FormDateTimeField with a capacity', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-19T01:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    setLocale(DEFAULT_LOCALE);
  });

  const CAPPED: FormDateTimeRange = { ...WEEKDAYS_RANGE, capacity: 3 };
  /** Mon 21: 09:00 has one seat left, 10:00 is full. Wed 23: all full. */
  const COUNTS = {
    '2026-12-21 09:00': { booked: 2, waiting: 0 },
    '2026-12-21 10:00': { booked: 3, waiting: 0 },
    '2026-12-23 09:00': { booked: 3, waiting: 0 },
    '2026-12-23 10:00': { booked: 3, waiting: 0 },
    '2026-12-23 11:00': { booked: 3, waiting: 0 },
    '2026-12-23 12:00': { booked: 3, waiting: 0 },
  };

  function bookings(
    overrides: Partial<FormSlotBookings> = {},
  ): FormSlotBookings {
    return {
      counts: COUNTS,
      months: new Set(['2026-12']),
      onMonth: vi.fn(),
      ...overrides,
    };
  }

  it('labels each slot with its seats and closes a full one', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const slots = bookings();
    render(<Harness range={CAPPED} slots={slots} onChange={onChange} />);
    expect(slots.onMonth).toHaveBeenCalledWith('2026-12');

    await user.click(day(/^Monday, December 21, 2026$/));
    expect(screen.getByRole('button', { name: '09:00, 1 left' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '11:00, 3 left' })).toBeEnabled();
    const full = screen.getByRole('button', { name: '10:00, Full' });
    expect(full).toBeDisabled();
    await user.click(full);
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '09:00, 1 left' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-12-21 09:00');
  });

  it('keeps a full slot selectable when it queues a waitlist', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Harness
        range={{ ...CAPPED, waitlist: true }}
        slots={bookings({
          counts: {
            '2026-12-21 10:00': { booked: 3, waiting: 2 },
            '2026-12-21 11:00': { booked: 3, waiting: 0 },
          },
        })}
        onChange={onChange}
      />,
    );
    await user.click(day(/^Monday, December 21, 2026$/));
    // An empty queue invites joining rather than reading "Waitlist · 0".
    expect(
      screen.getByRole('button', { name: '11:00, Join waitlist' }),
    ).toBeEnabled();
    await user.click(
      screen.getByRole('button', { name: '10:00, Waitlist · 2' }),
    );
    expect(onChange).toHaveBeenLastCalledWith('2026-12-21 10:00');
  });

  it('closes a day whose every slot is full, once its counts are known', () => {
    const { unmount } = render(<Harness range={CAPPED} slots={bookings()} />);
    expect(day(/^Wednesday, December 23, 2026, unavailable$/)).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    unmount();

    // Counts not loaded for December: open, unlabeled, left to the server.
    render(<Harness range={CAPPED} slots={bookings({ months: new Set() })} />);
    fireEvent.click(day(/^Wednesday, December 23, 2026$/));
    expect(screen.getByRole('button', { name: '09:00' })).toBeEnabled();
  });

  it('reads as unbooked in the builder preview, which has no counts', async () => {
    const user = userEvent.setup();
    render(<Harness range={CAPPED} />);
    await user.click(day(/^Wednesday, December 23, 2026$/));
    expect(screen.getByRole('button', { name: '09:00, 3 left' })).toBeEnabled();
  });

  it('speaks Korean seat labels', async () => {
    setLocale('ko');
    const user = userEvent.setup();
    render(
      <Harness
        range={{ ...CAPPED, waitlist: true }}
        slots={bookings({
          counts: {
            '2026-12-21 09:00': { booked: 1, waiting: 0 },
            '2026-12-21 10:00': { booked: 3, waiting: 4 },
          },
        })}
      />,
    );
    await user.click(
      screen.getByRole('button', { name: /^2026년 12월 21일 월요일$/ }),
    );
    expect(
      screen.getByRole('button', { name: '09:00, 2자리 남음' }),
    ).toBeEnabled();
    expect(
      screen.getByRole('button', { name: '10:00, 대기 4명' }),
    ).toBeEnabled();
    expect(
      formErrorMessage(
        {
          id: 'q',
          kind: 'question',
          type: 'datetime',
          title: '',
          required: true,
        },
        'slot-full',
      ),
    ).toBe('방금 마감됐습니다. 다른 시간을 골라 주세요.');
  });

  it('marks the full label without a waitlist in Korean', async () => {
    setLocale('ko');
    const user = userEvent.setup();
    render(<Harness range={CAPPED} slots={bookings()} />);
    await user.click(
      screen.getByRole('button', { name: /^2026년 12월 21일 월요일$/ }),
    );
    expect(screen.getByRole('button', { name: '10:00, 마감' })).toBeDisabled();
  });
});

describe('datetime in the form', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-19T01:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    setLocale(DEFAULT_LOCALE);
  });

  const question: FormQuestion = {
    id: 'q-when',
    kind: 'question',
    type: 'datetime',
    title: 'When',
    required: true,
    dateTime: WEEKDAYS_RANGE,
  };

  function definition(): FormDefinition {
    const base = createFormDefinition('Booking');
    return {
      ...base,
      settings: { ...base.settings, timeZone: 'Asia/Seoul' },
      items: [question],
    };
  }

  it('submits a day and slot picked in the calendar', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue({ ok: true });
    render(
      <FormRenderer
        definition={definition()}
        mode="live"
        onSubmit={onSubmit}
      />,
    );
    await user.click(day(/^Monday, December 21, 2026$/));
    await user.click(screen.getByRole('button', { name: '10:00' }));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(onSubmit).toHaveBeenCalledWith({ 'q-when': '2026-12-21 10:00' });
    expect(
      screen.queryByText(
        "That date or time can't be chosen. Pick another time.",
      ),
    ).not.toBeInTheDocument();
  });

  it('shows a closed slot as out of range', async () => {
    const user = userEvent.setup();
    render(
      <FormRenderer
        definition={definition()}
        mode="live"
        onSubmit={vi.fn()}
        initialAnswers={{ 'q-when': '2026-12-22 10:00' }}
      />,
    );
    expect(screen.getByRole('group', { name: /^When/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(
      screen.getByText("That date or time can't be chosen. Pick another time."),
    ).toBeInTheDocument();
  });

  // 2026-12-19T16:30Z is still Dec 19 in UTC but already Dec 20, 01:30 in
  // Seoul, so these pass only if the renderer hands the form's zone down.
  it('lets an optional answer be cleared', async () => {
    const user = userEvent.setup();
    const optional: FormQuestion = { ...question, required: false };
    render(
      <FormRenderer
        definition={{ ...definition(), items: [optional] }}
        mode="live"
        onSubmit={vi.fn()}
        initialAnswers={{ 'q-when': '2026-12-21 10:00' }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.getByRole('button', { name: '10:00' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('does not take a slot that passed after it was drawn', async () => {
    // 09:59 in Seoul; the 10:00 slot is open when drawn.
    vi.setSystemTime(new Date('2026-12-21T00:59:00Z'));
    const onChange = vi.fn();
    render(
      <Harness
        range={{ start: 'today', from: '09:00', to: '12:00', step: 60 }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /December 21, 2026/ }));
    const ten = screen.getByRole('button', { name: '10:00' });
    vi.setSystemTime(new Date('2026-12-21T01:01:00Z'));
    fireEvent.click(ten);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '10:00' })).toBeNull();
  });

  it("reads `today` in the form's time zone, not the browser's", async () => {
    vi.setSystemTime(new Date('2026-12-19T16:30:00Z'));
    const fromToday: FormQuestion = {
      ...question,
      dateTime: { start: 'today', from: '09:00', to: '18:00', step: 30 },
    };
    const user = userEvent.setup();
    render(
      <FormRenderer
        definition={{ ...definition(), items: [fromToday] }}
        mode="live"
        onSubmit={vi.fn()}
        initialAnswers={{ 'q-when': '2026-12-19 17:00' }}
      />,
    );
    expect(
      screen.getByRole('button', { name: /December 19, 2026, unavailable/ }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('button', {
        name: /^Sunday, December 20, 2026, today$/,
      }),
    ).not.toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(
      screen.getByText("That date or time can't be chosen. Pick another time."),
    ).toBeInTheDocument();
  });

  it('drops a slot that filled up on submit and says so', async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, slotFull: 'q-when' })
      .mockResolvedValueOnce({ ok: true });
    render(
      <FormRenderer
        definition={definition()}
        mode="live"
        onSubmit={onSubmit}
        initialAnswers={{ 'q-when': '2026-12-21 10:00' }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(
      await screen.findByText('That time just filled up. Pick another time.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '10:00' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await user.click(screen.getByRole('button', { name: '11:00' }));
    expect(
      screen.queryByText('That time just filled up. Pick another time.'),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(onSubmit).toHaveBeenLastCalledWith({ 'q-when': '2026-12-21 11:00' });
  });

  it('keeps an answer edited while the submit was in flight', async () => {
    const user = userEvent.setup();
    let settle: (value: unknown) => void = () => {};
    const onSubmit = vi.fn(() => new Promise((resolve) => (settle = resolve)));
    const note: FormQuestion = {
      id: 'q-note',
      kind: 'question',
      type: 'short',
      title: 'Note',
      required: false,
    };
    render(
      <FormRenderer
        definition={{ ...definition(), items: [question, note] }}
        mode="live"
        onSubmit={onSubmit as never}
        initialAnswers={{ 'q-when': '2026-12-21 10:00', 'q-note': 'a' }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await user.type(screen.getByRole('textbox', { name: /Note/ }), 'b');
    await act(async () => settle({ ok: false, slotFull: 'q-when' }));
    expect(screen.getByRole('textbox', { name: /Note/ })).toHaveValue('ab');
    expect(screen.getByRole('button', { name: '10:00' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('keeps another slot picked while the rejected one was in flight', async () => {
    const user = userEvent.setup();
    let settle: (value: unknown) => void = () => {};
    const onSubmit = vi.fn(() => new Promise((resolve) => (settle = resolve)));
    render(
      <FormRenderer
        definition={definition()}
        mode="live"
        onSubmit={onSubmit as never}
        initialAnswers={{ 'q-when': '2026-12-21 10:00' }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await user.click(screen.getByRole('button', { name: '11:00' }));
    await act(async () => settle({ ok: false, slotFull: 'q-when' }));
    expect(screen.getByRole('button', { name: '11:00' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.queryByText('That time just filled up. Pick another time.'),
    ).not.toBeInTheDocument();
  });

  it('tells a waitlisted respondent their place, and a booked one it is confirmed', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue({
      ok: true,
      bookings: { 'q-when': { status: 'waitlisted', position: 2 } },
    });
    const { unmount } = render(
      <FormRenderer
        definition={definition()}
        mode="live"
        onSubmit={onSubmit}
        initialAnswers={{ 'q-when': '2026-12-21 10:00' }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(
      await screen.findByText(
        "You're #2 on the waitlist. The organizer will contact you if a seat opens.",
      ),
    ).toBeInTheDocument();
    unmount();

    setLocale('ko');
    onSubmit.mockResolvedValue({
      ok: true,
      bookings: { 'q-when': { status: 'confirmed' } },
    });
    render(
      <FormRenderer
        definition={definition()}
        mode="live"
        onSubmit={onSubmit}
        initialAnswers={{ 'q-when': '2026-12-21 10:00' }}
      />,
    );
    await user.click(screen.getByRole('button', { name: '제출' }));
    expect(await screen.findByText('예약이 확정됐습니다.')).toBeInTheDocument();
  });

  it('words out-of-range in Korean', () => {
    setLocale('ko');
    expect(formErrorMessage(question, 'out-of-range')).toBe(
      '선택할 수 없는 날짜나 시간입니다. 다른 시간을 골라 주세요.',
    );
  });
});
