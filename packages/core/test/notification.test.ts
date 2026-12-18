import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  findUntranslated,
  setLocale,
} from '../src/i18n/index.ts';
import {
  formResponseCount,
  notificationHref,
  notificationMessages,
  notificationSentence,
  type NotificationTextInput,
} from '../src/notification/index.ts';

/**
 * The bell row and the APNs push both read these, so a row the frontend's API
 * returns and one the backend's push select loads go through the same rule.
 */
function build(
  over: Partial<NotificationTextInput> = {},
): NotificationTextInput {
  return {
    type: 'comment_mention',
    actor: { username: 'jinho' },
    document: { id: 'doc-1', title: 'Q3 Plan', type: 'sheet' },
    workspace: { id: 'ws-1', name: 'Acme' },
    threadId: 't1',
    commentId: 'c1',
    ...over,
  };
}

describe('notificationSentence', () => {
  it('names the actor and the document for a mention', () => {
    expect(notificationSentence(build())).toBe(
      'jinho mentioned you in Q3 Plan',
    );
  });

  it('describes a reply', () => {
    expect(notificationSentence(build({ type: 'comment_reply' }))).toBe(
      'jinho replied to your comment in Q3 Plan',
    );
  });

  it('describes a resolve', () => {
    expect(notificationSentence(build({ type: 'thread_resolved' }))).toBe(
      'jinho resolved your comment in Q3 Plan',
    );
  });

  it('names the workspace on a join, which has no document to name it by', () => {
    expect(
      notificationSentence(
        build({ type: 'workspace_member_joined', document: null }),
      ),
    ).toBe('jinho joined Acme');
  });

  it('falls back to a generic workspace when the relation is missing', () => {
    expect(
      notificationSentence(
        build({
          type: 'workspace_member_joined',
          document: null,
          workspace: null,
        }),
      ),
    ).toBe('jinho joined the workspace');
  });

  it('falls back to a generic actor when the acting user was deleted', () => {
    expect(notificationSentence(build({ actor: null }))).toBe(
      'Someone mentioned you in Q3 Plan',
    );
  });

  it('falls back to a generic document name when the title is missing', () => {
    expect(
      notificationSentence(
        build({ document: { id: 'doc-1', title: '', type: 'sheet' } }),
      ),
    ).toBe('jinho mentioned you in a document');
  });

  it('never renders a raw type for an unknown kind', () => {
    expect(notificationSentence(build({ type: 'something_new' }))).toBe(
      'jinho sent you a notification',
    );
  });
});

describe('notificationHref', () => {
  it('routes to the document editor for its type', () => {
    expect(notificationHref(build())).toBe('/s/doc-1');
    expect(
      notificationHref(
        build({ document: { id: 'd2', title: 'Doc', type: 'doc' } }),
      ),
    ).toBe('/d/d2');
    expect(
      notificationHref(
        build({ document: { id: 'd3', title: 'Deck', type: 'slides' } }),
      ),
    ).toBe('/p/d3');
  });

  it('opens the member list for a workspace join, which has no document', () => {
    expect(
      notificationHref(
        build({ type: 'workspace_member_joined', document: null }),
      ),
    ).toBe('/w/ws-1/settings');
  });

  it('has nowhere to go for a join whose workspace is gone', () => {
    expect(
      notificationHref(
        build({
          type: 'workspace_member_joined',
          document: null,
          workspace: null,
        }),
      ),
    ).toBeNull();
  });

  // A reviewer is on a global allowlist, not in the publishing workspace, so
  // the document this row carries is one they cannot open.
  it('opens the review queue for a queued template, not its document', () => {
    expect(notificationHref(build({ type: 'template_review_queued' }))).toBe(
      '/admin/templates',
    );
  });

  it('still opens the document for a publisher-facing template decision', () => {
    expect(notificationHref(build({ type: 'template_approved' }))).toBe(
      '/s/doc-1',
    );
  });

  it('has nowhere to go when a document notification lost its document', () => {
    expect(notificationHref(build({ document: null }))).toBeNull();
  });

  // The default arm is the contract for a backend that learns a type ahead of
  // this client: open what it is about rather than nothing.
  it('opens the document for a type this client does not know', () => {
    expect(notificationHref(build({ type: 'something_new' }))).toBe('/s/doc-1');
  });
});

// Chat rows carry no document: the channel id rides in `threadId` and the
// message id in `commentId`.
describe('chat notifications', () => {
  const chat = (type: string, over: Partial<NotificationTextInput> = {}) =>
    build({
      type,
      document: null,
      threadId: 'ch-1',
      commentId: 'm-1',
      ...over,
    });

  it('describes a chat mention', () => {
    expect(notificationSentence(chat('chat_mention'))).toBe(
      'jinho mentioned you in chat',
    );
  });

  it('describes a thread reply', () => {
    expect(notificationSentence(chat('chat_thread_reply'))).toBe(
      "jinho replied to a thread you're in",
    );
  });

  it('describes a direct message', () => {
    expect(notificationSentence(chat('chat_dm'))).toBe(
      'jinho sent you a direct message',
    );
  });

  it('opens a DM at its newest message', () => {
    expect(notificationHref(chat('chat_dm'))).toBe(
      '/w/ws-1/chat/ch-1?message=m-1',
    );
  });

  it('opens the channel with the message focused', () => {
    expect(notificationHref(chat('chat_mention'))).toBe(
      '/w/ws-1/chat/ch-1?message=m-1',
    );
    expect(notificationHref(chat('chat_thread_reply'))).toBe(
      '/w/ws-1/chat/ch-1?message=m-1',
    );
  });

  it('has nowhere to go when the workspace is gone', () => {
    expect(
      notificationHref(chat('chat_mention', { workspace: null })),
    ).toBeNull();
    expect(
      notificationHref(chat('chat_thread_reply', { workspace: null })),
    ).toBeNull();
  });

  it('has nowhere to go without a channel', () => {
    expect(
      notificationHref(chat('chat_mention', { threadId: null })),
    ).toBeNull();
  });

  it('opens the channel alone when the message id is missing', () => {
    expect(notificationHref(chat('chat_mention', { commentId: null }))).toBe(
      '/w/ws-1/chat/ch-1',
    );
  });
});

describe('webhook notifications', () => {
  const hook = (
    type: 'webhook_failing' | 'webhook_disabled',
    over: Partial<NotificationTextInput> = {},
  ) =>
    build({
      type,
      actor: null,
      document: null,
      threadId: 'wh-1',
      commentId: null,
      ...over,
    });

  it('says a webhook is about to be turned off, naming the workspace', () => {
    expect(notificationSentence(hook('webhook_failing'))).toBe(
      'A webhook in Acme has been failing and will be turned off soon',
    );
  });

  it('says a webhook was turned off', () => {
    expect(notificationSentence(hook('webhook_disabled'))).toBe(
      'A webhook in Acme was turned off',
    );
  });

  it("opens the webhook's detail page from the id in threadId", () => {
    expect(notificationHref(hook('webhook_failing'))).toBe(
      '/w/ws-1/settings/webhooks/wh-1',
    );
    expect(notificationHref(hook('webhook_disabled'))).toBe(
      '/w/ws-1/settings/webhooks/wh-1',
    );
  });

  it('falls back to the settings section without a webhook id', () => {
    expect(notificationHref(hook('webhook_disabled', { threadId: null }))).toBe(
      '/w/ws-1/settings#webhooks',
    );
  });

  it('has nowhere to go when the workspace is gone', () => {
    expect(
      notificationHref(hook('webhook_disabled', { workspace: null })),
    ).toBeNull();
  });
});

describe('content report notifications', () => {
  const message = build({
    type: 'content_reported',
    actor: null,
    document: null,
    threadId: 'chan-1',
    commentId: 'msg-1',
  });

  it('never names the reporter', () => {
    expect(notificationSentence(message)).toBe(
      'A message in Acme was reported',
    );
    expect(
      notificationSentence(build({ type: 'content_reported', actor: null })),
    ).toBe('A comment in Q3 Plan was reported');
  });

  it('opens a reported message in its channel', () => {
    expect(notificationHref(message)).toBe(
      '/w/ws-1/chat/chan-1?message=msg-1',
    );
  });

  it('opens a reported comment in its document', () => {
    expect(notificationHref(build({ type: 'content_reported' }))).toBe(
      '/s/doc-1',
    );
  });

  it('sends a moderator to the queue', () => {
    const queued = build({ type: 'content_report_queued' });
    expect(notificationSentence(queued)).toBe(
      'A report is waiting in the moderation queue',
    );
    expect(notificationHref(queued)).toBe('/admin/reports');
  });
});

describe('notificationSentence in Korean', () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it('follows the page locale by default', () => {
    setLocale('ko');
    expect(notificationSentence(build())).toBe(
      'jinho 님이 Q3 Plan에서 회원님을 멘션했습니다',
    );
  });

  it('takes an explicit locale over the page one, as the backend does', () => {
    setLocale('ko');
    expect(notificationSentence(build(), 'en')).toBe(
      'jinho mentioned you in Q3 Plan',
    );
    setLocale('en');
    expect(notificationSentence(build({ type: 'chat_dm' }), 'ko')).toBe(
      'jinho 님이 다이렉트 메시지를 보냈습니다',
    );
  });

  it('uses Korean fallbacks for a deleted actor and missing names', () => {
    expect(notificationSentence(build({ actor: null }), 'ko')).toBe(
      '누군가가 Q3 Plan에서 회원님을 멘션했습니다',
    );
    expect(
      notificationSentence(
        build({
          type: 'workspace_member_joined',
          document: null,
          workspace: null,
        }),
        'ko',
      ),
    ).toBe('jinho 님이 워크스페이스에 참여했습니다');
  });

  it('reads a template decision with a fixed particle', () => {
    expect(
      notificationSentence(build({ type: 'template_approved' }), 'ko'),
    ).toBe('회원님의 Q3 Plan 템플릿이 공개 갤러리에 게시되었습니다');
  });

  it('translates every type, including the unknown fallback', () => {
    const types = [
      ...Object.keys(notificationMessages.tables.en).filter(
        (key) => key !== 'comment_reported' && key !== 'message_reported',
      ),
      'content_reported',
      'something_new',
    ];
    for (const type of types) {
      const row = build({ type });
      const ko = notificationSentence(row, 'ko');
      expect(ko).not.toBe(notificationSentence(row, 'en'));
      expect(ko).toMatch(/[가-힣]/);
    }
    const { en, ko } = notificationMessages.tables;
    expect(findUntranslated(en, ko)).toEqual([]);
  });
});

describe('form_response', () => {
  const row = {
    type: 'form_response',
    actor: null,
    document: { id: 'f1', title: 'IT request', type: 'form' },
    workspace: { id: 'w1', name: 'Team' },
    threadId: '3',
    commentId: '5',
  };

  it('counts the folded run and opens the Responses tab', () => {
    expect(notificationSentence(row, 'en')).toBe('3 new form responses');
    expect(notificationSentence({ ...row, commentId: '3' }, 'ko')).toBe('새 설문 응답이 있습니다');
    expect(notificationHref(row)).toBe('/q/f1?tab=responses');
    expect(formResponseCount({ threadId: 'x', commentId: null })).toBe(1);
  });
});
