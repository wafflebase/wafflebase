import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { FormDefinition } from '@wafflebase/core/forms';
import {
  FormSubmitService,
  MAX_SUBMIT_BYTES,
  SLOTS_LIMIT_PER_IP,
  SUBMIT_LIMIT_PER_IP,
  SubmitRateLimiter,
} from './form-submit.service';
import { MAX_SLOT_GROUPS } from './form-slots';

const PUBLIC_ID = 'pub-1';
const FORM = 'form-1';
const WS = 'ws-1';

function definition(
  settings: Partial<FormDefinition['settings']> = {},
): FormDefinition {
  return {
    title: 'Intake',
    description: '',
    items: [
      {
        id: 'q1',
        kind: 'question',
        type: 'short',
        title: 'Name',
        required: true,
      },
      {
        id: 'q2',
        kind: 'question',
        type: 'choice',
        title: 'Size',
        required: false,
        options: [{ id: 'm', label: 'M' }],
      },
    ],
    theme: { preset: 'maple' },
    settings: {
      audience: 'link',
      oneResponsePerMember: false,
      accepting: true,
      confirmationMessage: '',
      closedMessage: '',
      ...settings,
    },
  };
}

function publication(
  overrides: { audience?: string; accepting?: boolean; deletedAt?: Date } = {},
  settings: Partial<FormDefinition['settings']> = {},
) {
  const audience = overrides.audience ?? 'link';
  return {
    formId: FORM,
    publicId: PUBLIC_ID,
    version: 3,
    definition: definition({ audience: audience as 'link', ...settings }),
    audience,
    accepting: overrides.accepting ?? true,
    publishedAt: new Date(),
    lastSeq: 0,
    form: {
      deletedAt: overrides.deletedAt ?? null,
      workspaceId: WS,
      workspace: { name: 'Acme' },
    },
  };
}

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('dup', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

describe('FormSubmitService', () => {
  let prisma: {
    formPublication: { findUnique: jest.Mock };
    workspaceMember: { findUnique: jest.Mock };
    formRespondent: { findUnique: jest.Mock };
    formSlotBooking: { groupBy: jest.Mock };
    $transaction: jest.Mock;
  };
  let tx: {
    formPublication: { update: jest.Mock };
    formRespondent: { create: jest.Mock; createMany: jest.Mock };
    formSubmission: { create: jest.Mock };
    formSlotBooking: { groupBy: jest.Mock; createMany: jest.Mock };
  };
  let notifications: { createFormResponse: jest.Mock };
  let service: FormSubmitService;
  let lastSeq: number;

  beforeEach(() => {
    lastSeq = 0;
    tx = {
      formPublication: {
        update: jest.fn(() =>
          Promise.resolve({ lastSeq: ++lastSeq, accepting: true, version: 3 }),
        ),
      },
      formRespondent: {
        create: jest.fn().mockResolvedValue({}),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      formSubmission: { create: jest.fn().mockResolvedValue({}) },
      formSlotBooking: {
        groupBy: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma = {
      formPublication: {
        findUnique: jest.fn().mockResolvedValue(publication()),
      },
      workspaceMember: {
        findUnique: jest.fn().mockResolvedValue({ userId: 7 }),
      },
      formRespondent: { findUnique: jest.fn().mockResolvedValue(null) },
      formSlotBooking: { groupBy: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    notifications = {
      createFormResponse: jest.fn().mockResolvedValue({ created: 1 }),
    };
    service = new FormSubmitService(prisma as never, notifications as never);
  });

  describe('submit', () => {
    it('validates, allocates the next seq and stores normalized answers', async () => {
      await expect(
        service.submit(
          PUBLIC_ID,
          { answers: { q1: 'Ann', zz: 'x' } },
          undefined,
          '1.1.1.1',
        ),
      ).resolves.toEqual({ accepted: true, seq: 1 });
      await expect(
        service.submit(
          PUBLIC_ID,
          { answers: { q1: 'Bo' } },
          undefined,
          '1.1.1.1',
        ),
      ).resolves.toEqual({ accepted: true, seq: 2 });
      expect(tx.formPublication.update).toHaveBeenCalledWith({
        where: { formId: FORM },
        data: { lastSeq: { increment: 1 } },
        select: { lastSeq: true, accepting: true, version: true },
      });
      expect(tx.formSubmission.create).toHaveBeenNthCalledWith(1, {
        data: {
          formId: FORM,
          seq: 1,
          version: 3,
          // The unknown question id is dropped by validateFormAnswers.
          answers: { q1: 'Ann' },
          display: [{ questionId: 'q1', title: 'Name', value: 'Ann' }],
          respondentUserId: null,
        },
      });
      // A link form records no respondent, even for a signed-in caller.
      expect(tx.formRespondent.create).not.toHaveBeenCalled();
      expect(tx.formRespondent.createMany).not.toHaveBeenCalled();
    });

    it('freezes the display with option labels from the published version', async () => {
      await service.submit(
        PUBLIC_ID,
        { answers: { q2: 'm', q1: 'Ann' } },
        undefined,
        'ip',
      );
      const [arg] = tx.formSubmission.create.mock.calls[0] as [
        { data: { display: unknown } },
      ];
      // Question order, labels not ids.
      expect(arg.data.display).toEqual([
        { questionId: 'q1', title: 'Name', value: 'Ann' },
        { questionId: 'q2', title: 'Size', value: 'M' },
      ]);
    });

    it('answers 422 with per-question errors against the published definition', async () => {
      const err = await service
        .submit(PUBLIC_ID, { answers: { q2: 'nope' } }, undefined, 'ip')
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      expect((err as UnprocessableEntityException).getResponse()).toEqual({
        errors: { q1: 'required', q2: 'invalid-option' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    describe('datetime', () => {
      // 2026-03-02 23:30 UTC is 2026-03-03 08:30 in Asia/Seoul.
      const NOW = new Date('2026-03-02T23:30:00Z');

      beforeEach(() => {
        jest.useFakeTimers({
          now: NOW,
          doNotFake: ['nextTick', 'setImmediate'],
        });
        const pub = publication({}, { timeZone: 'Asia/Seoul' });
        pub.definition.items = [
          {
            id: 'q1',
            kind: 'question',
            type: 'datetime',
            title: 'When',
            required: true,
            dateTime: {
              start: 'today',
              end: '2026-03-10',
              from: '09:00',
              to: '18:00',
              step: 30,
            },
          },
        ];
        prisma.formPublication.findUnique.mockResolvedValue(pub);
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('accepts a slot inside the range, today in the form zone', async () => {
        await expect(
          service.submit(
            PUBLIC_ID,
            { answers: { q1: '2026-03-03 09:00' } },
            undefined,
            'ip',
          ),
        ).resolves.toEqual({ accepted: true, seq: 1 });
        const [arg] = tx.formSubmission.create.mock.calls[0] as [
          { data: { answers: unknown; display: unknown } },
        ];
        expect(arg.data.answers).toEqual({ q1: '2026-03-03 09:00' });
        expect(arg.data.display).toEqual([
          { questionId: 'q1', title: 'When', value: '2026-03-03 09:00' },
        ]);
      });

      it.each([
        // Still today in UTC, but yesterday in Asia/Seoul.
        ['a date before today in the form zone', '2026-03-02 10:00'],
        ['a date after end', '2026-03-11 10:00'],
        ['a time off the step', '2026-03-04 09:10'],
        ['a time at the exclusive end', '2026-03-04 18:00'],
      ])('answers 422 out-of-range for %s', async (_label, value) => {
        const err = await service
          .submit(PUBLIC_ID, { answers: { q1: value } }, undefined, 'ip')
          .catch((e: unknown) => e);
        expect(err).toBeInstanceOf(UnprocessableEntityException);
        expect((err as UnprocessableEntityException).getResponse()).toEqual({
          errors: { q1: 'out-of-range' },
        });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it('answers 422 invalid-value for a malformed answer', async () => {
        const err = await service
          .submit(
            PUBLIC_ID,
            { answers: { q1: '2026-03-04T09:00' } },
            undefined,
            'ip',
          )
          .catch((e: unknown) => e);
        expect((err as UnprocessableEntityException).getResponse()).toEqual({
          errors: { q1: 'invalid-value' },
        });
      });
    });

    describe('slot booking', () => {
      const NOW = new Date('2026-03-02T00:00:00Z');
      const SLOT = '2026-03-04 09:00';
      // Group rows as the one booking read returns them, for q1 at SLOT.
      const counts = (booked: number, waiting = 0) =>
        [
          booked && {
            questionId: 'q1',
            slot: SLOT,
            status: 'confirmed',
            _count: { _all: booked },
          },
          waiting && {
            questionId: 'q1',
            slot: SLOT,
            status: 'waitlisted',
            _count: { _all: waiting },
          },
        ].filter(Boolean);

      function slotted(dateTime: Record<string, unknown>) {
        const pub = publication();
        pub.definition.items = [
          {
            id: 'q1',
            kind: 'question',
            type: 'datetime',
            title: 'When',
            required: false,
            dateTime: { from: '09:00', to: '18:00', step: 30, ...dateTime },
          },
          {
            id: 'q2',
            kind: 'question',
            type: 'datetime',
            title: 'Also',
            required: false,
            dateTime: { from: '09:00', to: '18:00', step: 30 },
          },
        ];
        prisma.formPublication.findUnique.mockResolvedValue(pub);
      }
      const submitSlot = (answers: Record<string, string> = { q1: SLOT }) =>
        service.submit(PUBLIC_ID, { answers }, undefined, 'ip');

      beforeEach(() => {
        jest.useFakeTimers({
          now: NOW,
          doNotFake: ['nextTick', 'setImmediate'],
        });
      });
      afterEach(() => {
        jest.useRealTimers();
      });

      it('confirms a seat under capacity, after taking the row lock', async () => {
        slotted({ capacity: 2 });
        tx.formSlotBooking.groupBy.mockResolvedValue(counts(1));
        await expect(submitSlot({ q1: SLOT, q2: SLOT })).resolves.toEqual({
          accepted: true,
          seq: 1,
          bookings: { q1: { status: 'confirmed' } },
        });
        // One read covers every requested slot.
        expect(tx.formSlotBooking.groupBy).toHaveBeenCalledTimes(1);
        expect(tx.formSlotBooking.groupBy).toHaveBeenCalledWith({
          by: ['questionId', 'slot', 'status'],
          where: { formId: FORM, OR: [{ questionId: 'q1', slot: SLOT }] },
          _count: { _all: true },
        });
        // Counted under the publication row lock (taken by the seq bump).
        expect(
          tx.formPublication.update.mock.invocationCallOrder[0],
        ).toBeLessThan(tx.formSlotBooking.groupBy.mock.invocationCallOrder[0]);
        expect(tx.formSlotBooking.createMany).toHaveBeenCalledWith({
          data: [
            {
              formId: FORM,
              questionId: 'q1',
              slot: SLOT,
              submissionSeq: 1,
              status: 'confirmed',
            },
          ],
        });
        const [arg] = tx.formSubmission.create.mock.calls[0] as [
          { data: { display: unknown } },
        ];
        expect(arg.data.display).toEqual([
          { questionId: 'q1', title: 'When', value: SLOT },
          { questionId: 'q2', title: 'Also', value: SLOT },
        ]);
      });

      it('queues a full slot with a waitlist and freezes its position', async () => {
        slotted({ capacity: 2, waitlist: true });
        tx.formSlotBooking.groupBy.mockResolvedValue(counts(2, 1));
        await expect(submitSlot()).resolves.toMatchObject({
          bookings: { q1: { status: 'waitlisted', position: 2 } },
        });
        expect(tx.formSlotBooking.createMany).toHaveBeenCalledWith({
          data: [expect.objectContaining({ status: 'waitlisted' })],
        });
        const [arg] = tx.formSubmission.create.mock.calls[0] as [
          { data: { display: unknown } },
        ];
        expect(arg.data.display).toEqual([
          { questionId: 'q1', title: 'When', value: SLOT, waitlist: 2 },
        ]);
      });

      it('answers 409 slot-full for a full slot without a waitlist, storing nothing', async () => {
        slotted({ capacity: 2 });
        tx.formSlotBooking.groupBy.mockResolvedValue(counts(2));
        const err = await submitSlot().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ConflictException);
        expect((err as ConflictException).getResponse()).toMatchObject({
          code: 'slot-full',
          questionId: 'q1',
        });
        expect(tx.formSlotBooking.createMany).not.toHaveBeenCalled();
        expect(tx.formSubmission.create).not.toHaveBeenCalled();
      });

      it('refuses a booking when a publish landed before the lock', async () => {
        slotted({ capacity: 2 });
        // Loaded at version 3; version 4 committed before the row lock.
        tx.formPublication.update.mockResolvedValueOnce({
          lastSeq: 1,
          accepting: true,
          version: 4,
        });
        const err = await submitSlot().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ConflictException);
        expect((err as ConflictException).getResponse()).toMatchObject({
          code: 'form-updated',
          version: 4,
        });
        expect(tx.formSlotBooking.groupBy).not.toHaveBeenCalled();
        expect(tx.formSubmission.create).not.toHaveBeenCalled();
      });

      it('refuses a submit whose form gained a capacity before the lock', async () => {
        // Loaded with no capacity (nothing to book); a publish adds one.
        slotted({});
        tx.formPublication.update.mockResolvedValueOnce({
          lastSeq: 1,
          accepting: true,
          version: 4,
        });
        const err = await submitSlot().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ConflictException);
        expect((err as ConflictException).getResponse()).toMatchObject({
          code: 'form-updated',
          version: 4,
        });
        expect(tx.formSubmission.create).not.toHaveBeenCalled();
      });

      it('books nothing and returns no bookings without an answer or capacity', async () => {
        slotted({ capacity: 2 });
        await expect(submitSlot({ q2: SLOT })).resolves.toEqual({
          accepted: true,
          seq: 1,
        });
        expect(tx.formSlotBooking.groupBy).not.toHaveBeenCalled();
        expect(tx.formSlotBooking.createMany).not.toHaveBeenCalled();
      });
    });

    it('rejects malformed answers with 400', async () => {
      await expect(
        service.submit(PUBLIC_ID, { answers: { q1: 5 } }, undefined, 'ip'),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.submit(PUBLIC_ID, { answers: ['x'] }, undefined, 'ip'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('drops a honeypot submission behind a fake 202', async () => {
      await expect(
        service.submit(
          PUBLIC_ID,
          { answers: { q1: 'bot' }, website: 'http://spam' },
          undefined,
          'ip',
        ),
      ).resolves.toEqual({ accepted: true, seq: 0 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('notifies the author of an accepted response when notify is on', async () => {
      prisma.formPublication.findUnique.mockResolvedValue(
        publication({}, { notify: true }),
      );
      await expect(
        service.submit(PUBLIC_ID, { answers: { q1: 'Ann' } }, undefined, 'ip'),
      ).resolves.toEqual({ accepted: true, seq: 1 });
      expect(notifications.createFormResponse).toHaveBeenCalledWith({
        formId: FORM,
        seq: 1,
        respondentId: null,
      });
    });

    it('passes a members respondent as the actor', async () => {
      prisma.formPublication.findUnique.mockResolvedValue(
        publication({ audience: 'members' }, { notify: true }),
      );
      await service.submit(
        PUBLIC_ID,
        { answers: { q1: 'Ann' } },
        { id: 7 },
        'ip',
      );
      expect(notifications.createFormResponse).toHaveBeenCalledWith({
        formId: FORM,
        seq: 1,
        respondentId: 7,
      });
    });

    it('does not notify with notify off', async () => {
      await service.submit(
        PUBLIC_ID,
        { answers: { q1: 'Ann' } },
        undefined,
        'ip',
      );
      expect(notifications.createFormResponse).not.toHaveBeenCalled();
    });

    it('never notifies for a honeypot submission', async () => {
      prisma.formPublication.findUnique.mockResolvedValue(
        publication({}, { notify: true }),
      );
      await service.submit(
        PUBLIC_ID,
        { answers: { q1: 'bot' }, website: 'http://spam' },
        undefined,
        'ip',
      );
      expect(notifications.createFormResponse).not.toHaveBeenCalled();
    });

    it('accepts the response even when the notification fails', async () => {
      prisma.formPublication.findUnique.mockResolvedValue(
        publication({}, { notify: true }),
      );
      notifications.createFormResponse.mockRejectedValue(new Error('db down'));
      await expect(
        service.submit(PUBLIC_ID, { answers: { q1: 'Ann' } }, undefined, 'ip'),
      ).resolves.toEqual({ accepted: true, seq: 1 });
    });

    it('409s a stale version before validating, naming the current one', async () => {
      const err = await service
        // Answers that would fail validation: the version check comes first.
        .submit(PUBLIC_ID, { answers: {}, version: 2 }, undefined, 'ip')
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as ConflictException).getResponse()).toMatchObject({
        code: 'form-updated',
        version: 3,
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('accepts the current version, or none', async () => {
      await expect(
        service.submit(
          PUBLIC_ID,
          { answers: { q1: 'a' }, version: 3 },
          undefined,
          'ip',
        ),
      ).resolves.toMatchObject({ accepted: true });
      await expect(
        service.submit(PUBLIC_ID, { answers: { q1: 'a' } }, undefined, 'ip'),
      ).resolves.toMatchObject({ accepted: true });
      await expect(
        service.submit(
          PUBLIC_ID,
          { answers: { q1: 'a' }, version: 'x' },
          undefined,
          'ip',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('caps the payload size', async () => {
      const big = 'x'.repeat(MAX_SUBMIT_BYTES);
      await expect(
        service.submit(PUBLIC_ID, { answers: { q1: big } }, undefined, 'ip'),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);
      expect(prisma.formPublication.findUnique).not.toHaveBeenCalled();
    });

    it('404s an unknown or trashed form', async () => {
      prisma.formPublication.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.submit(PUBLIC_ID, { answers: { q1: 'a' } }, undefined, 'ip'),
      ).rejects.toBeInstanceOf(NotFoundException);
      prisma.formPublication.findUnique.mockResolvedValueOnce(
        publication({ deletedAt: new Date() }),
      );
      await expect(
        service.submit(PUBLIC_ID, { answers: { q1: 'a' } }, undefined, 'ip'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('409s a closed form, before and under the row lock', async () => {
      prisma.formPublication.findUnique.mockResolvedValueOnce(
        publication({ accepting: false }),
      );
      const before = await service
        .submit(PUBLIC_ID, { answers: { q1: 'a' } }, undefined, 'ip')
        .catch((e: unknown) => e);
      expect(before).toBeInstanceOf(ConflictException);
      expect((before as ConflictException).getResponse()).toMatchObject({
        code: 'closed',
      });

      // Closed by a publish that committed between the read and the insert.
      tx.formPublication.update.mockResolvedValueOnce({
        lastSeq: 1,
        accepting: false,
      });
      await expect(
        service.submit(PUBLIC_ID, { answers: { q1: 'a' } }, undefined, 'ip'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.formSubmission.create).not.toHaveBeenCalled();
    });

    it('rate-limits anonymous respondents per form and IP', async () => {
      const send = (ip: string) =>
        service.submit(PUBLIC_ID, { answers: { q1: 'a' } }, undefined, ip);
      // One IP is often a whole office behind NAT, so it gets the larger
      // anonymous allowance rather than the per-member one.
      for (let i = 0; i < SUBMIT_LIMIT_PER_IP; i++) await send('1.1.1.1');
      const err = await send('1.1.1.1').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(429);
      // Another respondent is unaffected.
      await expect(send('2.2.2.2')).resolves.toMatchObject({ accepted: true });
    });

    describe('members audience', () => {
      beforeEach(() => {
        prisma.formPublication.findUnique.mockResolvedValue(
          publication({ audience: 'members' }),
        );
      });

      it('401s without a session', async () => {
        const err = await service
          .submit(PUBLIC_ID, { answers: { q1: 'a' } }, undefined, 'ip')
          .catch((e: unknown) => e);
        expect(err).toBeInstanceOf(UnauthorizedException);
        expect((err as UnauthorizedException).getResponse()).toMatchObject({
          code: 'sign-in-required',
        });
      });

      it('404s a signed-in non-member', async () => {
        prisma.workspaceMember.findUnique.mockResolvedValueOnce(null);
        await expect(
          service.submit(PUBLIC_ID, { answers: { q1: 'a' } }, { id: 9 }, 'ip'),
        ).rejects.toBeInstanceOf(NotFoundException);
      });

      it('records the member and the respondent id', async () => {
        await service.submit(
          PUBLIC_ID,
          { answers: { q1: 'a' } },
          { id: 7 },
          'ip',
        );
        expect(tx.formRespondent.createMany).toHaveBeenCalledWith({
          data: [{ formId: FORM, userId: 7 }],
          skipDuplicates: true,
        });
        const [arg] = tx.formSubmission.create.mock.calls[0] as [
          { data: { respondentUserId: number | null } },
        ];
        expect(arg.data.respondentUserId).toBe(7);
      });

      it('409s a second response when one response per member is on', async () => {
        prisma.formPublication.findUnique.mockResolvedValue(
          publication({ audience: 'members' }, { oneResponsePerMember: true }),
        );
        await service.submit(
          PUBLIC_ID,
          { answers: { q1: 'a' } },
          { id: 7 },
          'ip',
        );
        expect(tx.formRespondent.create).toHaveBeenCalledWith({
          data: { formId: FORM, userId: 7 },
        });

        tx.formRespondent.create.mockRejectedValueOnce(uniqueViolation());
        const err = await service
          .submit(PUBLIC_ID, { answers: { q1: 'b' } }, { id: 7 }, 'ip')
          .catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ConflictException);
        expect((err as ConflictException).getResponse()).toMatchObject({
          code: 'already-responded',
        });
        expect(tx.formSubmission.create).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('view', () => {
    it('serves the published snapshot with the workspace name', async () => {
      await expect(service.view(PUBLIC_ID, undefined)).resolves.toEqual({
        publicId: PUBLIC_ID,
        version: 3,
        workspaceName: 'Acme',
        definition: definition(),
        accepting: true,
        alreadyResponded: false,
      });
    });

    it('reports alreadyResponded for a member when one response is enforced', async () => {
      prisma.formPublication.findUnique.mockResolvedValue(
        publication({ audience: 'members' }, { oneResponsePerMember: true }),
      );
      prisma.formRespondent.findUnique.mockResolvedValueOnce({ userId: 7 });
      await expect(service.view(PUBLIC_ID, { id: 7 })).resolves.toMatchObject({
        alreadyResponded: true,
      });
      await expect(service.view(PUBLIC_ID, undefined)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  describe('slots', () => {
    beforeEach(() => {
      const pub = publication();
      pub.definition.items = [
        {
          id: 'q1',
          kind: 'question',
          type: 'datetime',
          title: 'When',
          required: false,
          dateTime: { from: '09:00', to: '18:00', step: 30, capacity: 2 },
        },
        {
          id: 'q2',
          kind: 'question',
          type: 'datetime',
          title: 'Free',
          required: false,
          dateTime: { from: '09:00', to: '18:00', step: 30 },
        },
      ];
      prisma.formPublication.findUnique.mockResolvedValue(pub);
    });

    it('groups counts of capacity questions within the window', async () => {
      prisma.formSlotBooking.groupBy.mockResolvedValue([
        {
          questionId: 'q1',
          slot: '2026-03-04 09:00',
          status: 'confirmed',
          _count: { _all: 2 },
        },
        {
          questionId: 'q1',
          slot: '2026-03-04 09:00',
          status: 'waitlisted',
          _count: { _all: 3 },
        },
        {
          questionId: 'q1',
          slot: '2026-03-05 10:30',
          status: 'confirmed',
          _count: { _all: 1 },
        },
      ]);
      await expect(
        service.slots(PUBLIC_ID, undefined, '2026-03-01', '2026-03-31'),
      ).resolves.toEqual({
        q1: {
          '2026-03-04 09:00': { booked: 2, waiting: 3 },
          '2026-03-05 10:30': { booked: 1, waiting: 0 },
        },
      });
      expect(prisma.formSlotBooking.groupBy).toHaveBeenCalledWith({
        by: ['questionId', 'slot', 'status'],
        where: {
          formId: FORM,
          questionId: { in: ['q1'] },
          slot: { gte: '2026-03-01', lt: '2026-03-31 24:00' },
        },
        _count: { _all: true },
        orderBy: [{ questionId: 'asc' }, { slot: 'asc' }],
        take: MAX_SLOT_GROUPS + 1,
      });
    });

    it('keeps question ids like __proto__ as ordinary keys', async () => {
      const pub = publication();
      pub.definition.items = [
        {
          id: '__proto__',
          kind: 'question',
          type: 'datetime',
          title: 'When',
          required: false,
          dateTime: { from: '09:00', to: '18:00', step: 30, capacity: 2 },
        },
      ];
      prisma.formPublication.findUnique.mockResolvedValue(pub);
      prisma.formSlotBooking.groupBy.mockResolvedValue([
        {
          questionId: '__proto__',
          slot: '2026-03-04 09:00',
          status: 'confirmed',
          _count: { _all: 1 },
        },
      ]);
      const counts = await service.slots(
        PUBLIC_ID,
        undefined,
        '2026-03-01',
        '2026-03-31',
      );
      expect(Object.hasOwn(counts, '__proto__')).toBe(true);
      expect(JSON.stringify(counts)).toBe(
        '{"__proto__":{"2026-03-04 09:00":{"booked":1,"waiting":0}}}',
      );
      expect(
        ({} as Record<string, unknown>)['2026-03-04 09:00'],
      ).toBeUndefined();
    });

    it('refuses a window with more groups than it may return', async () => {
      const pub = publication();
      pub.definition.items = [
        {
          id: 'q1',
          kind: 'question',
          type: 'datetime',
          title: 'When',
          required: false,
          dateTime: { from: '09:00', to: '18:00', step: 30, capacity: 2 },
        },
      ];
      prisma.formPublication.findUnique.mockResolvedValue(pub);
      prisma.formSlotBooking.groupBy.mockResolvedValue(
        Array.from({ length: MAX_SLOT_GROUPS + 1 }, (_, i) => ({
          questionId: 'q1',
          slot: `s${i}`,
          status: 'confirmed',
          _count: { _all: 1 },
        })),
      );
      await expect(
        service.slots(PUBLIC_ID, undefined, '2026-03-01', '2026-03-31'),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('answers a closed form too', async () => {
      const pub = publication({ accepting: false });
      prisma.formPublication.findUnique.mockResolvedValue(pub);
      // No capacity question: nothing to read.
      await expect(
        service.slots(PUBLIC_ID, undefined, '2026-03-01', '2026-03-01'),
      ).resolves.toEqual({});
      expect(prisma.formSlotBooking.groupBy).not.toHaveBeenCalled();
    });

    it.each([
      ['a missing from', undefined, '2026-03-01'],
      ['an unreal to', '2026-03-01', '2026-02-30'],
      ['to before from', '2026-03-02', '2026-03-01'],
      ['a window over 31 days', '2026-03-01', '2026-04-01'],
    ])('answers 400 for %s', async (_label, from, to) => {
      await expect(
        service.slots(PUBLIC_ID, undefined, from, to),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts a 31-day window', async () => {
      await expect(
        service.slots(PUBLIC_ID, undefined, '2026-03-01', '2026-03-31'),
      ).resolves.toEqual({});
    });

    it("limits how often one IP reads a form's counts", async () => {
      for (let i = 0; i < SLOTS_LIMIT_PER_IP; i++) {
        await service.slots(
          PUBLIC_ID,
          undefined,
          '2026-03-01',
          '2026-03-02',
          '1.2.3.4',
        );
      }
      await expect(
        service.slots(
          PUBLIC_ID,
          undefined,
          '2026-03-01',
          '2026-03-02',
          '1.2.3.4',
        ),
      ).rejects.toMatchObject({ status: 429 });
      // Another IP is not affected.
      await expect(
        service.slots(
          PUBLIC_ID,
          undefined,
          '2026-03-01',
          '2026-03-02',
          '5.6.7.8',
        ),
      ).resolves.toEqual({});
    });

    it('gates a members form like the view', async () => {
      prisma.formPublication.findUnique.mockResolvedValue(
        publication({ audience: 'members' }),
      );
      await expect(
        service.slots(PUBLIC_ID, undefined, '2026-03-01', '2026-03-02'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      prisma.workspaceMember.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.slots(PUBLIC_ID, { id: 9 }, '2026-03-01', '2026-03-02'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});

describe('SubmitRateLimiter', () => {
  it('slides its window', () => {
    let now = 0;
    const limiter = new SubmitRateLimiter(2, 1_000, () => now);
    expect(limiter.take('k')).toBe(true);
    expect(limiter.take('k')).toBe(true);
    expect(limiter.take('k')).toBe(false);
    now = 1_001;
    expect(limiter.take('k')).toBe(true);
  });

  it('honors a per-call limit', () => {
    const limiter = new SubmitRateLimiter(1, 1_000, () => 0);
    expect(limiter.take('k', 2)).toBe(true);
    expect(limiter.take('k', 2)).toBe(true);
    expect(limiter.take('k', 2)).toBe(false);
  });
});
