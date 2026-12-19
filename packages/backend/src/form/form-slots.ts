import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  FormAnswers,
  FormBooking,
  FormDateTimeRange,
  FormDefinition,
  FormSlotCount,
  FormSlotCounts,
} from '@wafflebase/core/forms';
import {
  formQuestions,
  isFormDate,
  slotAvailability,
} from '@wafflebase/core/forms';

/**
 * First-come slot booking on `datetime` questions with a `capacity`
 * (docs/design/forms/forms.md § Slot booking). A seat is a `FormSlotBooking`
 * row, decided inside the submit transaction.
 */

/** Widest `from`..`to` window the public slot-count read accepts, in days. */
export const MAX_SLOT_WINDOW_DAYS = 31;
/**
 * The most slot groups one count read returns. Publish allows at most
 * `MAX_CAPACITY_QUESTIONS` capacity questions and the window one month, so
 * real forms stay far below it; the cap only bounds a pathological one.
 */
export const MAX_SLOT_GROUPS = 20_000;

type BookingStatus = FormBooking['status'];

/** One answered capacity question of a submission. */
export type SlotRequest = {
  questionId: string;
  slot: string;
  range: FormDateTimeRange;
};

/** The capacity-limited `datetime` questions of `definition`, by id. */
export function capacityRanges(
  definition: FormDefinition,
): Map<string, FormDateTimeRange> {
  const ranges = new Map<string, FormDateTimeRange>();
  for (const question of formQuestions(definition)) {
    if (question.type === 'datetime' && question.dateTime?.capacity) {
      ranges.set(question.id, question.dateTime);
    }
  }
  return ranges;
}

/** The validated answers that take a seat, in question order. */
export function slotRequests(
  definition: FormDefinition,
  answers: FormAnswers,
): SlotRequest[] {
  const requests: SlotRequest[] = [];
  for (const [questionId, range] of capacityRanges(definition)) {
    const slot = answers[questionId];
    if (typeof slot === 'string' && slot !== '') {
      requests.push({ questionId, slot, range });
    }
  }
  return requests;
}

/**
 * Seats every request for submission `seq`, or throws 409 `slot-full` for
 * the first full slot without a waitlist — rolling back the whole
 * submission with the caller's transaction.
 *
 * Must run inside the submit transaction after it took the publication's row
 * lock: that lock serializes every submission of the form, so the count read
 * here and the row written after it cannot interleave with another
 * respondent's, and the last seat goes to exactly one of them. (READ
 * COMMITTED reads each statement against the latest commit, so the count
 * sees every booking committed before the lock was granted.)
 */
export async function bookSlots(
  tx: Prisma.TransactionClient,
  formId: string,
  seq: number,
  requests: SlotRequest[],
): Promise<Record<string, FormBooking>> {
  const bookings: Record<string, FormBooking> = {};
  const rows: Prisma.FormSlotBookingCreateManyInput[] = [];
  if (requests.length === 0) return bookings;
  // One read for every requested slot, so the work under the row lock does
  // not grow with the number of capacity questions answered.
  const grouped = await tx.formSlotBooking.groupBy({
    by: ['questionId', 'slot', 'status'],
    where: {
      formId,
      OR: requests.map(({ questionId, slot }) => ({ questionId, slot })),
    },
    _count: { _all: true },
  });
  const counts = new Map<string, FormSlotCount>();
  for (const g of grouped) {
    const key = `${g.questionId}|${g.slot}`;
    const count = counts.get(key) ?? { booked: 0, waiting: 0 };
    addCount(count, g.status, g._count._all);
    counts.set(key, count);
  }
  for (const { questionId, slot, range } of requests) {
    const count = counts.get(`${questionId}|${slot}`);
    const availability = slotAvailability(range, count);
    let booking: FormBooking;
    if (availability.state === 'waitlist') {
      booking = { status: 'waitlisted', position: availability.waiting + 1 };
    } else if (availability.state === 'full') {
      throw slotFull(questionId);
    } else {
      booking = { status: 'confirmed' };
    }
    bookings[questionId] = booking;
    rows.push({
      formId,
      questionId,
      slot,
      submissionSeq: seq,
      status: booking.status,
    });
  }
  if (rows.length > 0) await tx.formSlotBooking.createMany({ data: rows });
  return bookings;
}

function addCount(count: FormSlotCount, status: string, n: number): void {
  if ((status as BookingStatus) === 'waitlisted') count.waiting += n;
  else count.booked += n;
}

export function slotFull(questionId: string): ConflictException {
  return new ConflictException({
    code: 'slot-full',
    message: 'That time is fully booked; choose another',
    questionId,
  });
}

/**
 * `from` and `to` of the slot-count read: real `YYYY-MM-DD` dates, in
 * order, at most {@link MAX_SLOT_WINDOW_DAYS} days apart inclusive. 400
 * otherwise.
 */
export function parseSlotWindow(
  from: unknown,
  to: unknown,
): { from: string; to: string } {
  if (typeof from !== 'string' || !isFormDate(from)) {
    throw new BadRequestException("'from' must be a YYYY-MM-DD date");
  }
  if (typeof to !== 'string' || !isFormDate(to)) {
    throw new BadRequestException("'to' must be a YYYY-MM-DD date");
  }
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (days < 1) throw new BadRequestException("'to' must not be before 'from'");
  if (days > MAX_SLOT_WINDOW_DAYS) {
    throw new BadRequestException(
      `The window may span at most ${MAX_SLOT_WINDOW_DAYS} days`,
    );
  }
  return { from, to };
}

/**
 * Booking counts for `definition`'s capacity questions on slots dated
 * `from`..`to`, both inclusive. Slot answers sort as text, so the window is
 * a string range: every slot on `to` is before `<to> 24:00`.
 */
export async function countSlots(
  prisma: Pick<Prisma.TransactionClient, 'formSlotBooking'>,
  formId: string,
  definition: FormDefinition,
  window: { from: string; to: string },
): Promise<FormSlotCounts> {
  const questionIds = [...capacityRanges(definition).keys()];
  // No prototype: question ids and slots are author and respondent text,
  // and `__proto__` or `constructor` must stay ordinary keys.
  const counts: FormSlotCounts = Object.create(null) as FormSlotCounts;
  if (questionIds.length === 0) return counts;
  const grouped = await prisma.formSlotBooking.groupBy({
    by: ['questionId', 'slot', 'status'],
    where: {
      formId,
      questionId: { in: questionIds },
      slot: { gte: window.from, lt: `${window.to} 24:00` },
    },
    _count: { _all: true },
    orderBy: [{ questionId: 'asc' }, { slot: 'asc' }],
    take: MAX_SLOT_GROUPS + 1,
  });
  // Never hand back a partial month as if it were whole: the page would
  // read the missing slots as free. Refuse instead; it then leaves the
  // month unlabeled and the submit-time check still decides.
  if (grouped.length > MAX_SLOT_GROUPS) {
    throw new UnprocessableEntityException({
      code: 'too-many-slots',
      message: 'Too many booked slots in this window; ask for fewer days',
    });
  }
  for (const g of grouped) {
    if (!Object.hasOwn(counts, g.questionId)) {
      counts[g.questionId] = Object.create(null) as Record<
        string,
        FormSlotCount
      >;
    }
    const bySlot = counts[g.questionId];
    const count = (bySlot[g.slot] ??= { booked: 0, waiting: 0 });
    addCount(count, g.status, g._count._all);
  }
  return counts;
}
