# Scripts

Repository automation: the verification harness, the task-doc tooling, the
agent pipeline, and the git hooks. Nothing here is published — these run from
root `package.json` scripts, `.github/workflows/ci.yml`, or `.githooks/`.

Design: [harness-engineering.md](../docs/design/agent-pipeline/harness-engineering.md).

## Verification harness

`verify-self.mjs` and `verify-ci.mjs` are the two runners; the rest are
individual gates they (or CI, or a package script) invoke.

| Script | Entry point | Role |
|--------|-------------|------|
| `verify-self.mjs` | `pnpm verify:self` | The lane runner and the `pre-push` hook. Owns the lane graph (builds, typechecks, tests, per-package checks), writes `.harness-reports/`. |
| `verify-ci.mjs` | `pnpm verify:ci` | The runner for lanes that need services — browser and integration. |
| `verify-queue.mjs` | `pnpm verify:fast`, `pnpm verify:self` | Runs its command when no other local verify run is active on the machine, so parallel sessions wait for each other instead of starving each other's tests. A no-op in CI. |
| `changed-areas.mjs` | — | Resolves which lanes a change can possibly affect. One resolver, two consumers: `verify-self.mjs` and `ci.yml`'s `changes` job, so they can never disagree. |
| `failure-summary.mjs` | — | Turns a failed lane's output into the one line `.harness-reports/<lane>.json` and the CI job summary show. Parses TAP and `node --test`'s spec reporter before falling back to a scan, so the summary names the test that failed rather than the first line containing the word "error". Separate from `verify-self.mjs` because importing that module runs the suite. |
| `verify-browser-lanes.mjs` | — | Browser lane for `verify-ci.mjs`; degrades to a skip when Playwright is unavailable. |
| `verify-frontend-chunks.mjs` | `pnpm verify:frontend:chunks` | Enforces the frontend chunk-count and per-chunk KB budgets from `harness.config.json`. |
| `verify-dts-entries.mjs` | `pnpm verify:dts` | Asserts each engine package's published type entry actually resolves. Consumers set `skipLibCheck`, so a holey `dist/` would otherwise degrade to `any` silently. |
| `verify-entropy.mjs` | `pnpm verify:entropy` | Dead code (knip), dead links out of `docs/design/*.md`, and dependency freshness. |
| `verify-doc-index.mjs` | `pnpm verify:doc-index` | The complement of the entropy link check: asserts every package, every design doc, and every **top-level** entry of `scripts/` is *reachable from* its index file. Files nested inside a listed directory are not demanded. |
| `verify-doc-links.mjs` | `pnpm verify:doc-links` | The third direction. Walks the documentation graph from `CLAUDE.md` / `AGENTS.md` / `README.md` and fails on a link that resolves to nothing — where `verify:doc-index` asks whether a file was ever introduced, this asks whether the path a reader is invited to follow leads anywhere. Archived task records are reached but never walked: a finished task's citations record what was true then, and gating them would mean editing history to keep a checker quiet. Extensionless targets resolve through `.md` and `index.md`, and site-absolute `/foo` targets are skipped — both would otherwise report working documentation-site navigation as broken. |
| `verify-docs-paths.mjs` | `pnpm verify:docs-paths` | Refuses any file under `docs/` that is not a design document (`docs/design/`), a task record (`docs/tasks/`) or `docs/README.md`. Reads git's index, so it catches a staged file in the pre-commit hook (through `verify:fast`) and the tree in CI (a `verify:self` lane). |
| `verify-instruction-budget.mjs` | `pnpm verify:instruction-budget` | Caps what every Claude Code session is made to load — `CLAUDE.md`, its `@` imports (recursively), and `.claude/rules/*.md` without a `paths:` filter — at 30,000 characters (`INSTRUCTION_BUDGET_CHARS` overrides). Past 150k Claude Code drops files, which once cost the engine READMEs in favour of the backend env reference. Reference material belongs behind a plain path, area rules behind `paths:`, procedures in skills. |
| `verify-integration.mjs` | `pnpm verify:integration` | DB-backed integration suites. |
| `verify-integration-local.mjs` | `pnpm verify:integration:local` | The same against a local Postgres. |
| `verify-integration-docker.mjs` | `pnpm verify:integration:docker` | Brings up Postgres in Docker, then runs the above. |
| `verify-integration-repeat.mjs` | `pnpm verify:integration:repeat` | Repeats the integration suites to surface flakes. |
| `run-browser-tests-docker.sh` | `pnpm verify:browser:docker` | Runs the visual/interaction suites in Docker so font rendering matches CI. |

## Task docs

| Script | Entry point | Role |
|--------|-------------|------|
| `tasks-index.mjs` | `pnpm tasks:index` | Regenerates `docs/tasks/README.md` from the task files. Never hand-edit that index. |
| `tasks-archive.mjs` | `pnpm tasks:archive` | Moves completed task pairs from `docs/tasks/active/` to `archive/`, then reindexes. Keys on unchecked boxes only, so read a todo's Review section before trusting it. |

## Directories

| Directory | Contents |
|-----------|----------|
| [`agent/`](agent/) | The autonomous issue → PR pipeline's core: review panel, fixer and loop tooling. A **standalone npm package outside the pnpm workspace**, so `pnpm verify:fast` never reaches it — the `agent:tests` lane in `verify-self.mjs` is what runs its suites. It is a copy of yorkie's shared harness core, written by its `sync.mjs` and checked by `npm run check:upstream`, so nothing wafflebase-only belongs in it: wafflebase's half is `.github/agent-harness/`. |
| [`agent-arms/`](agent-arms/) | wafflebase's own agent features beside that core: the issue hunters and their charters, harvest, spec-to-pr, cache-report, auth-smoke. They import the core and load its npm packages through `core-deps.mjs`; the `agent-arms:tests` lane runs their suites. |
| [`ci/`](ci/) | What CI's consumers run on CI's output. `summarize-ci.mjs` renders the lane reports `ci.yml` uploads as `ci-lane-reports` into the CI-fix agent's diagnosis, with the shared harness's contract: `--dir <path>`, and silent (exit 3) unless a lane failed. `merge-lane-reports.mjs` folds the per-group `ci-lane-reports-<id>` artifacts of the parallel verify-self jobs into that one artifact. Suites in `test/`. |
| `hooks/` | Shell hooks wired into `.claude/settings.json` and run by Claude Code (`session-prime.sh`, `guard-generated-files.sh`, `require-ai-disclosure.sh`, `check-arch-boundary.sh`, `post-task-reminder.sh`). Distinct from `.githooks/`, which git runs. |
| `test/` | `node --test` suites for the top-level scripts above, run by the `scripts:tests` lane in `verify-self.mjs`. Nothing else reaches them — `pnpm verify:fast` does not. |
