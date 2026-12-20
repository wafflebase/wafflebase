import { useCallback, useMemo, useRef, useState } from 'react';
import type { FormDefinition, FormSlotCounts } from '@wafflebase/core/forms';
import { fetchPublicFormSlots } from '@/api/public-forms';
import type { FormRendererSlots } from '@/app/forms/renderer/form-renderer';
import { monthCells } from '../calendar-month';

/** Whether any question books slots against a capacity. */
function hasCapacity(definition: FormDefinition | undefined): boolean {
  return (
    !!definition &&
    definition.items.some(
      (item) =>
        item.kind === 'question' &&
        item.type === 'datetime' &&
        item.dateTime?.capacity !== undefined,
    )
  );
}

/** First and last day of `YYYY-MM`. */
function monthSpan(month: string): [string, string] {
  const cells = monthCells(month);
  return [`${month}-01`, cells[cells.length - 1] as string];
}

/**
 * Booking counts for the respondent page's capacity questions, loaded one
 * calendar month at a time as each question's calendar shows it (a month
 * is always within the endpoint's 31-day span). Counts only label slots;
 * the server decides each booking under its lock, so a failed load leaves
 * the month unlabeled rather than blocking the form. `refresh` reloads
 * every month seen so far, e.g. after a slot filled up under the
 * respondent. Returns no slots for a form without a capacity question.
 */
export function useSlotCounts(
  publicId: string,
  definition: FormDefinition | undefined,
): { slots: FormRendererSlots | undefined; refresh: () => void } {
  const enabled = hasCapacity(definition);
  /** Loaded counts by month, for the form they were loaded for. */
  const [loaded, setLoaded] = useState<{
    publicId: string;
    byMonth: Record<string, FormSlotCounts>;
  }>({ publicId, byMonth: {} });
  /** Months asked for so far, for `refresh`. */
  const seen = useRef(new Set<string>());
  /** The latest request per month; an older answer is dropped. */
  const latest = useRef(new Map<string, number>());
  const inFlight = useRef(new Set<string>());
  const seq = useRef(0);
  const loadingFor = useRef(publicId);

  const load = useCallback(
    (month: string, force: boolean) => {
      if (loadingFor.current !== publicId) {
        // Another form: nothing asked for the last one carries over.
        loadingFor.current = publicId;
        seen.current = new Set();
        latest.current = new Map();
        inFlight.current = new Set();
      }
      if (!force && inFlight.current.has(month)) return;
      seen.current.add(month);
      inFlight.current.add(month);
      const id = ++seq.current;
      latest.current.set(month, id);
      const [from, to] = monthSpan(month);
      const current = () => latest.current.get(month) === id;
      fetchPublicFormSlots(publicId, from, to).then(
        (counts) => {
          if (!current()) return;
          inFlight.current.delete(month);
          setLoaded((prev) => ({
            publicId,
            byMonth: {
              ...(prev.publicId === publicId ? prev.byMonth : {}),
              [month]: counts,
            },
          }));
        },
        () => {
          // Unlabeled until the next look at this month; never fatal. A
          // failed refresh drops what an earlier load said too: stale counts
          // could show a seat that is gone, and the server decides anyway.
          if (!current()) return;
          inFlight.current.delete(month);
          setLoaded((prev) => {
            if (prev.publicId !== publicId || !(month in prev.byMonth)) {
              return prev;
            }
            const byMonth = { ...prev.byMonth };
            delete byMonth[month];
            return { publicId, byMonth };
          });
        },
      );
    },
    [publicId],
  );

  const onMonth = useCallback((month: string) => load(month, false), [load]);
  const refresh = useCallback(() => {
    for (const month of seen.current) load(month, true);
  }, [load]);

  const slots = useMemo((): FormRendererSlots | undefined => {
    if (!enabled) return undefined;
    const byMonth = loaded.publicId === publicId ? loaded.byMonth : {};
    // Slot keys start with their date, so months never overlap.
    const counts: FormSlotCounts = {};
    for (const monthCounts of Object.values(byMonth)) {
      for (const [questionId, bySlot] of Object.entries(monthCounts)) {
        counts[questionId] = { ...counts[questionId], ...bySlot };
      }
    }
    return { counts, months: new Set(Object.keys(byMonth)), onMonth };
  }, [enabled, loaded, publicId, onMonth]);

  return { slots, refresh };
}
