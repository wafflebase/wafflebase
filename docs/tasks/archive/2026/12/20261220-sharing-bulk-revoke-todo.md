# Sharing tab bulk revoke — todo

Design: [docs/design/workspace-analytics-tabs.md](../../design/workspace-analytics-tabs.md).
Branch: `sharing-bulk-revoke`. One PR.

Workspace owners can pick several share links on Analytics → Sharing and
revoke them at once. No backend change: the tab is owner-only and the owner
is a manager of every workspace document, so the existing
`DELETE /share-links/:id` authorizes each listed link.

## Contract (written first, shared by every track)

`analyticsMessages().sharing` gains (en / ko):

| key | en | ko |
| --- | --- | --- |
| `selectAll` | Select all links | 모든 링크 선택 |
| `selectLink(title)` | Select the link to {title} | {title} 링크 선택 |
| `selectedCount(shown)` | {shown} selected | {shown}개 선택됨 |
| `clearSelection` | Clear selection | 선택 해제 |
| `revokeSelected` | Revoke links | 링크 닫기 |
| `revokeTitle(count, shown)` | Revoke 1 share link? / Revoke {shown} share links? | 공유 링크 {shown}개를 닫을까요? |
| `revokeDescription` | Anyone using these links loses access right away. This can't be undone. | 이 링크로 접속하던 사람은 바로 접근할 수 없게 됩니다. 되돌릴 수 없습니다. |
| `cancel` | Cancel | 취소 |
| `revoke` | Revoke | 닫기 |
| `revoked(count, shown)` | Revoked 1 share link. / Revoked {shown} share links. | 공유 링크 {shown}개를 닫았습니다. |
| `revokeFailed(failed, total)` | Couldn't revoke {failed} of {total} links. | 링크 {total}개 중 {failed}개를 닫지 못했습니다. |

`SharingTab` behavior:

- First column: a checkbox per row (`aria-label` = `selectLink(title)`);
  header checkbox `aria-label` = `selectAll`, checked when all visible links
  are picked, `"indeterminate"` when some are.
- With ≥1 picked, the "Links" heading row shows `selectedCount` (hidden on
  phones), a `clearSelection` button and a destructive `revokeSelected`
  button. The row reserves a button's height, so the table never moves.
- `revokeSelected` opens an AlertDialog (`revokeTitle`, `revokeDescription`,
  `cancel`, `revoke`).
- Confirm runs `deleteShareLink(id)` for every picked id in parallel
  (`Promise.allSettled`), then invalidates
  `["workspaces", workspaceId, "analytics", "sharing"]`.
  All ok → `toast.success(revoked)`; any failure → `toast.error(revokeFailed)`
  and only the failed ids stay picked. Controls disabled while pending.
- Picks that leave the list after a refetch are dropped.

## Tracks (parallel)

- [x] Track A — `sharing-tab.tsx` + `messages.ts`
- [x] Track B — `sharing-tab.test.tsx` cases for the contract
- [x] Track C — design doc (`workspace-analytics-tabs.md`) update

## Round 1 fixes (self-review)

Panel round 1 blocked on (a) picks kept after their link leaves the list and
(b) N parallel DELETEs draining the shared 120 req/min throttle bucket.
(b) replaces the per-link fan-out with one bulk request.

Bulk contract:

- `POST /workspaces/:workspaceId/share-links/revoke`, body
  `{ ids: string[] }` (1–100 unique non-empty strings, else 400).
- Workspace owner only; anyone else gets 404 (same as the Sharing tab).
- Deletes, in one `deleteMany`, the links among `ids` whose document is in
  that workspace; ids not found (already gone, other workspace, trashed document) are skipped.
- Returns `{ revoked: number }`.
- Frontend: `revokeWorkspaceShareLinks(workspaceId, ids)` in
  `api/share-links.ts`. Success → `toast.success(revoked)`, picks cleared.
  Failure → `toast.error(revokeFailed)` where `revokeFailed` becomes a plain
  string ("Couldn't revoke the links. Try again." /
  "링크를 닫지 못했습니다. 다시 시도해 주세요."), picks kept.
- Picks are pruned to the listed ids whenever the list data changes.

- [x] Backend endpoint + Jest tests
- [x] Frontend switch + prune + tests
- [x] Design doc follows the bulk route

## Verify

- [x] `pnpm frontend test -- sharing-tab`
- [x] `pnpm verify:fast`
- [x] Manual check in the browser
- [x] `/self-review`

## Review

- Shipped as PR #1327. Tracks A/B/C ran as parallel agents against the
  contract above; round-1 fixes ran as a second parallel pair (backend
  route, frontend switch).
- Self-review: 3 rounds (bound). R1 → bulk route + prune; R2 → server
  count + fail-closed guard; R3 re-raised the R2 finding against the guard
  (disputed in the PR body) and added a per-id length cap.
- Manual browser check caught a layout shift the unit tests could not.
- CI green on all required contexts.
