import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  createFormDefinition,
  type FormDefinition,
  type FormSlotCounts,
} from '@wafflebase/core/forms';
import { fetchPublicFormSlots } from '@/api/public-forms';
import { useSlotCounts } from './use-slot-counts';

vi.mock('@/api/public-forms', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/public-forms')>()),
  fetchPublicFormSlots: vi.fn(),
}));

const slotsMock = vi.mocked(fetchPublicFormSlots);

function definition(capacity: number | undefined): FormDefinition {
  const form = createFormDefinition('Booking');
  form.items = [
    {
      id: 'q-when',
      kind: 'question',
      type: 'datetime',
      title: 'When',
      required: true,
      dateTime: { from: '09:00', to: '11:00', step: 60, capacity },
    },
  ];
  return form;
}

const booked = definition(2);

/** Counts with `n` bookings on the first slot of `date`. */
function counts(date: string, n: number): FormSlotCounts {
  return { 'q-when': { [`${date} 09:00`]: { booked: n, waiting: 0 } } };
}

/** A promise the test settles by hand, to order responses. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function render(publicId: string, form: FormDefinition = booked) {
  return renderHook(({ id, def }) => useSlotCounts(id, def), {
    initialProps: { id: publicId, def: form as FormDefinition | undefined },
  });
}

afterEach(() => {
  slotsMock.mockReset();
});

describe('useSlotCounts', () => {
  it('keeps the newer answer when an older request for the month lands last', async () => {
    const first = deferred<FormSlotCounts>();
    const second = deferred<FormSlotCounts>();
    slotsMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = render('pub1');

    act(() => result.current.slots!.onMonth('2026-12'));
    act(() => result.current.refresh());
    expect(slotsMock).toHaveBeenCalledTimes(2);

    await act(async () => second.resolve(counts('2026-12-21', 2)));
    await act(async () => first.resolve(counts('2026-12-21', 1)));

    expect(result.current.slots!.counts).toEqual(counts('2026-12-21', 2));
    expect(result.current.slots!.months).toEqual(new Set(['2026-12']));
  });

  it('asks once for a month while its request is in flight', async () => {
    const pending = deferred<FormSlotCounts>();
    slotsMock.mockReturnValue(pending.promise);
    const { result } = render('pub1');

    act(() => result.current.slots!.onMonth('2026-12'));
    act(() => result.current.slots!.onMonth('2026-12'));
    expect(slotsMock).toHaveBeenCalledTimes(1);
    expect(slotsMock).toHaveBeenCalledWith('pub1', '2026-12-01', '2026-12-31');

    await act(async () => pending.resolve(counts('2026-12-21', 1)));
    // Settled: a later look asks again.
    act(() => result.current.slots!.onMonth('2026-12'));
    expect(slotsMock).toHaveBeenCalledTimes(2);
  });

  it('drops the old form’s counts and late answers when the form changes', async () => {
    const oldLate = deferred<FormSlotCounts>();
    slotsMock
      .mockResolvedValueOnce(counts('2026-12-21', 1))
      .mockReturnValueOnce(oldLate.promise);
    const { result, rerender } = render('pub1');

    await act(async () => result.current.slots!.onMonth('2026-12'));
    expect(result.current.slots!.counts).toEqual(counts('2026-12-21', 1));
    act(() => result.current.slots!.onMonth('2027-01'));

    rerender({ id: 'pub2', def: booked });
    expect(result.current.slots!.counts).toEqual({});
    expect(result.current.slots!.months.size).toBe(0);

    // The new form's first look also forgets the old in-flight month.
    slotsMock.mockResolvedValueOnce(counts('2027-01-04', 3));
    await act(async () => result.current.slots!.onMonth('2027-01'));
    expect(slotsMock).toHaveBeenLastCalledWith('pub2', '2027-01-01', '2027-01-31');

    await act(async () => oldLate.resolve(counts('2027-01-04', 9)));
    expect(result.current.slots!.counts).toEqual(counts('2027-01-04', 3));
    expect(result.current.slots!.months).toEqual(new Set(['2027-01']));

    // refresh reloads only the new form's months.
    slotsMock.mockClear();
    slotsMock.mockResolvedValue(counts('2027-01-04', 3));
    await act(async () => result.current.refresh());
    expect(slotsMock.mock.calls).toEqual([['pub2', '2027-01-01', '2027-01-31']]);
  });

  it('merges months and refreshes every month seen', async () => {
    slotsMock
      .mockResolvedValueOnce(counts('2026-12-21', 1))
      .mockResolvedValueOnce(counts('2027-01-04', 2));
    const { result } = render('pub1');

    await act(async () => result.current.slots!.onMonth('2026-12'));
    await act(async () => result.current.slots!.onMonth('2027-01'));
    expect(result.current.slots!.counts).toEqual({
      'q-when': {
        '2026-12-21 09:00': { booked: 1, waiting: 0 },
        '2027-01-04 09:00': { booked: 2, waiting: 0 },
      },
    });
    expect(result.current.slots!.months).toEqual(new Set(['2026-12', '2027-01']));

    slotsMock.mockClear();
    slotsMock
      .mockResolvedValueOnce(counts('2026-12-21', 2))
      .mockResolvedValueOnce(counts('2027-01-04', 3));
    await act(async () => result.current.refresh());
    expect(slotsMock.mock.calls).toEqual([
      ['pub1', '2026-12-01', '2026-12-31'],
      ['pub1', '2027-01-01', '2027-01-31'],
    ]);
    expect(result.current.slots!.counts).toEqual({
      'q-when': {
        '2026-12-21 09:00': { booked: 2, waiting: 0 },
        '2027-01-04 09:00': { booked: 3, waiting: 0 },
      },
    });
  });

  it('fetches nothing for a form without a capacity question', () => {
    const { result } = render('pub1', definition(undefined));
    expect(result.current.slots).toBeUndefined();
    act(() => result.current.refresh());
    expect(slotsMock).not.toHaveBeenCalled();

    const none = renderHook(() => useSlotCounts('pub1', undefined));
    expect(none.result.current.slots).toBeUndefined();
  });

  it('forgets a month whose refresh fails instead of keeping stale counts', async () => {
    slotsMock
      .mockResolvedValueOnce(counts('2026-12-21', 1))
      .mockRejectedValueOnce(new Error('too-many-slots'));
    const { result } = render('pub1');

    await act(async () => result.current.slots!.onMonth('2026-12'));
    expect(result.current.slots!.months).toEqual(new Set(['2026-12']));

    await act(async () => result.current.refresh());
    expect(result.current.slots!.months).toEqual(new Set());
    expect(result.current.slots!.counts).toEqual({});
  });

  it('leaves a failed month unlabeled without touching the others', async () => {
    slotsMock
      .mockResolvedValueOnce(counts('2026-12-21', 1))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { result } = render('pub1');

    await act(async () => result.current.slots!.onMonth('2026-12'));
    await act(async () => result.current.slots!.onMonth('2027-01'));
    expect(result.current.slots!.counts).toEqual(counts('2026-12-21', 1));
    expect(result.current.slots!.months).toEqual(new Set(['2026-12']));

    // The failure cleared the in-flight gate, so the next look retries.
    slotsMock.mockResolvedValueOnce(counts('2027-01-04', 2));
    await act(async () => result.current.slots!.onMonth('2027-01'));
    expect(result.current.slots!.months).toEqual(new Set(['2026-12', '2027-01']));
  });
});
