import {
  MAX_PAYLOAD_BYTES,
  buildPushMessage,
  pushPath,
  type PushNotificationRow,
} from './push-message';

function row(over: Partial<PushNotificationRow> = {}): PushNotificationRow {
  return {
    type: 'comment_mention',
    workspaceId: 'ws-1',
    documentId: 'doc-1',
    threadId: 'thread-1',
    commentId: 'comment-1',
    preview: 'Can you check the totals?',
    actor: { username: 'alice' },
    document: { id: 'doc-1', title: 'Budget', type: 'doc' },
    workspace: { id: 'ws-1', name: 'Acme' },
    ...over,
  };
}

describe('buildPushMessage', () => {
  it('says what the bell says: sentence as title, preview as body', () => {
    const { payload } = buildPushMessage(row());

    expect(payload).toEqual({
      aps: {
        alert: {
          title: 'alice mentioned you in Budget',
          body: 'Can you check the totals?',
        },
        sound: 'default',
        'thread-id': 'doc:doc-1',
      },
      path: '/d/doc-1',
    });
  });

  it("writes the title in the recipient's language", () => {
    const { payload } = buildPushMessage(row(), 'ko');
    expect(payload.aps.alert.title).toBe(
      'alice 님이 Budget에서 회원님을 멘션했습니다',
    );
    // The preview is the user's own text and is never translated.
    expect(payload.aps.alert.body).toBe('Can you check the totals?');
  });

  it.each([undefined, null, 'fr', ''])(
    'falls back to English for a recipient locale of %p',
    (locale) => {
      const { payload } = buildPushMessage(row(), locale);
      expect(payload.aps.alert.title).toBe('alice mentioned you in Budget');
    },
  );

  it('degrades the way the bell does for a deleted actor and an unknown type', () => {
    const { payload } = buildPushMessage(
      row({ type: 'something_new', actor: null, preview: null }),
    );
    expect(payload.aps.alert).toEqual({
      title: 'Someone sent you a notification',
      body: '',
    });
  });

  it('groups chat by channel and workspace rows by workspace', () => {
    const chat = buildPushMessage(
      row({
        type: 'chat_mention',
        documentId: null,
        document: null,
        threadId: 'ch-1',
        commentId: 'msg-1',
      }),
    );
    expect(chat.payload.aps['thread-id']).toBe('chat:ch-1');
    expect(chat.payload.path).toBe('/w/ws-1/chat/ch-1?message=msg-1');
    expect(chat.collapseId).toBeNull();

    const joined = buildPushMessage(
      row({
        type: 'workspace_member_joined',
        documentId: null,
        document: null,
        threadId: null,
      }),
    );
    expect(joined.payload.aps['thread-id']).toBe('workspace:ws-1');
    expect(joined.payload.aps.alert.title).toBe('alice joined Acme');
  });

  // One bell row per DM folds every message, so its pushes fold too: the
  // newest replaces the last on the lock screen.
  it('groups and collapses a DM by its channel', () => {
    const dm = buildPushMessage(
      row({
        type: 'chat_dm',
        documentId: null,
        document: null,
        threadId: 'dm-1',
        commentId: 'msg-2',
      }),
    );
    expect(dm.payload.aps.alert.title).toBe('alice sent you a direct message');
    expect(dm.payload.aps['thread-id']).toBe('chat:dm-1');
    expect(dm.payload.path).toBe('/w/ws-1/chat/dm-1?message=msg-2');
    expect(dm.collapseId).toBe('chat-dm:dm-1');
  });

  it('collapses only where a later push makes the earlier one stale', () => {
    expect(
      buildPushMessage(
        row({ type: 'webhook_disabled', documentId: null, threadId: 'wh-1' }),
      ).collapseId,
    ).toBe('webhook:wh-1');
    expect(
      buildPushMessage(row({ type: 'template_rejected' })).collapseId,
    ).toBe('template:doc-1');
    expect(
      buildPushMessage(row({ type: 'form_response', documentId: 'form-1' }))
        .collapseId,
    ).toBe('form-response:form-1');
    expect(buildPushMessage(row()).collapseId).toBeNull();
  });

  it('stays under 4 KB with a huge title and preview', () => {
    const { payload } = buildPushMessage(
      row({
        document: { id: 'doc-1', title: '😀'.repeat(5000), type: 'doc' },
        preview: '한'.repeat(5000),
      }),
    );
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(
      MAX_PAYLOAD_BYTES,
    );
    // Cut on a code point, so no half emoji.
    expect(payload.aps.alert.title.endsWith('😀…')).toBe(true);
  });

  it('opens the root when even the path does not fit', () => {
    const { payload } = buildPushMessage(
      row({
        type: 'chat_mention',
        threadId: 'c'.repeat(3000),
        commentId: 'm'.repeat(3000),
      }),
    );
    expect(payload.path).toBe('/');
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThanOrEqual(
      MAX_PAYLOAD_BYTES,
    );
  });
});

describe('pushPath', () => {
  // Routes as the bell's `notificationHref` (`@wafflebase/core/notification`)
  // does; where that returns null the push opens the root, since a push must
  // go somewhere.
  it.each([
    [row(), '/d/doc-1'],
    [row({ document: { id: 'doc-2', title: 'x', type: 'sheet' } }), '/s/doc-2'],
    [row({ document: null }), '/'],
    [row({ type: 'workspace_member_joined' }), '/w/ws-1/settings'],
    [row({ type: 'template_review_queued' }), '/admin/templates'],
    [
      row({ type: 'webhook_failing', threadId: 'wh 1' }),
      '/w/ws-1/settings/webhooks/wh%201',
    ],
    [
      row({ type: 'webhook_failing', threadId: null }),
      '/w/ws-1/settings#webhooks',
    ],
    [row({ type: 'chat_thread_reply', threadId: null }), '/'],
    [row({ type: 'workspace_member_joined', workspace: null }), '/'],
  ])('%#: routes to %s', (n, expected) => {
    expect(pushPath(n)).toBe(expected);
  });

  it('always starts with a single slash', () => {
    for (const type of ['comment_mention', 'chat_mention', 'webhook_failing']) {
      const path = pushPath(row({ type }));
      expect(path.startsWith('/')).toBe(true);
      expect(path.startsWith('//')).toBe(false);
    }
  });
});
