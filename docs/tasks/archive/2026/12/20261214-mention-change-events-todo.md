# Mention Change Events — Task Tracking

Branch: `mention-change-events`.
Design: [notifications.md](../../design/notifications.md) § Creating comment
notifications from Yorkie change events, and
[yorkie-auth-webhook.md](../../design/yorkie-auth-webhook.md) § Webhook
contract (`subject`).

Yorkie gains change events: a client attaches `{type, payload}` notices to a
change, and the server delivers each one through the event webhook
(`DocumentChangeEvent`) after the change is stored, together with the
`subject` our auth webhook returned for the pushing request. This PR is the
consumer half: the backend says who the end user is, and turns a delivered
comment event into the same notification the `POST /notifications/comment`
report creates. The frontend keeps posting until a js-sdk release can emit
events; switching it is a follow-up.

## Plan

- [x] Auth webhook: answer `subject: "user:<id>"` on a 200/allowed response
      for a verified end-user token only — never for a share-link visitor or
      the service token, never on a deny, including a deny shadow mode lets
      through. `DetachDocument` stays always-allowed but still names a
      verified end user, since a detach can carry the last change pack.
- [x] Event webhook: accept `DocumentChangeEvent`. Map `comment.mention` →
      `comment_mention`, `comment.reply` → `comment_reply`,
      `thread.resolved` → `thread_resolved`; actor from the subject;
      document from `attributes.key`; validate the payload against
      `CommentNotificationDto`; call `NotificationService.createFromComment`.
- [x] Ignore (200 + log) an event with no `user:<id>` subject, an unknown
      event type, an unknown key, a payload that fails validation, and the
      service's 4xx except 429. Other errors (5xx, 429, database)
      propagate so Yorkie's retry redelivers; the dedupe key absorbs the
      repeat.
- [x] Per-actor limit: 30 events per minute, per replica, over-limit dropped
      with 200.
- [x] `DocumentRootChanged` handling unchanged.
- [x] Tests: auth subject (end user, share link, service token, deny, shadow,
      detach), event controller (mapping, ignore paths, root-changed
      unchanged), service dedupe of an event plus a POST for one comment.
- [x] Design docs: notifications.md (event path, authorization depth),
      yorkie-auth-webhook.md (`subject` in the response).
- [x] `pnpm verify:fast` green.

## Follow-ups

- Known limitation (pre-existing, not fixed here): a retried delivery whose
  rows were already written re-publishes no badge; see lessons.

- Frontend: emit `doc.update(..., { events })` from the comment controllers
  when `doc.supportsChangeEvents()`, and drop the POST once every supported
  Yorkie deployment has the capability.
- Register `DocumentChangeEvent` in the project's `EventWebhookEvents` on each
  deployment after the Yorkie release ships.
