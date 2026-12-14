import {
  ForbiddenException,
  HttpException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  CHANGE_EVENTS_PER_ACTOR_PER_MINUTE,
  YorkieEventController,
} from './yorkie-event.controller';
import { DocumentService } from './document.service';
import { TemplateReviewSyncService } from '../template/template-review-sync.service';
import { WebhookEventService } from '../webhook/webhook-event.service';
import { NotificationService } from '../notification/notification.service';
import { NotificationHub } from '../notification/notification-hub';
import { PushService } from '../push/push.service';
import { PrismaService } from '../database/prisma.service';

/** A delivered change event, as Yorkie sends it (contract §5). */
function changeEvent(
  over: {
    key?: string;
    subject?: string | null;
    type?: string;
    payload?: unknown;
  } = {},
) {
  const attributes: Record<string, unknown> = {
    key: over.key ?? 'doc-abc',
    issuedAt: '2026-12-14T10:00:00Z',
    id: 'doc-abc:0123abcd:7:0',
    serverSeq: 123,
    clientSeq: 7,
    actor: '0123abcd',
    event: {
      type: over.type ?? 'comment.mention',
      payload:
        'payload' in over
          ? over.payload
          : {
              threadId: 'thread-1',
              commentId: 'comment-1',
              recipientUserIds: [2, 3],
              preview: 'hello @bob',
            },
    },
  };
  if (over.subject !== null) {
    attributes.subject = over.subject ?? 'user:42';
  }
  return { type: 'DocumentChangeEvent', attributes } as never;
}

describe('YorkieEventController', () => {
  let touchUpdatedAt: jest.Mock;
  let onDocumentChanged: jest.Mock;
  let noteContentChange: jest.Mock;
  let webhooks: { enabled: boolean; noteContentChange: jest.Mock };
  let createFromComment: jest.Mock;
  let controller: YorkieEventController;

  beforeEach(() => {
    touchUpdatedAt = jest.fn().mockResolvedValue(1);
    onDocumentChanged = jest.fn().mockResolvedValue(undefined);
    noteContentChange = jest.fn().mockResolvedValue(undefined);
    webhooks = { enabled: true, noteContentChange };
    createFromComment = jest.fn().mockResolvedValue({ created: 1 });
    controller = new YorkieEventController(
      { touchUpdatedAt } as unknown as DocumentService,
      { onDocumentChanged } as unknown as TemplateReviewSyncService,
      webhooks as unknown as WebhookEventService,
      { createFromComment } as unknown as NotificationService,
    );
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('webhook content_updated intake', () => {
    it('opens the coalescing window with the same instant', async () => {
      await controller.handleEvent({
        type: 'DocumentRootChanged',
        attributes: { key: 'doc-abc', issuedAt: '2020-01-01T00:00:00.000Z' },
      });
      expect(noteContentChange).toHaveBeenCalledWith(
        'abc',
        new Date('2020-01-01T00:00:00.000Z'),
      );
    });

    it('is skipped entirely while webhooks are disabled', async () => {
      webhooks.enabled = false;
      await controller.handleEvent({
        type: 'DocumentRootChanged',
        attributes: { key: 'doc-abc' },
      });
      expect(noteContentChange).not.toHaveBeenCalled();
      expect(touchUpdatedAt).toHaveBeenCalled();
    });

    it('still answers ok when the intake throws', async () => {
      noteContentChange.mockRejectedValue(new Error('db down'));
      await expect(
        controller.handleEvent({
          type: 'DocumentRootChanged',
          attributes: { key: 'doc-abc' },
        }),
      ).resolves.toEqual({ ok: true });
    });

    it('ignores events that are not root changes', async () => {
      await controller.handleEvent({ type: 'DocumentWatched' });
      expect(noteContentChange).not.toHaveBeenCalled();
    });
  });

  it('tells the template sync about the edit, with the same instant', async () => {
    await controller.handleEvent({
      type: 'DocumentRootChanged',
      attributes: { key: 'sheet-abc', issuedAt: '2020-01-01T00:00:00.000Z' },
    });
    expect(onDocumentChanged).toHaveBeenCalledWith(
      'abc',
      new Date('2020-01-01T00:00:00.000Z'),
    );
  });

  it('still answers ok when the template sync throws', async () => {
    // Yorkie retries a non-200, and a retry storm over template bookkeeping
    // would cost far more than a delayed re-review.
    onDocumentChanged.mockRejectedValue(new Error('db down'));
    await expect(
      controller.handleEvent({
        type: 'DocumentRootChanged',
        attributes: { key: 'sheet-abc' },
      }),
    ).resolves.toEqual({ ok: true });
  });

  it('does not touch templates for an event it ignores', async () => {
    await controller.handleEvent({ type: 'SomethingElse' });
    expect(onDocumentChanged).not.toHaveBeenCalled();
  });

  it('advances updatedAt to the event issue time on DocumentRootChanged', async () => {
    // Use a clearly historical date so the min(issuedAt, now) clamp is a no-op
    // and the assertion can't flake near the event's own wall-clock time.
    await controller.handleEvent({
      type: 'DocumentRootChanged',
      attributes: { key: 'slides-abc', issuedAt: '2020-01-01T00:00:00.000Z' },
    });
    expect(touchUpdatedAt).toHaveBeenCalledWith(
      'abc',
      new Date('2020-01-01T00:00:00.000Z'),
    );
  });

  it('ignores event types other than DocumentRootChanged', async () => {
    await controller.handleEvent({
      type: 'DocumentWatched',
      attributes: { key: 'slides-abc', issuedAt: '2026-07-10T06:03:13.331Z' },
    });
    expect(touchUpdatedAt).not.toHaveBeenCalled();
  });

  it('ignores keys with an unrecognized prefix', async () => {
    await controller.handleEvent({
      type: 'DocumentRootChanged',
      attributes: { key: 'bogus-abc', issuedAt: '2026-07-10T06:03:13.331Z' },
    });
    expect(touchUpdatedAt).not.toHaveBeenCalled();
  });

  it('clamps a future-skewed issuedAt to now() so it cannot pin updatedAt ahead', async () => {
    const before = Date.now();
    await controller.handleEvent({
      type: 'DocumentRootChanged',
      attributes: { key: 'sheet-xyz', issuedAt: '2999-01-01T00:00:00.000Z' },
    });
    const [, at] = touchUpdatedAt.mock.calls[0] as [string, Date];
    // Stored time is now(), not the year-2999 value.
    expect(at.getTime()).toBeGreaterThanOrEqual(before);
    expect(at.getTime()).toBeLessThan(Date.parse('2999-01-01T00:00:00.000Z'));
  });

  it('falls back to now() when issuedAt is missing or unparseable', async () => {
    const before = Date.now();
    await controller.handleEvent({
      type: 'DocumentRootChanged',
      attributes: { key: 'sheet-xyz' },
    });
    expect(touchUpdatedAt).toHaveBeenCalledTimes(1);
    const [id, at] = touchUpdatedAt.mock.calls[0] as [string, Date];
    expect(id).toBe('xyz');
    expect(at.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('always answers ok so Yorkie does not retry', async () => {
    expect(
      await controller.handleEvent({ type: 'DocumentRootChanged' }),
    ).toEqual({ ok: true });
  });

  describe('DocumentChangeEvent', () => {
    it('creates the notification as the subject, on the keyed document', async () => {
      await expect(controller.handleEvent(changeEvent())).resolves.toEqual({
        ok: true,
      });
      expect(createFromComment).toHaveBeenCalledTimes(1);
      const [actorId, dto] = createFromComment.mock.calls[0] as [
        number,
        Record<string, unknown>,
      ];
      expect(actorId).toBe(42);
      expect({ ...dto }).toEqual({
        type: 'comment_mention',
        documentId: 'abc',
        threadId: 'thread-1',
        commentId: 'comment-1',
        recipientUserIds: [2, 3],
        preview: 'hello @bob',
      });
    });

    it.each([
      ['comment.reply', 'comment_reply'],
      ['thread.resolved', 'thread_resolved'],
    ])('maps %s to %s', async (eventType, notificationType) => {
      await controller.handleEvent(
        changeEvent({
          type: eventType,
          payload: {
            threadId: 'thread-1',
            ...(eventType === 'comment.reply' ? { commentId: 'c-2' } : {}),
            recipientUserIds: [2],
            preview: 'p',
          },
        }),
      );
      expect(createFromComment).toHaveBeenCalledWith(
        42,
        expect.objectContaining({ type: notificationType }),
      );
    });

    it('leaves the edit bookkeeping alone', async () => {
      await controller.handleEvent(changeEvent());
      expect(touchUpdatedAt).not.toHaveBeenCalled();
      expect(onDocumentChanged).not.toHaveBeenCalled();
      expect(noteContentChange).not.toHaveBeenCalled();
    });

    it.each([
      ['no subject', null],
      ['a non-user subject', 'share:abc'],
      ['a malformed user subject', 'user:42abc'],
      ['a zero user id', 'user:0'],
    ])('ignores an event with %s', async (_label, subject) => {
      await expect(
        controller.handleEvent(changeEvent({ subject })),
      ).resolves.toEqual({ ok: true });
      expect(createFromComment).not.toHaveBeenCalled();
    });

    it.each(['comment.edited', 'constructor', 'toString', ''])(
      'ignores the unknown event type %p',
      async (type) => {
        await expect(
          controller.handleEvent(changeEvent({ type })),
        ).resolves.toEqual({ ok: true });
        expect(createFromComment).not.toHaveBeenCalled();
      },
    );

    it('ignores a key with an unrecognized prefix', async () => {
      await controller.handleEvent(changeEvent({ key: 'bogus-abc' }));
      expect(createFromComment).not.toHaveBeenCalled();
    });

    it.each([
      ['no payload', undefined],
      ['a string payload', 'hello'],
      ['an array payload', [1, 2]],
      ['no threadId', { commentId: 'c', recipientUserIds: [2] }],
      ['a mention without commentId', { threadId: 't', recipientUserIds: [2] }],
      [
        'no recipients',
        { threadId: 't', commentId: 'c', recipientUserIds: [] },
      ],
      [
        'string recipients',
        { threadId: 't', commentId: 'c', recipientUserIds: ['2'] },
      ],
      [
        'more recipients than the route accepts',
        {
          threadId: 't',
          commentId: 'c',
          recipientUserIds: Array.from({ length: 51 }, (_, i) => i + 1),
        },
      ],
      [
        'an over-long preview',
        {
          threadId: 't',
          commentId: 'c',
          recipientUserIds: [2],
          preview: 'x'.repeat(2001),
        },
      ],
    ])('ignores an event with %s', async (_label, payload) => {
      await expect(
        controller.handleEvent(changeEvent({ payload })),
      ).resolves.toEqual({ ok: true });
      expect(createFromComment).not.toHaveBeenCalled();
    });

    // The DTO skips `commentId`'s validators for a resolve, so a non-string
    // would otherwise reach the String? column and fail on every retry.
    it.each([{}, 'comment-1', 42])(
      'drops a commentId %p on a resolve',
      async (commentId) => {
        await controller.handleEvent(
          changeEvent({
            type: 'thread.resolved',
            payload: { threadId: 'thread-1', commentId, recipientUserIds: [2] },
          }),
        );
        const [, dto] = createFromComment.mock.calls[0] as [
          number,
          Record<string, unknown>,
        ];
        expect(dto.type).toBe('thread_resolved');
        expect(dto.commentId).toBeUndefined();
      },
    );

    it('takes type and document from the event, never the payload', async () => {
      await controller.handleEvent(
        changeEvent({
          payload: {
            type: 'thread_resolved',
            documentId: 'someone-elses-doc',
            threadId: 'thread-1',
            commentId: 'comment-1',
            recipientUserIds: [2],
            extra: 'from a newer client',
          },
        }),
      );
      const [, dto] = createFromComment.mock.calls[0] as [
        number,
        Record<string, unknown>,
      ];
      expect(dto.type).toBe('comment_mention');
      expect(dto.documentId).toBe('abc');
      expect(dto).not.toHaveProperty('extra');
    });

    it.each([
      ['an unknown document', new NotFoundException('Document not found')],
      ['an actor outside the workspace', new ForbiddenException('nope')],
    ])('answers ok for %s', async (_label, err) => {
      createFromComment.mockRejectedValue(err);
      await expect(controller.handleEvent(changeEvent())).resolves.toEqual({
        ok: true,
      });
    });

    // A database failure is worth a retry: the dedupe key makes a redelivery
    // of an event that did write a no-op.
    it('lets an infrastructure error through so Yorkie retries', async () => {
      createFromComment.mockRejectedValue(new Error('db down'));
      await expect(controller.handleEvent(changeEvent())).rejects.toThrow(
        'db down',
      );
    });
    it.each([
      ['a 5xx', new ServiceUnavailableException('busy')],
      ['a 429', new HttpException('slow down', 429)],
    ])(
      'lets %s from the service through so Yorkie retries',
      async (_l, err) => {
        createFromComment.mockRejectedValue(err);
        await expect(controller.handleEvent(changeEvent())).rejects.toBe(err);
      },
    );

    describe('per-actor limit', () => {
      let now: number;
      beforeEach(() => {
        now = Date.parse('2026-12-14T10:00:00Z');
        jest.spyOn(Date, 'now').mockImplementation(() => now);
      });

      async function send(times: number, subject = 'user:42') {
        for (let i = 0; i < times; i++) {
          await controller.handleEvent(changeEvent({ subject }));
        }
      }

      it('drops events past the limit with 200', async () => {
        await send(CHANGE_EVENTS_PER_ACTOR_PER_MINUTE);
        expect(createFromComment).toHaveBeenCalledTimes(
          CHANGE_EVENTS_PER_ACTOR_PER_MINUTE,
        );
        await expect(controller.handleEvent(changeEvent())).resolves.toEqual({
          ok: true,
        });
        expect(createFromComment).toHaveBeenCalledTimes(
          CHANGE_EVENTS_PER_ACTOR_PER_MINUTE,
        );
      });

      it('counts each actor separately', async () => {
        await send(CHANGE_EVENTS_PER_ACTOR_PER_MINUTE + 1);
        await send(1, 'user:43');
        expect(createFromComment).toHaveBeenLastCalledWith(
          43,
          expect.anything(),
        );
      });

      it('admits the actor again in the next window', async () => {
        await send(CHANGE_EVENTS_PER_ACTOR_PER_MINUTE + 1);
        now += 60_000;
        await send(1);
        expect(createFromComment).toHaveBeenCalledTimes(
          CHANGE_EVENTS_PER_ACTOR_PER_MINUTE + 1,
        );
      });

      it('gives the slot back when the event is retried', async () => {
        // The 30th event fails with a 503 and goes back to Yorkie; its
        // redelivery must still fit in the window.
        await send(CHANGE_EVENTS_PER_ACTOR_PER_MINUTE - 1);
        createFromComment.mockRejectedValueOnce(
          new ServiceUnavailableException('busy'),
        );
        await expect(controller.handleEvent(changeEvent())).rejects.toThrow(
          'busy',
        );
        await send(1);
        expect(createFromComment).toHaveBeenCalledTimes(
          CHANGE_EVENTS_PER_ACTOR_PER_MINUTE + 1,
        );
        await expect(
          createFromComment.mock.results.at(-1)?.value,
        ).resolves.toEqual({ created: 1 });
        // The window is now full: the next event is dropped.
        await send(1);
        expect(createFromComment).toHaveBeenCalledTimes(
          CHANGE_EVENTS_PER_ACTOR_PER_MINUTE + 1,
        );
      });

      it('keeps the slot of an event refused for good', async () => {
        await send(CHANGE_EVENTS_PER_ACTOR_PER_MINUTE - 1);
        createFromComment.mockRejectedValueOnce(new ForbiddenException('no'));
        await send(2);
        expect(createFromComment).toHaveBeenCalledTimes(
          CHANGE_EVENTS_PER_ACTOR_PER_MINUTE,
        );
      });

      it('does not count events it ignores for other reasons', async () => {
        for (let i = 0; i < CHANGE_EVENTS_PER_ACTOR_PER_MINUTE; i++) {
          await controller.handleEvent(changeEvent({ payload: 'bad' }));
        }
        await send(1);
        expect(createFromComment).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('DocumentChangeEvent and the POST report for one comment', () => {
    // The real service over a mocked Prisma: the event and the report must
    // produce the same row identity — `(recipientId, type, dedupeKey)`, the
    // unique index `skipDuplicates` absorbs — so together they write one row.
    it('produce the same row, so the unique index keeps one', async () => {
      const prisma = {
        document: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ id: 'abc', workspaceId: 'ws-1' }),
        },
        workspaceMember: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 42, role: 'member' },
            { userId: 2, role: 'member' },
          ]),
        },
        notification: {
          createManyAndReturn: jest.fn().mockResolvedValue([{ id: 'n-1' }]),
          count: jest.fn().mockResolvedValue(1),
          findMany: jest.fn().mockResolvedValue([]),
        },
      };
      const service = new NotificationService(
        prisma as unknown as PrismaService,
        new NotificationHub(),
        {
          notifyCreated: jest.fn().mockResolvedValue(undefined),
        } as unknown as PushService,
      );
      const withService = new YorkieEventController(
        { touchUpdatedAt } as unknown as DocumentService,
        { onDocumentChanged } as unknown as TemplateReviewSyncService,
        webhooks as unknown as WebhookEventService,
        service,
      );

      await withService.handleEvent(
        changeEvent({
          payload: {
            threadId: 'thread-1',
            commentId: 'comment-1',
            recipientUserIds: [2],
            preview: 'hi',
          },
        }),
      );
      // What `POST /notifications/comment` passes for the same comment.
      await service.createFromComment(42, {
        type: 'comment_mention',
        documentId: 'abc',
        threadId: 'thread-1',
        commentId: 'comment-1',
        recipientUserIds: [2],
        preview: 'hi',
      });

      const calls = prisma.notification.createManyAndReturn.mock.calls as Array<
        [{ data: Array<Record<string, unknown>>; skipDuplicates: boolean }]
      >;
      expect(calls).toHaveLength(2);
      const [fromEvent, fromPost] = calls.map(([arg]) => arg);
      expect(fromEvent.skipDuplicates).toBe(true);
      expect(fromPost.skipDuplicates).toBe(true);
      expect(fromEvent.data).toEqual(fromPost.data);
      expect(fromEvent.data).toEqual([
        expect.objectContaining({
          recipientId: 2,
          actorId: 42,
          type: 'comment_mention',
          dedupeKey: 'comment-1',
        }),
      ]);
    });
  });
});
