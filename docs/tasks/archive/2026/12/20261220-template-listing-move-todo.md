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

- [~] This PR is deployed (migration applied, move fix live), so the
      recovered listings cannot be cascaded away again the same way. — moot: the 2026-12-20 recovery published listings by hand, not via `sync:templates`.
- [~] `kubectl -n wafflebase exec deploy/wafflebase -- printenv
      WAFFLEBASE_TEMPLATE_REVIEWER_IDS YORKIE_AUTH_WEBHOOK_ENFORCE` prints a
      list containing `1` and the literal `true` (set by devops#391). Both
      commands refuse to start otherwise. — moot: the 2026-12-20 recovery published listings by hand, not via `sync:templates`.
- [~] User 1 still manages the documents (document author or workspace
      owner); `TemplateSync` checks `assertCanManage` per seed:
      `SELECT count(*) FROM "Document" WHERE "workspaceId" = '<WS>' AND
      "authorID" = 1 AND "deletedAt" IS NULL;` (≥ 38). — moot: the 2026-12-20 recovery published listings by hand, not via `sync:templates`.
- [~] The Yorkie **event** webhook (`DocumentRootChanged`) reaches the
      backend. `sync:templates` writes each document, then waits up to
      `--event-timeout` (default 30s) for the listing's watermark to advance;
      with no event it fails closed and approves nothing. **`sync:templates`
      has never run against production** (the v0.6.17 re-publish is
      unverified), so treat the first seed as the canary: pass one slug
      first. — moot: the 2026-12-20 recovery published listings by hand, not via `sync:templates`.
- [~] Production `DATABASE_URL` is a session-mode connection (sync takes a
      `pg_try_advisory_lock` on a dedicated connection). — moot: the 2026-12-20 recovery published listings by hand, not via `sync:templates`.
- [~] Thumbnails are rendered from the **same commit as the deployed
      image**: sync refuses a thumbnail whose `contentHash` differs from the
      catalogue compiled into the pod. — moot: the 2026-12-20 recovery published listings by hand, not via `sync:templates`.

### 1. Inventory (read-only)

The seed set is identified by id, not by a filter: the 38 non-form seed
document ids (`seedDocumentId(slug)` over `TEMPLATE_CATALOG`), and the 38
preview links the 2026-11-20 publish minted for them — one per document,
captured from production read-only on 2026-12-20. Define both at the top of
every psql session that runs a step below:

```sql
CREATE TEMP TABLE seed_docs (id text PRIMARY KEY);
INSERT INTO seed_docs VALUES
  ('88d23516-225e-5b7c-911a-ea882d767f70'),
  ('c209c206-5c2e-5208-b163-deb3d4b0a670'),
  ('a2aab9e5-9b1e-59c3-bccf-25e8aa723417'),
  ('7c4c9cd9-14f2-591d-bf60-6ecc3ce06af9'),
  ('da07a981-9f05-591e-b9b1-f96b6b61c678'),
  ('1ed21f70-7ebd-5f57-b183-5df90e9c945e'),
  ('8c27bdcb-fa9f-52bf-8bd1-3e64d1264900'),
  ('51cb2995-7f4a-5215-a2a2-cd0da87cdb0a'),
  ('60d266fa-1850-56cb-9189-e7b11f4d9db9'),
  ('ea379e83-c418-5cfc-ad27-c1fb67064996'),
  ('5af35619-bb07-5dd2-b18f-a8ce4377058d'),
  ('45fbb2f3-c325-579a-9d0b-9f4c480e40fb'),
  ('4bf46025-79f4-527e-a0ef-78f8d9d36e85'),
  ('8edd8903-11e1-538d-b762-cab18469454f'),
  ('19b7cfbd-d328-5cb1-bf59-833a5792919d'),
  ('16d1801d-8695-5201-9a47-bd9ce0b434ec'),
  ('af929bbc-bff9-5b92-9ccc-6137b592c610'),
  ('f35e1659-bf24-501a-99be-8d28ff060df9'),
  ('410e0eb5-d5ca-5d03-9452-aae48bb65c02'),
  ('596dde1e-6704-514e-afdd-f83649091c24'),
  ('d8a1214d-3181-563f-93ba-09a081fe10e9'),
  ('3e957868-ac1e-5927-b7a3-bb7aa12e9a12'),
  ('a1b03e06-5ad8-54f1-a40f-7d99e4f0fb8b'),
  ('9054ee1f-9091-50ed-b7e8-ebbc9d1e002a'),
  ('8ca35ffd-276e-5ef1-a4d8-e3b3c17d6672'),
  ('115bcb54-02d2-5e8e-8eaa-091d431161d1'),
  ('6c0afc1e-3759-55c1-a48f-b1ff8b224fb8'),
  ('9b69e6c3-9f7f-5dc9-b916-c389fb6c148a'),
  ('2cd2ef85-bcbb-51c8-8a08-6019338c7df2'),
  ('4e5133f9-792e-5c55-bcbb-c5dc9f3751c1'),
  ('945e1b9e-7bf3-5667-bf0b-8b29965dc675'),
  ('7572fcac-90cf-5942-be4e-ece76023e54d'),
  ('bab2d822-4172-557d-b597-1d5f9f5af448'),
  ('1262ce28-34cf-5eb8-9ee4-61e84f1bcaa6'),
  ('a1e92258-9d41-5ee8-b820-411ae593fba0'),
  ('319a984b-cb5f-5dc9-8ae8-b2576f4da8db'),
  ('420e3eb0-69a9-56cc-9001-e3f819d0c7f7'),
  ('e5629530-66bb-5a88-bb6a-312d358569f8');
CREATE TEMP TABLE seed_links (id text PRIMARY KEY);
INSERT INTO seed_links VALUES
  ('02c19876-1d2c-4811-bc5c-7a7c69201eca'),
  ('0a2026c6-fe40-49e4-81d6-3df73751132b'),
  ('237338bf-e979-4e44-bb40-549c941005a1'),
  ('24793674-a8d4-49ba-8738-41557c76cab2'),
  ('33823899-14fe-4f4c-a0cf-4e4f08cf931c'),
  ('3c5d08de-4b15-4e10-927e-0e9d8b95cb6c'),
  ('4b3ec81c-8518-49b6-aa22-f7a38bb0f359'),
  ('4c57b9cf-3367-4d4a-a33b-d11d799ea7d2'),
  ('4c7f7a58-3ee5-4e7f-926d-fb93bb239b84'),
  ('57cc32f5-260a-4300-8f9c-32fca410d8ef'),
  ('5dd6b6fb-2960-4121-904d-7348bb745c5f'),
  ('6241311c-849f-49eb-955d-3ec11118d0b8'),
  ('669e4402-bc24-489d-9368-42c3672f49cb'),
  ('71a95ac3-ff74-4b7a-ba6a-39fcf0001173'),
  ('7ceba46b-0003-4aa0-9547-6d910554e02d'),
  ('7d2caba5-9136-47db-bafe-50faf217fa7c'),
  ('7dcb5c50-16f8-4d85-9783-443a487075ff'),
  ('7df9e3d8-9a02-4d1f-9f67-c7df02749d68'),
  ('8523a4d4-bb97-40e9-a0ca-08360f01e688'),
  ('939ff25b-423c-4f7f-a7a3-76cbcb27e3f0'),
  ('9579a166-715c-4e24-9c8e-782c6f609240'),
  ('967a0d4f-22ed-4b94-ae7b-4ec1e239768c'),
  ('99259d05-b29e-4335-9846-8138c60395db'),
  ('9e99643d-d0df-4b32-9494-136c4e830576'),
  ('9fe98cd1-0193-4be6-8fda-d0441acac63f'),
  ('a50ee6c5-ba24-42d2-be46-18bf58b218a8'),
  ('a5477bfd-1001-46c5-a8a8-d725f45ec32c'),
  ('ad4850cd-8b32-40fc-a4e6-5351ab3d5e7f'),
  ('af1903f3-2cb0-41fd-86c4-daafbf71c2d3'),
  ('b9185fc3-0fda-4920-b2c3-88569f94c925'),
  ('c235724c-f318-4af1-a075-23504796278e'),
  ('c607d686-54b6-4812-8d37-9dd1e339dad7'),
  ('c67adfd6-76a9-4146-88c8-594676a3a256'),
  ('cc85a215-be61-4180-8321-6c486b017e6f'),
  ('d018e07e-1edb-43de-893f-a9d867e3ee95'),
  ('d9e750b5-9c27-4d93-98cb-bded5a3005f4'),
  ('dd0aa17d-58ba-4a3b-bd28-4ad20dfb710d'),
  ('f5af3656-ae27-4afa-a0f4-d7da39f0d630');
```

```sql
SELECT d.type, count(*) AS docs, count(l.id) AS listed
FROM seed_docs sd
JOIN "Document" d ON d.id = sd.id
LEFT JOIN "TemplateListing" l ON l."documentId" = d.id
WHERE d."workspaceId" = '<WS>' AND d."deletedAt" IS NULL
GROUP BY d.type;
-- expect slides 20, note 2, sheet 7, doc 4, board 5; listed 0 everywhere
SELECT count(*) FROM seed_links sl
JOIN "ShareLink" s ON s.id = sl.id
JOIN seed_docs sd ON sd.id = s."documentId";
-- expect 38: every captured link still exists and belongs to a seed document
```

### 2. Revoke the orphaned preview links

`TemplateService.publish` reuses `existing?.shareLinkId` and otherwise mints
a new viewer link. The listings are gone, so the re-publish mints 38 new
links and the old 38 are referenced by nothing — yet each still grants
anonymous read of its document to anyone holding the old token. Delete
exactly the captured links; the block aborts (and rolls back) unless it
deletes all 38 and none of them is referenced by a listing, so nothing is
committed on an unexpected count.

```sql
DO $$
DECLARE n int;
BEGIN
  IF EXISTS (SELECT 1 FROM "TemplateListing" l
             JOIN seed_links sl ON sl.id = l."shareLinkId") THEN
    RAISE EXCEPTION 'a captured link is referenced by a listing; stop';
  END IF;
  DELETE FROM "ShareLink" s USING seed_links sl WHERE s.id = sl.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 38 THEN
    RAISE EXCEPTION 'deleted % links, expected 38; rolled back', n;
  END IF;
END $$;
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

- [x] Step 1's first query (from `seed_docs`) shows `listed` = `docs` for
      every type, and each card in the gallery has a thumbnail. (checked 2026-12-20 on the public gallery API: every type listed, every card has a thumbnail)
- [~] `SELECT count(*) FROM "ShareLink" s JOIN seed_links sl ON sl.id = s.id;`
      returns 0. — not run; needs production SQL.
- [~] `SELECT count(*) FROM "TemplateListing" l JOIN "Document" d ON d.id =
      l."documentId" WHERE l."workspaceId" <> d."workspaceId";` returns 0. — not run; needs production SQL.

## Review

- Root cause confirmed from prod (read-only): 38 seed documents alive in
  Wafflebase Team, 0 listings, 0 seed records; logs show the bulk move, then
  `DELETE /workspaces/wafflebase-team`. Listing FK cascades on workspace.
- Fix: `followWorkspaceMove` in `document.service.ts` re-points listings in
  the move's transaction on both move paths. 392 document
  tests pass; the new ones fail with the fix stashed.
- Migration verified against local Postgres (BEGIN/ROLLBACK).
