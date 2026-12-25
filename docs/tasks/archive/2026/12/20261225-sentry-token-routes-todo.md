# Redact the remaining token-bearing URLs in error reports

Issue: #1203, three findings deferred from #1199.

## State on `main` before this change

| Issue item | State |
| --- | --- |
| Token behind two prefixes (`/t/shared/<tok>`) survives | reproduces |
| `event.spans` never scrubbed | already fixed; `lcp.url` still missed |
| `/invites/<token>/accept` not matched | reproduces |

## Plan

- [x] Match prefixes against the path as it arrived, not as rewritten
- [x] Add `invites`, and the other routes that carry the same kind of value:
      `/templates/:id`, `/r/:publicId`, `/public/forms/:publicId`,
      `/push/devices/:token`
- [x] Share links outside `/shared/`: `<share host>/<token>`, backend
      `/s/<token>`, without redacting the sheet editor's `/s/:id`
- [x] A whole link as a query value (`/unfurls?url=https://…`)
- [x] Span attributes under any name; stack frame `filename` / `abs_path`
- [x] `beforeSendSpan` for INP spans, which skip both event hooks; `extra`
- [x] Tests for each; correct `docs/design/share-link-previews.md`
- [x] `pnpm verify:fast`, self-review
