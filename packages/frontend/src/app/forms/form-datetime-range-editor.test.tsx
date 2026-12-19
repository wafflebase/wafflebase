import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { useEffect, useState } from 'react';
import { Document } from '@yorkie-js/sdk';
import { DEFAULT_LOCALE, setLocale } from '@wafflebase/core/i18n';
import {
  createFormDefinition,
  type FormDateTimeRange,
  type FormDefinition,
  type FormQuestion,
} from '@wafflebase/core/forms';
import {
  normalizeFormRoot,
  type FormPresence,
  type YorkieFormRoot,
} from '@/types/form-document';
import { FormStore } from './form-store';
import { FormDateTimeRangeEditor } from './form-datetime-range-editor';
import { describeDateTimeRange } from './form-datetime-summary';

beforeAll(() => {
  // Radix Select reaches for these; jsdom lacks them.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  setLocale(DEFAULT_LOCALE);
});

/** 2026-12-19 10:00 UTC, a Saturday. */
const NOW = new Date(Date.UTC(2026, 11, 19, 10, 0));

type Doc = Document<YorkieFormRoot, FormPresence>;

function read(doc: Doc): FormDefinition {
  return normalizeFormRoot(JSON.parse(doc.getRoot().toJSON()));
}

function range(doc: Doc): FormDateTimeRange {
  return (read(doc).items[0] as FormQuestion).dateTime!;
}

function Harness({ doc, store }: { doc: Doc; store: FormStore }) {
  const [definition, setDefinition] = useState(() => read(doc));
  useEffect(() => doc.subscribe(() => setDefinition(read(doc))), [doc]);
  return (
    <FormDateTimeRangeEditor
      question={definition.items[0] as FormQuestion}
      store={store}
      timeZone="UTC"
      now={NOW}
    />
  );
}

function setup(
  dateTime: FormDateTimeRange = {
    start: 'today',
    from: '09:00',
    to: '18:00',
    step: 30,
  },
) {
  const doc: Doc = new Document<YorkieFormRoot, FormPresence>('form-datetime');
  const seed = createFormDefinition('Booking');
  doc.update((root) => {
    root.title = seed.title;
    root.description = seed.description;
    root.items = [
      {
        id: 'q',
        kind: 'question',
        type: 'datetime',
        title: 'When?',
        required: true,
        dateTime,
      },
    ];
    root.theme = seed.theme;
    root.settings = seed.settings;
  });
  const store = new FormStore(doc);
  render(<Harness doc={doc} store={store} />);
  return doc;
}

const day = (name: string) => screen.getByRole('button', { name });

describe('FormDateTimeRangeEditor', () => {
  it('shows the month of the range start with today marked', () => {
    setup();
    expect(screen.getByText('December 2026')).toBeInTheDocument();
    expect(day('Saturday, December 19, 2026')).toHaveAttribute(
      'aria-current',
      'date',
    );
    expect(
      screen.getByRole('button', { name: 'From the day they respond' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'No end date' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.getByText('Click the start date, then the end date'),
    ).toBeInTheDocument();
  });

  it('sets the start, then the end, with a hint in between', () => {
    const doc = setup();
    fireEvent.click(day('Monday, December 21, 2026'));
    expect(range(doc)).toMatchObject({ start: '2026-12-21' });
    expect(range(doc).end).toBeUndefined();
    expect(screen.getByText('Now pick the end date')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    fireEvent.click(day('Friday, January 15, 2027'));
    expect(range(doc)).toMatchObject({
      start: '2026-12-21',
      end: '2027-01-15',
    });
    expect(
      screen.getByText('Click again to start a new range'),
    ).toBeInTheDocument();
    expect(day('Friday, January 15, 2027')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.getByRole('button', { name: 'From the day they respond' }),
    ).toHaveAttribute('aria-pressed', 'false');
  });

  it('swaps an end picked before the start', () => {
    const doc = setup();
    fireEvent.click(day('Thursday, December 24, 2026'));
    fireEvent.click(day('Tuesday, December 22, 2026'));
    expect(range(doc)).toMatchObject({
      start: '2026-12-22',
      end: '2026-12-24',
    });
  });

  it('never runs the range backwards when the response-day start goes off', () => {
    // Today is Dec 19; the end already passed on Dec 18.
    const doc = setup({
      start: 'today',
      end: '2026-12-18',
      from: '09:00',
      to: '18:00',
      step: 30,
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'From the day they respond' }),
    );
    expect(range(doc)).toMatchObject({
      start: '2026-12-18',
      end: '2026-12-18',
    });
  });

  it('toggles the response-day start and the open end', () => {
    const doc = setup({
      start: '2026-12-21',
      end: '2026-12-31',
      from: '09:00',
      to: '18:00',
      step: 30,
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'From the day they respond' }),
    );
    expect(range(doc)).toMatchObject({ start: 'today', end: '2026-12-31' });

    fireEvent.click(screen.getByRole('button', { name: 'No end date' }));
    expect(range(doc).end).toBeUndefined();
    expect(range(doc).start).toBe('today');

    // Turning "No end date" off waits for the end date.
    fireEvent.click(screen.getByRole('button', { name: 'No end date' }));
    expect(screen.getByText('Now pick the end date')).toBeInTheDocument();
    fireEvent.click(day('Wednesday, December 30, 2026'));
    expect(range(doc)).toMatchObject({ start: 'today', end: '2026-12-30' });

    // Off again: the start becomes today's date.
    fireEvent.click(
      screen.getByRole('button', { name: 'From the day they respond' }),
    );
    expect(range(doc).start).toBe('2026-12-19');
  });

  it('maps weekday toggles to weekdays and keeps the last one on', () => {
    const doc = setup();
    // Toggles run Sunday first, like the calendar above them.
    expect(
      within(screen.getByRole('group', { name: 'Available days' }))
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual([
      'Sunday',
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Sunday' }));
    fireEvent.click(screen.getByRole('button', { name: 'Saturday' }));
    expect(range(doc).weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(screen.getByRole('button', { name: 'Saturday' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Saturday' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sunday' }));
    expect(range(doc).weekdays).toBeUndefined();

    for (const name of [
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
    ]) {
      fireEvent.click(screen.getByRole('button', { name }));
    }
    expect(range(doc).weekdays).toEqual([0]);
    expect(screen.getByRole('button', { name: 'Sunday' })).toBeDisabled();
  });

  it('strikes in-range days on excluded weekdays', () => {
    setup({
      start: '2026-12-21',
      end: '2026-12-31',
      weekdays: [1, 2, 3, 4, 5],
      from: '09:00',
      to: '18:00',
      step: 30,
    });
    expect(day('Saturday, December 26, 2026')).toHaveClass('line-through');
    expect(day('Monday, December 28, 2026')).not.toHaveClass('line-through');
  });

  it('changes the time window and the interval', () => {
    const doc = setup();
    const to = screen.getByRole('combobox', { name: 'To' });
    fireEvent.keyDown(to, { key: 'Enter' });
    const listbox = screen.getByRole('listbox');
    // Nothing at or before 09:00 can end the window.
    expect(
      within(listbox).getByRole('option', { name: '09:00' }),
    ).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(within(listbox).getByRole('option', { name: '24:00' }));
    expect(range(doc).to).toBe('24:00');

    fireEvent.keyDown(screen.getByRole('combobox', { name: 'From' }), {
      key: 'Enter',
    });
    fireEvent.click(
      within(screen.getByRole('listbox')).getByRole('option', {
        name: '07:30',
      }),
    );
    expect(range(doc).from).toBe('07:30');

    fireEvent.click(screen.getByRole('button', { name: '1 hour' }));
    expect(range(doc).step).toBe(60);
    expect(screen.getByRole('button', { name: '1 hour' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('navigates days with the arrow keys', async () => {
    setup();
    const start = day('Saturday, December 19, 2026');
    expect(start).toHaveAttribute('tabindex', '0');
    start.focus();
    await act(async () => {
      fireEvent.keyDown(start, { key: 'ArrowDown' });
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
    expect(day('Saturday, December 26, 2026')).toHaveFocus();
  });

  it('summarizes the range', () => {
    setup({
      start: '2026-12-21',
      end: '2027-01-15',
      weekdays: [1, 2, 3, 4, 5],
      from: '09:00',
      to: '18:00',
      step: 30,
    });
    expect(screen.getByTestId('datetime-summary')).toHaveTextContent(
      'Dec 21 – Jan 15 · Mon, Tue, Wed, Thu, Fri · 09:00–18:00 · every 30 min',
    );
  });
});

describe('describeDateTimeRange', () => {
  it('reads in Korean', () => {
    setLocale('ko');
    expect(
      describeDateTimeRange({
        start: '2026-12-21',
        end: '2027-01-15',
        weekdays: [1, 2, 3, 4, 5],
        from: '09:00',
        to: '18:00',
        step: 30,
      }),
    ).toBe('12월 21일 ~ 1월 15일 · 월·화·수·목·금 · 09:00–18:00 · 30분 간격');
    expect(
      describeDateTimeRange({
        start: 'today',
        from: '09:00',
        to: '18:00',
        step: 60,
      }),
    ).toBe('응답하는 날 ~ 종료일 없음 · 매일 · 09:00–18:00 · 1시간 간격');
  });
  it('warns when the end date has already passed', () => {
    setup({
      start: 'today',
      end: '2026-12-18',
      from: '09:00',
      to: '18:00',
      step: 30,
    });
    expect(screen.getByRole('status')).toHaveTextContent(/end date has passed/);
  });

  it('does not warn for an end date still ahead', () => {
    setup({
      start: 'today',
      end: '2026-12-31',
      from: '09:00',
      to: '18:00',
      step: 30,
    });
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('warns when the fixed span holds none of the chosen weekdays', () => {
    // Dec 26–27 2026 is a weekend; only weekdays are allowed.
    setup({
      start: '2026-12-26',
      end: '2026-12-27',
      weekdays: [1, 2, 3, 4, 5],
      from: '09:00',
      to: '18:00',
      step: 30,
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      /None of the chosen days/,
    );
  });
});
