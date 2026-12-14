# Mention Change Events — Lessons

## Decisions

- **Unknown payload fields are stripped, not rejected.** The POST route
  forbids them (global `ValidationPipe`), but there a 400 reaches the client
  that sent them. Here a rejection is a silently dropped notification, and a
  newer frontend adding a field would lose every event on an older backend.
  `type` and `documentId` are never read from the payload: they come from the
  event type and the document key.
- **Content errors are swallowed, infrastructure errors are not.** A 4xx
  other than 429 from the service will fail the same way on every retry, so
  it is logged and answered 200. A database error, a 5xx or a 429 propagates
  as a 500 and Yorkie's bounded retry redelivers; the dedupe key makes the
  redelivery a no-op if the first attempt wrote. (Review round 1 narrowed
  this from "any HttpException".)
- **A per-actor window replaces the route's throttle.** 30 events per actor
  per minute, in-process and per replica like `UserThrottlerGuard`'s store.
  Over-limit events are dropped with 200: a retry would only be refused again.
- **Shadow mode names nobody it would deny.** Only a real allow carries a
  subject, so the event path does not inherit shadow mode's bypass. This matches the `DocumentRootChanged` path, where
  `touchUpdatedAt` is not caught and only the side effects are.
- **`DetachDocument` names its user.** It is always allowed without a token
  check, but it goes through Yorkie's `packs.PushPull` and may carry the last
  change pack. Verifying the token only for the subject keeps the allow
  unconditional and keeps a comment pushed on detach from losing its actor.
- **`decide()` keeps its shape.** The subject comes from a sibling
  `evaluate()` that returns the decision with the verified identity, so the
  decision tests and the subject tests stay separate.
- **Review round 2 (CodeRabbit, #1287).** A retried event gives its limiter
  slot back (`refund`), so a 503 on the 30th event cannot get its redelivery
  refused. A resolve never forwards `commentId`: the DTO skips its validators
  for that type, so `{}` would have reached Prisma and failed on every retry.

## Known limitations

- **A retry does not re-publish the badge.** `NotificationService.insert`
  returns early when every row was an absorbed duplicate. If the first
  delivery wrote rows and then failed in `publishAll`, the retry writes
  nothing and refreshes no badge; the stream's 60-second poll catches up.
  Pre-existing in the POST path too; not fixed here.
