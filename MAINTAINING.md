# Maintaining Wafflebase

This document describes the release process and maintenance procedures.

## Release Process

### Prerequisites

- Push access to the `main` branch
- GitHub CLI (`gh`) installed and authenticated
- npm publish token configured as `NPM_TOKEN` secret
- Docker Hub credentials configured as `DOCKER_USERNAME` / `DOCKER_PASSWORD` secrets
- MCP Registry key configured as `MCP_REGISTRY_PRIVATE_KEY` secret (hex ed25519
  seed; its public key is `packages/frontend/public/.well-known/mcp-registry-auth`)

### 1. Pre-release Checks

Make sure `main` is clean and all CI checks pass:

```bash
git checkout main
git pull origin main
pnpm verify:self
```

### 2. Update Version Numbers

Bump the version in all packages that will be published:

```bash
# Root
# packages/cli/package.json (published to npm)
# packages/backend/package.json (if applicable)
```

Bump `packages/backend/mcp-registry/server.json` to the same version: the
MCP Registry workflow refuses a release whose tag does not match it.

Bump `plugins/chatgpt/plugin.json` too, and update what it says when the MCP
tools changed: the listing, the onboarding skill, and the review cases (exactly
five positive and three negative). Write `release_notes` against the version
live in the ChatGPT directory, not the previous release.
`scripts/test/chatgpt-plugin.test.mjs` fails until the version matches.

Bump `appVersion` in `charts/wafflebase/Chart.yaml` to `vX.Y.Z`, and the tag the
Kubernetes guide clones (`packages/documentation/developers/self-hosting/kubernetes.md`).
Nothing else updates them, and the chart runs the images of that tag.

The Claude Code plugin (`plugins/wafflebase/`) ships in lockstep with the
CLI: its `version`, its command-safety table and its reference docs are
generated from `packages/cli`. Regenerate them after bumping the CLI —
`pnpm cli test` fails until you do:

```bash
pnpm cli build:plugin
```

Commit and push the version bump:

```bash
git add -A
git commit -m "Bump version to vX.Y.Z"
git push origin main
```

### 3. Create a GitHub Release

1. Go to https://github.com/wafflebase/wafflebase/releases/new
2. Click **"Choose a tag"** and type `vX.Y.Z` to create a new tag on publish
3. Set the target branch to `main`
4. Set the release title to `vX.Y.Z`
5. Click **"Generate release notes"** to draft notes from merged PRs
6. Rewrite the auto-draft into the format described in
   [Release Notes Format](#release-notes-format) below
7. Click **"Publish release"**

### Release Notes Format

Release notes are hand-written in English following the structure
established by recent releases (`v0.3.6`, `v0.3.7`, `v0.4.0`). Use
GitHub's auto-generated draft as a checklist of merged PRs, then
rewrite into the template:

```text
## Highlights

- **<headline 1>** — one-sentence framing of the biggest user-facing change.
- **<headline 2>** — second headline if there is another major theme.
- ~3–5 bullets total; keep them user-facing, skip internal refactors.

## <Area 1 — e.g. Slides — PPTX import>

- Short description of the change (#PR)
- ...

## <Area 2 — e.g. Sheets / Formulas>

- ...

## Contributors

Thanks to everyone who contributed to this release:

- @hackerwins
- @<contributor> — #<PR>, #<PR>
- @<first-timer> — #<PR> 🎉 first contribution

---

**Full Changelog**: https://github.com/wafflebase/wafflebase/compare/<prev-tag>...<this-tag>
```

Style rules:

- **Group by area, not by PR**. Common area headings: `Slides`,
  `Sheets / Formulas`, `Docs`, `CLI / REST API`, `Infrastructure`.
  When an area has a clear theme, qualify it (e.g. `Slides — PPTX
  import`, `Slides — Mobile`, `Slides — Editing & UX`). One bullet
  per shipped change, ending with `(#NNN)` linking to the PR.
- **Highlights are user-facing**. Skip doc-only changes, internal
  refactors, CI/lint cleanups, and test reorganisations from
  `## Highlights`. They may still appear under area sections if they
  carry user-visible weight (e.g. a new package surface).
- **Contributors section is required**. List every non-bot author of
  a merged PR between the previous and current tag. Order: maintainer
  (`@hackerwins`) first, then everyone else alphabetically by login.
  Mark first-time contributors with `🎉 first contribution`. The
  maintainer line carries no PR list (too noisy); everyone else gets
  their PR numbers after an em-dash.
- **Identify first-time contributors** by checking whether each login
  has any commits before the previous tag:

  ```bash
  # Replace v0.X.Y with the previous tag.
  for u in <login1> <login2>; do
    count=$(git log v0.X.Y --author="$u" --oneline | wc -l | tr -d ' ')
    echo "$u: pre-tag commits=$count"
  done
  ```

  A count of `0` means it is their first merged contribution — mark
  them with `🎉 first contribution`.
- **Full Changelog** link at the bottom always uses the compare URL
  between the previous and current tag.

Useful commands while drafting:

```bash
# All PRs merged since the last tag, with authors:
gh pr list --state merged --base main \
  --search "merged:>=<YYYY-MM-DD-of-last-tag>" \
  --json number,title,author --limit 200

# Unique authors since the last tag:
git log <prev-tag>..HEAD --pretty=format:'%an|%ae' | sort -u

# Plain commit list for sanity:
git log <prev-tag>..HEAD --oneline
```

### 4. What Happens Automatically

Creating a GitHub release triggers these workflows:

| Workflow | Artifact | Tag |
|----------|----------|-----|
| `npm-publish.yml` | `@wafflebase/cli` on npm | version from `packages/cli/package.json` |
| `docker-publish.yml` | `yorkieteam/wafflebase` and `yorkieteam/wafflebase-web` on Docker Hub | `vX.Y.Z` + `latest` |
| `mcp-registry-publish.yml` | `io.wafflebase/wafflebase` on the MCP Registry | version from `packages/backend/mcp-registry/server.json` |
| `chatgpt-plugin-release.yml` | `wafflebase-chatgpt-plugin.zip` on the GitHub release | version from `plugins/chatgpt/plugin.json` |

To publish the MCP Registry entry by hand (the workflow failed, or the key
rotated), with the key file at `~/.config/wafflebase/mcp-registry-key.pem`:

```bash
(cd packages/backend/mcp-registry && MCP_PRIVATE_KEY=$(openssl pkey -in ~/.config/wafflebase/mcp-registry-key.pem -outform DER | tail -c 32 | xxd -p -c 64) mcp-publisher login http --domain wafflebase.io && mcp-publisher publish --skip-existing)
```

The login token is short-lived, so log in right before publishing.

The frontend is deployed to GitHub Pages on every push to `main` (not tied to releases).

### 5. Post-release Verification

After the workflows complete, verify the artifacts:

```bash
# Check npm package
npm info @wafflebase/cli

# Check Docker image
docker pull yorkieteam/wafflebase:vX.Y.Z
```

### 6. Submit the ChatGPT plugin

The ZIP is attached to every release, but it reaches users only after someone
submits it in the [OpenAI portal](https://platform.openai.com/plugins) and
OpenAI approves it. Deploy the release to production first: the portal scans
the live MCP server.

1. Skip this release if a review is still open. A plugin has one active review
   at a time, and cancelling it to upload a newer ZIP starts over. Also skip it
   if `plugins/chatgpt/` changed only its version since the last submission.
2. If the tools changed, press **Rescan** on the MCP tab and settle what it
   flags. New tools stay hidden from users until they are approved.
3. Check that the reviewer account signs in and does not expire during the
   review (`REVIEW_LOGIN_ACCOUNTS`, 31 days at most).
4. Run the five positive review prompts in ChatGPT with that account.
5. Download the ZIP and check that it holds what the tag does, since anyone who
   can edit the release can replace an asset. `diff` prints nothing when it
   matches:

   ```bash
   TAG=vX.Y.Z; d=$(mktemp -d); mkdir "$d/zip" "$d/tag"
   gh release download "$TAG" -p wafflebase-chatgpt-plugin.zip -D "$d"
   unzip -q "$d/wafflebase-chatgpt-plugin.zip" -d "$d/zip"
   git fetch origin tag "$TAG" && git archive "$TAG:plugins/chatgpt" | tar -x -C "$d/tag"
   diff -r "$d/tag" "$d/zip" && echo "$d/wafflebase-chatgpt-plugin.zip"
   ```
6. Press **Upload new version**, choose that ZIP, and submit it. Leave the published version up; the new one replaces
   it when you publish it after approval.

### 7. Announce

Write release notes on the GitHub release page. `--generate-notes` creates a
draft from merged PRs — review and edit before publishing if needed.

## Ongoing Maintenance

### Docker Image

- Every push to `main` publishes `yorkieteam/wafflebase:latest`
- Release tags also publish a versioned tag (e.g., `v0.1.0`)

### CLI Package

- Published only on GitHub release events
- Version is read from `packages/cli/package.json`

### Frontend

- Deployed to GitHub Pages (`wafflebase.io`) on every push to `main`
- CNAME configured in the `publish-ghpage.yml` workflow
- `gh-pages` keeps no history (one commit, replaced on every deploy); its message
  names the `main` commit that was built. To roll back, revert on `main` and
  let it redeploy. Do not block force pushes on this branch: the deploy needs
  them.

### Merge queue

Off. A queued squash ignores `gh pr merge --subject/--body-file` and uses the
repository's default message, so it cannot carry `main`'s hand-written squash
bodies or the pipeline's effort block (`maintainer-merge` skill). Merges were
bypassing it with `--admin`, which also skips required review and checks.

The `merge_group` trigger in `ci.yml` stays; it is inert while the queue is off.
The runbook and recommended settings for turning it back on are in git history
(`git log -S"Require merge queue" -- MAINTAINING.md`).
