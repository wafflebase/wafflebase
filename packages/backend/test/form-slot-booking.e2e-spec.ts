import { ConflictException } from '@nestjs/common';
import type { FormDefinition } from '@wafflebase/core/forms';
import { PrismaService } from 'src/database/prisma.service';
import { FormSubmitService } from 'src/form/form-submit.service';
import type { NotificationService } from 'src/notification/notification.service';
import {
  createUserFactory,
  createWorkspace,
  describeDb,
  setIntegrationEnvDefaults,
} from './helpers/integration-helpers';

/**
 * Slot seats are decided under the publication's row lock inside the submit
 * transaction. Two submit services on separate connection pools — standing in
 * for two replicas — race for one slot's last seat; exactly one wins. Writes
 * only its own workspace's rows and deletes them.
 */
describeDb('FormSubmitService slot booking', () => {
  const SLOT = '2030-01-07 09:00';

  function definition(waitlist: boolean): FormDefinition {
    return {
      title: 'Slots',
      description: '',
      items: [
        {
          id: 'qwhen',
          kind: 'question',
          type: 'datetime',
          title: 'When',
          required: true,
          dateTime: {
            from: '09:00',
            to: '12:00',
            step: 60,
            capacity: 1,
            ...(waitlist && { waitlist: true }),
          },
        },
      ],
      theme: { preset: 'maple' },
      settings: {
        audience: 'link',
        oneResponsePerMember: false,
        accepting: true,
        confirmationMessage: '',
        closedMessage: '',
      },
    };
  }

  const notifications = {
    createFormResponse: () => Promise.resolve({ created: 0 }),
  } as unknown as NotificationService;

  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let serviceA: FormSubmitService;
  let serviceB: FormSubmitService;
  let workspaceId: string;
  let userId: number;

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    prismaA = new PrismaService();
    prismaB = new PrismaService();
    await Promise.all([prismaA.$connect(), prismaB.$connect()]);
    serviceA = new FormSubmitService(prismaA, notifications);
    serviceB = new FormSubmitService(prismaB, notifications);
    const user = await createUserFactory(prismaA, `slot-${Date.now()}`)();
    userId = user.id;
    workspaceId = (await createWorkspace(prismaA, user.id, 'slot')).id;
  });

  afterAll(async () => {
    if (workspaceId) {
      // Cascades the documents, and through them the form tables.
      await prismaA.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userId) await prismaA.user.deleteMany({ where: { id: userId } });
    await Promise.all([prismaA?.$disconnect(), prismaB?.$disconnect()]);
  });

  async function publish(waitlist: boolean): Promise<string> {
    const form = await prismaA.document.create({
      data: { title: 'Slots', type: 'form', workspaceId, authorID: userId },
    });
    const publication = await prismaA.formPublication.create({
      data: {
        formId: form.id,
        version: 1,
        definition: definition(waitlist),
        audience: 'link',
        accepting: true,
        publishedAt: new Date(),
      },
    });
    return publication.publicId;
  }

  const submit = (service: FormSubmitService, publicId: string, ip: string) =>
    service.submit(publicId, { answers: { qwhen: SLOT } }, undefined, ip);

  it('gives the last seat to exactly one of two racing submits', async () => {
    const publicId = await publish(false);
    const results = await Promise.allSettled([
      submit(serviceA, publicId, '10.0.0.1'),
      submit(serviceB, publicId, '10.0.0.2'),
    ]);
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r) => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect((won[0] as PromiseFulfilledResult<unknown>).value).toMatchObject({
      accepted: true,
      bookings: { qwhen: { status: 'confirmed' } },
    });
    const reason = (lost[0] as PromiseRejectedResult).reason as unknown;
    expect(reason).toBeInstanceOf(ConflictException);
    expect((reason as ConflictException).getResponse()).toMatchObject({
      code: 'slot-full',
      questionId: 'qwhen',
    });

    // The loser stored nothing: one submission, one booking, seq not burned.
    const { formId } = await prismaA.formPublication.findUniqueOrThrow({
      where: { publicId },
    });
    expect(await prismaA.formSubmission.count({ where: { formId } })).toBe(1);
    expect(await prismaA.formSlotBooking.count({ where: { formId } })).toBe(1);
    await expect(
      serviceA.slots(publicId, undefined, '2030-01-07', '2030-01-07'),
    ).resolves.toEqual({ qwhen: { [SLOT]: { booked: 1, waiting: 0 } } });
  });

  it('queues racing submits on a full slot with gapless positions', async () => {
    const publicId = await publish(true);
    await submit(serviceA, publicId, '10.0.1.1');
    const results = await Promise.all([
      submit(serviceA, publicId, '10.0.1.2'),
      submit(serviceB, publicId, '10.0.1.3'),
      submit(serviceA, publicId, '10.0.1.4'),
      submit(serviceB, publicId, '10.0.1.5'),
    ]);
    const positions = results
      .map((r) => {
        const booking = r.bookings?.qwhen;
        return booking?.status === 'waitlisted' ? booking.position : null;
      })
      .sort();
    expect(positions).toEqual([1, 2, 3, 4]);
    await expect(
      serviceB.slots(publicId, undefined, '2030-01-01', '2030-01-31'),
    ).resolves.toEqual({ qwhen: { [SLOT]: { booked: 1, waiting: 4 } } });
  });
});
