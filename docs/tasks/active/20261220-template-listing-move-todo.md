# Template listings survive a document move

The public gallery went empty on 2026-12-19: the 38 seed documents were moved
from workspace `wafflebase-team` to `wafflebase` (Wafflebase Team), then
`wafflebase-team` was deleted. `TemplateListing.workspaceId` is a denormalized
copy of the publishing workspace with `ON DELETE CASCADE`, and a document move
never updated it — so deleting the old workspace deleted every listing whose
document had already left it.

## Tasks

- [x] Keep `TemplateListing.workspaceId` in step with the document on move
  (same transaction as the move, bulk move and single PATCH) + tests
- [x] Backfill migration realigning drifted listing rows
- [x] Audit other denormalized `workspaceId` columns for the same hazard
- [x] Update docs/design/template-gallery.md
- [x] Recovery runbook for prod (re-publish seeds, clear orphan share links)
- [x] verify:fast, self-review (2 rounds, clean) — PR next

## Follow-ups (out of scope)

- `FormLink`: moving only the form or only its sheet keeps responses flowing
  across workspaces, and `responses()` lets the form's workspace read a sheet
  it no longer shares (`form-materializer.service.ts`, `form.service.ts`).
- `ContentReport.workspaceId` (comment reports) cascades on the workspace
  too, so deleting the origin workspace drops open reports on a document that
  moved away. Re-pointing them on move (tried in round 1) instead lets an
  author move a reported document into their own workspace and delete it to
  destroy the evidence. The real fix is moderation records that survive a
  workspace delete (no cascade), which is its own change.
- `Notification.workspaceId` cascades too; rows about a moved document die
  with the old workspace. Treated as origin history, left as is.

## Prod recovery (operator, after merge — not part of the PR)

State on 2026-12-20: the 38 seed documents (author user 1) sit in workspace
`wafflebase` / Wafflebase Team (`73683a4f-ddd3-4740-befd-8c4c92a4cc12`) with
0 listings, 0 `TemplateSeedRecord` rows, and their 38 non-expiring `viewer`
preview links (created 2026-11-20 by user 1) still live. Split: 20 slides +
2 note via `sync:templates`, 7 sheet + 4 doc + 5 board via the browser path.
The 4 form seeds in today's catalogue were never seeded in prod; sync skips
them as "not seeded". `seed:templates` is **not** re-run: the documents exist.

Shorthand below: `WS=73683a4f-ddd3-4740-befd-8c4c92a4cc12`; the backend pod
is `kubectl -n wafflebase get pods` (deploy `wafflebase`, workdir
`/app/packages/backend`); SQL runs through
`kubectl -n wafflebase exec -i deploy/postgres -- sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`.

### 0. Preconditions (check each; any one blocks the run)

- [ ] This PR is deployed (migration applied, move fix live), so the
      recovered listings cannot be cascaded away again the same way.
- [ ] `kubectl -n wafflebase exec deploy/wafflebase -- printenv
      WAFFLEBASE_TEMPLATE_REVIEWER_IDS YORKIE_AUTH_WEBHOOK_ENFORCE` prints a
      list containing `1` and the literal `true` (set by devops#391). Both
      commands refuse to start otherwise.
- [ ] User 1 still manages the documents (document author or workspace
      owner); `TemplateSync` checks `assertCanManage` per seed:
      `SELECT count(*) FROM "Document" WHERE "workspaceId" = '<WS>' AND
      "authorID" = 1 AND "deletedAt" IS NULL;` (≥ 38).
- [ ] The Yorkie **event** webhook (`DocumentRootChanged`) reaches the
      backend. `sync:templates` writes each document, then waits up to
      `--event-timeout` (default 30s) for the listing's watermark to advance;
      with no event it fails closed and approves nothing. **`sync:templates`
      has never run against production** (the v0.6.17 re-publish is
      unverified), so treat the first seed as the canary: pass one slug
      first.
- [ ] Production `DATABASE_URL` is a session-mode connection (sync takes a
      `pg_try_advisory_lock` on a dedicated connection).
- [ ] Thumbnails are rendered from the **same commit as the deployed
      image**: sync refuses a thumbnail whose `contentHash` differs from the
      catalogue compiled into the pod.

### 1. Inventory (read-only)

```sql
SELECT d.type, count(*) AS docs, count(l.id) AS listed
FROM "ShareLink" s
JOIN "Document" d ON d.id = s."documentId"
LEFT JOIN "TemplateListing" l ON l."documentId" = d.id
WHERE s."createdBy" = 1 AND s.role = 'viewer' AND s."expiresAt" IS NULL
  AND s."createdAt" >= '2026-11-20' AND s."createdAt" < '2026-11-21'
  AND d."workspaceId" = '<WS>'
GROUP BY d.type;
-- expect slides 20, note 2, sheet 7, doc 4, board 5; listed 0 everywhere
```

### 2. Revoke the orphaned preview links

`TemplateService.publish` reuses `existing?.shareLinkId` and otherwise mints
a new viewer link. The listings are gone, so the re-publish mints 38 new
links and the old 38 are referenced by nothing — yet each still grants
anonymous read of its document to anyone holding the old token. Delete them
(safe before or after step 3: the filter is "no listing points at it").

```sql
BEGIN;
DELETE FROM "ShareLink" s
USING "Document" d
WHERE d.id = s."documentId"
  AND d."workspaceId" = '<WS>'
  AND s."createdBy" = 1 AND s.role = 'viewer' AND s."expiresAt" IS NULL
  AND s."createdAt" >= '2026-11-20' AND s."createdAt" < '2026-11-21'
  AND NOT EXISTS (
    SELECT 1 FROM "TemplateListing" l WHERE l."shareLinkId" = s.id);
-- expect DELETE 38 (before step 3); anything else → ROLLBACK and look
COMMIT;
```

### 3. Slides + note: `sync:templates` (22 seeds)

On a workstation, at the deployed tag:

```bash
git checkout <deployed tag>
pnpm install
pnpm --filter @wafflebase/frontend exec playwright install chromium
pnpm backend template:dump --out /tmp/wb-catalog.json
pnpm frontend render:thumbnails /tmp/wb-catalog.json --out /tmp/wb-thumbs
kubectl -n wafflebase cp /tmp/wb-thumbs <pod>:/tmp/wb-thumbs
```

In the pod (from `dist`, as `seed:templates` ran in v0.6.16; an absolute
`--thumbnails` path, since it resolves against the working directory):

```bash
# canary: one slides seed first
kubectl -n wafflebase exec -it <pod> -- node dist/template/seed/sync-templates.js \
  --author 1 --workspace 73683a4f-ddd3-4740-befd-8c4c92a4cc12 \
  --thumbnails /tmp/wb-thumbs <one-slides-slug>
# then everything
kubectl -n wafflebase exec -it <pod> -- node dist/template/seed/sync-templates.js \
  --author 1 --workspace 73683a4f-ddd3-4740-befd-8c4c92a4cc12 \
  --thumbnails /tmp/wb-thumbs
```

Expect 22 published; sheet/doc/board skipped (no thumbnail → "publish with
`register:templates`"); 4 form seeds skipped ("not seeded"). On the
first-publish path sync replaces each document's whole root with the
catalogue content. It is idempotent: re-run after any failure.

### 4. Sheet + doc + board (16 seeds)

No offline renderer yet, so these need the in-editor thumbnail capture.

**A — browser, as in v0.6.16 (preferred: no second backend holding
production secrets).** Print the card fields:

```bash
cd packages/backend && npx tsx -e "import {TEMPLATE_CATALOG} from './src/template/seed/catalog'; import {seedDocumentId} from './src/template/seed/seed-hash'; for (const s of TEMPLATE_CATALOG) if (['sheet','doc','board'].includes(s.content.kind)) console.log([s.slug, seedDocumentId(s.slug), s.content.kind, s.category, s.tags.join(', '), s.description].join('\t'))"
```

Signed in to https://wafflebase.io as user 1, per document: open it → Share
→ description → **Publish as template** → wait for the thumbnail → category
+ tags → Save → **Submit for review**. Then approve all 16 at
`/admin/templates`.

**B — `register:templates`** (not in the pod: Playwright and Chromium are
not in the image). On a workstation at the deployed tag, with production's
env (`DATABASE_URL` through a port-forward, the JWT secret so the minted
session cookie validates, Yorkie and image-storage settings,
`WAFFLEBASE_TEMPLATE_REVIEWER_IDS`, `YORKIE_AUTH_WEBHOOK_ENFORCE=true`):

```bash
pnpm --filter @wafflebase/frontend exec playwright install chromium
pnpm backend register:templates:build --author 1 --frontend https://wafflebase.io
```

It has no `--workspace` flag (documents are found by `seedDocumentId(slug)`),
and without `--reset` a seed with no listing takes the publish path.

### 5. Verify

```bash
curl -s 'https://api.wafflebase.io/templates?scope=public&limit=50' | jq '.items | length'
# expect 38
```

- [ ] Step 1's query shows `listed` = `docs` for every type, and each card in
      the gallery has a thumbnail.
- [ ] Step 2's `DELETE` run as a `SELECT` returns 0 rows.
- [ ] `SELECT count(*) FROM "TemplateListing" l JOIN "Document" d ON d.id =
      l."documentId" WHERE l."workspaceId" <> d."workspaceId";` returns 0.

## Review

- Root cause confirmed from prod (read-only): 38 seed documents alive in
  Wafflebase Team, 0 listings, 0 seed records; logs show the bulk move, then
  `DELETE /workspaces/wafflebase-team`. Listing FK cascades on workspace.
- Fix: `followWorkspaceMove` in `document.service.ts` re-points listings in
  the move's transaction on both move paths. 392 document
  tests pass; the new ones fail with the fix stashed.
- Migration verified against local Postgres (BEGIN/ROLLBACK).
