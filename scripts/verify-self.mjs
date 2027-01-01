import { spawn } from "node:child_process";
import { extractFailureSummary } from "./failure-summary.mjs";
import { readHeadSha } from "./agent/git-env.mjs";
import {
  laneOrderViolations,
  resolve as resolveChangedAreas,
  selectGroupLaneNames,
} from "./changed-areas.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const reportDir = path.resolve(repoRoot, ".harness-reports");

// LANE GROUPS. Every lane has exactly one home `group`. With no group set —
// the `pre-push` hook, and anyone typing `pnpm verify:self` — every group runs,
// in one process, exactly as before groups existed. CI runs one job per group
// (`WAFFLEBASE_LANE_GROUP`), so the ~20-minute serial run becomes the longest
// group instead. A group also runs the lanes its own lanes `needs`, which is
// why the builds can run in more than one job; nothing else may.
//
// Balanced on run 48713244674's lane timings (seconds):
//   packages       ~305  sheets/docs/slides/board/cli/desktop checks, builds, dts
//   misc           ~325  agent/scripts/doc gates, arch, backend, notes, frontend
//                        lint/build/chunks, documentation, entropy (+ its builds)
//   frontend-test  ~500  core:build + frontend:test, split by `WAFFLEBASE_SHARD`
// `notes:check` and `backend:build` sit in `misc` only to even the two out:
// misc already builds what `backend:build` needs, for `verify:entropy`.
// See docs/design/agent-pipeline/harness-engineering.md#lane-groups.
const LANE_GROUPS = ["packages", "misc", "frontend-test"];

const LANES = [
  // Agent-harness unit tests. `scripts/agent` is a standalone npm package
  // OUTSIDE the pnpm workspace, so `pnpm verify:fast` never reaches it — without
  // this lane the panel's safety-critical suites (severity/checks/verifier) would
  // never run in CI. No build or SDK install needed (the SDK is lazy-imported),
  // so it runs first and fails fast on a regression in the gate itself.
  //
  // RECURSIVE, and single-quoted so NODE expands the pattern rather than `sh`.
  // Both halves are load-bearing. The glob used to be a flat `*.test.mjs`, which
  // silently matched nothing in any subdirectory. And node's own globber skips
  // `node_modules`, which `sh` does not: the `deps` job runs `npm ci` inside
  // `scripts/agent`, so an sh-expanded `**` would start running third-party
  // test files. `scripts/test/test-lane.test.mjs` runs this line's invocation
  // in a fixture tree and asserts it reaches every depth and skips
  // `node_modules`.
  //
  // WHY A TIMEOUT FLAG. On 2026-08-06 run 31073290840 printed `ok 1` .. `ok 305`,
  // went silent 2.3s in, and sat there for 31.5 minutes until a human with write
  // access cancelled it by hand; teardown then reported six orphan processes
  // (node, sh, node, sh, node, node). It never printed a `# tests` summary, and
  // the same lane at that same commit prints 1180 of them locally — so the
  // suite did NOT complete: 875 tests never reported. The offending change is
  // reverted, and the log does not say which of two mechanisms stalled it:
  // a test that hung while running, or a test FILE whose tests all finished
  // while a child process it spawned kept its process alive. Reproducing both
  // shapes together showed neither flag alone ends both — `--test-timeout` names
  // the hung test and then hangs on the leaked child; `--test-force-exit` never
  // fires, because a hung test never "finishes". Both flags shipped together for
  // that reason; only the timeout survives, for the reason below.
  //
  //   --test-timeout=180000  cancels a test that hangs WHILE RUNNING and NAMES
  //     it with its file and line, so the next one diagnoses itself.
  //     Deliberately loose: a flaky timeout on a loaded runner would be worse
  //     than the hang it guards. The budget is per FILE, not per case: `--test`
  //     runs each file in its own process and that process is one test to the
  //     timeout. It was 60s when the slowest file took a few seconds.
  //     `install-deps.test.mjs` (#1142) spawns the install a few dozen times
  //     and takes ~75s on an idle macOS machine, longer under load, so 60s
  //     failed local pre-push runs while CI on Linux passed. 180s is ~2.4x
  //     that file and still names a hang well inside `ci.yml`'s
  //     `timeout-minutes`.
  //
  //   --test-force-exit  WAS here and has been REMOVED, because it truncated the
  //     very reports this lane exists to produce. It exits the runner once every
  //     known test has finished — but that exit does not wait for the per-file
  //     child results to finish arriving, so whole files' results were dropped.
  //     Silently: a result that never arrives cannot fail, so the lane printed
  //     `# fail 0` and went green having run less than it claimed. Six
  //     consecutive Node 22 runs of the full glob reported 1468, 1410, 1427,
  //     1460, 1411 and 1434 tests — up to 58 missing, and on one run every test
  //     in `harvest.test.mjs`, a file unrelated to anything being changed. When
  //     the same truncation landed mid-message instead of between files it
  //     surfaced as the since-removed `eval/run.test.mjs` dying with "Unable
  //     to deserialize cloned data": that is the CI failure seen on #736 and
  //     twice on #742, each time cleared by a re-run, each time costing a
  //     maintainer the question "is this my change?".
  //
  //     Removing it costs nothing measurable. Without the flag the same glob
  //     completes in 8-13s and reports the full 1468 every time (6/6 runs, exit
  //     0, no orphans). The hang it was added for is still bounded, by the two
  //     mechanisms that actually bound it: `--test-timeout` above names a test
  //     that hangs WHILE RUNNING, and `ci.yml`'s `timeout-minutes` bounds the
  //     rest. That was already true when the flag shipped — the note here said so
  //     ("it only fires when the runner learns the tests finished, which a child
  //     spawned `stdio: \"inherit\"` prevents … Only `ci.yml`'s `timeout-minutes`
  //     bounds that one"), which is the case it was reached for and the one case
  //     it never covered. `reapLaneGroup` below still cleans up orphans.
  //
  // THE REMAINING FLAG GOES BEFORE `--test`. Put it after and node reads it
  // as a FILE to run. `scripts/test/test-lane.test.mjs` asserts the order.
  //
  // `npm ci` FIRST, from the committed lockfile and with lifecycle scripts off:
  // the shared core's suites may import its own packages (`trusted-cache.test.mjs`
  // parses workflows with `yaml`, a devDependency), the way yorkie's
  // `agent-scripts.yml` installs before it runs them. Without it the lane fails
  // in CI, where nothing else installs `scripts/agent`, while passing on any
  // machine that happens to have `scripts/agent/node_modules`.
  {
    name: "agent:tests",
    cmd: "cd scripts/agent && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error && node --test-timeout=180000 --test '**/*.test.mjs'",
    group: "misc",
    tags: ["agent"],
  },
  // wafflebase's own agent arms (hunters, harvest, spec-to-pr, …),
  // which live beside the core rather than in it: `scripts/agent` is a
  // byte-identical copy of yorkie's shared harness core, whose sync deletes any
  // file the upstream lacks. The same invocation for the same reasons as above,
  // It runs AFTER `agent:tests`: the arms load the core's packages through
  // `core-deps.mjs`, and that lane's `npm ci` replaces
  // `scripts/agent/node_modules` while it runs.
  // `scripts/test/test-lane.test.mjs` holds both lanes to the shape above.
  {
    name: "agent-arms:tests",
    cmd: "cd scripts/agent-arms && node --test-timeout=180000 --test '**/*.test.mjs'",
    group: "misc",
    tags: ["agent"],
    needs: ["agent:tests"],
  },
  // Top-level harness scripts (`scripts/*.mjs`), whose suites live in
  // `scripts/test/`. NOTHING RAN THESE BEFORE THIS LANE. `agent:tests` above
  // covers `scripts/agent/` only — a standalone npm package outside the pnpm
  // workspace — and `pnpm verify:fast` reaches neither, so
  // `scripts/test/verify-entropy.test.mjs` sat in the repository for months
  // having never been executed by CI. It passes; that is luck, not evidence.
  //
  // Single-quoted so NODE expands the pattern rather than `sh`, for the reason
  // spelled out on `agent:tests` above: node's globber is recursive and skips
  // `node_modules`, so a suite added in a subdirectory later is picked up
  // instead of silently matching nothing.
  //
  // No selector on purpose, so it runs only on a full pass. Everything it tests
  // — `changed-areas.mjs`, `verify-*.mjs` — is in `harness.config.json`'s
  // `ci.ciConfig` list, and a change to any of those forces a full run anyway.
  // A new `scripts/foo.mjs` is unclassified, which also forces one.
  {
    name: "scripts:tests",
    cmd: "node --test-timeout=180000 --test 'scripts/test/**/*.test.mjs'",
    group: "misc",
  },
  // Repo-wide lint of `scripts/`, which is what `verify:fast` used to reach
  // first. Kept first here for the same reason: it is seconds long and catches
  // the class of mistake that would otherwise be found after a nine-minute build.
  { name: "lint:scripts", cmd: "pnpm lint:scripts", group: "misc", tags: ["agent"] },
  // Index coverage — every package, design doc and top-level script is
  // reachable from the README that introduces it. The complement of
  // `verify:entropy`'s dead-link pass, which walks links → disk and so cannot
  // see a file that was ADDED and never indexed (nothing points at it, so there
  // is no broken reference to find). `anyPkg` because a new package is exactly
  // the case it exists for; `docsProse` because a new design doc is the other.
  // Reads markdown and builds nothing, so it declares no `needs` and sits with
  // the other sub-second gates rather than after the builds.
  {
    name: "verify:doc-index",
    cmd: "pnpm verify:doc-index",
    group: "misc",
    anyPkg: true,
    tags: ["docsProse"],
  },
  // What may live under `docs/` at all: design documents and task records.
  // It was a block of `.githooks/pre-commit` alone, so CI never ran it and an
  // agent job, which does not wire the hooks, never did either. Same shape as
  // the gate above: reads git's index, builds nothing.
  {
    name: "verify:docs-paths",
    cmd: "pnpm verify:docs-paths",
    group: "misc",
    anyPkg: true,
    tags: ["docsProse"],
  },
  // The third direction on the same subject. `verify:doc-index` asks whether a
  // file was ever introduced; `verify:entropy` walks links out of the design
  // docs; this one walks the whole graph from CLAUDE.md and asks whether the
  // paths a reader is invited to follow lead anywhere. An index is a promise,
  // and the other two gates check that the promise exists, not that it holds.
  // Same shape as the gate above: reads markdown, builds nothing.
  {
    name: "verify:doc-links",
    cmd: "pnpm verify:doc-links",
    group: "misc",
    anyPkg: true,
    tags: ["docsProse"],
  },
  // What every Claude Code session is made to load: CLAUDE.md, its @imports
  // and unscoped `.claude/rules/`. Past 150k characters Claude Code drops
  // files, so this caps it well below. `docsProse` because CLAUDE.md is
  // root-level prose; a `.claude/**`-only change runs no lane by design, so a
  // new unscoped rule is caught by the pre-commit `verify:fast` instead.
  {
    name: "verify:instruction-budget",
    cmd: "pnpm verify:instruction-budget",
    group: "misc",
    anyPkg: true,
    tags: ["docsProse"],
  },
  // The tool table in the docs site's `developers/mcp.md` against the MCP
  // server's catalog in packages/backend/src/mcp/tools*.ts, read with the
  // TypeScript parser: no build, so it sits with the gates above. Either side
  // can drift the other, hence both packages.
  {
    name: "verify:mcp-tools",
    cmd: "pnpm verify:mcp-tools",
    group: "misc",
    pkgs: ["backend", "documentation"],
    tags: ["documentation"],
  },
  // The ChatGPT plugin package names MCP tools in its review cases and skill,
  // so a renamed tool must run its checks too, not only a full pass.
  {
    name: "verify:chatgpt-plugin",
    cmd: "pnpm verify:chatgpt-plugin",
    group: "misc",
    pkgs: ["backend"],
  },
  // The docs site's Korean pages against the English ones: headings, links,
  // tables and code. The file is in `scripts/test/`, so `scripts:tests` runs it
  // on a full pass too, but that lane has no selector and a docs-only change,
  // the one that makes the two drift, is not a full pass.
  {
    name: "verify:docs-ko",
    cmd: "pnpm verify:docs-ko",
    group: "misc",
    pkgs: ["documentation"],
    tags: ["documentation"],
  },
  // Import-boundary rules. Neither arch config sets `parserOptions.project`, so
  // both are pure syntactic lints and need no `dist/` — which is why they sit
  // above the builds rather than after them.
  { name: "arch:frontend", cmd: "pnpm frontend lint:arch", group: "misc", pkgs: ["frontend"] },
  { name: "arch:backend", cmd: "pnpm backend lint:arch", group: "misc", pkgs: ["backend"] },
  // core must build first — sheets/docs/slides/frontend all import
  // `@wafflebase/core` (geometry, tokens) from its gitignored `dist/`.
  { name: "core:build", cmd: "pnpm core build", group: "packages", pkgs: ["core"] },
  // Vitest over `src/`; nothing here imports the `dist/` this package produces,
  // so it declares no `needs`. Tagged `documentation` because
  // `test/tokens/docs-site-theme.test.ts` reads the docs site's theme and pins
  // its hand-copied brand colors to the palette: a theme-only edit is exactly
  // the change that test exists to catch.
  {
    name: "core:test",
    cmd: "pnpm core test",
    group: "misc",
    pkgs: ["core"],
    tags: ["documentation"],
  },
  {
    name: "sheets:build",
    cmd: "pnpm sheets build",
    group: "packages",
    pkgs: ["sheets"],
    needs: ["core:build"],
  },
  {
    name: "docs:build",
    cmd: "pnpm --filter @wafflebase/docs build",
    group: "packages",
    pkgs: ["docs"],
    needs: ["core:build"],
  },
  {
    name: "slides:build",
    cmd: "pnpm slides build",
    group: "packages",
    pkgs: ["slides"],
    needs: ["core:build", "docs:build"],
  },
  // Every consumer tsconfig sets `skipLibCheck: true`, so a `dist/` whose
  // declaration graph has holes typechecks green and degrades to `any`.
  // Assert the four packages just built above actually resolve.
  {
    name: "verify:dts",
    cmd: "node ./scripts/verify-dts-entries.mjs core sheets docs slides",
    group: "packages",
    pkgs: ["core", "sheets", "docs", "slides"],
    needs: ["core:build", "sheets:build", "docs:build", "slides:build"],
  },
  // WHAT USED TO BE ONE `verify:fast` LANE. That lane was a single `&&` chain
  // covering `lint:scripts`, four builds and eighteen per-package typecheck and
  // test invocations, reported as one pass/fail row taking most of the runner's
  // nine minutes. Two things were wrong with that. A failure anywhere in the
  // chain named the whole chain, so `.harness-reports/` — the artifact the agent
  // fixer reads to decide what broke — could say no more than "verify:fast
  // failed". And a chain cannot be selected against: `pnpm sheets test` and
  // `pnpm frontend lint` have nothing to do with each other, but no filter can
  // run one without the other while they share a lane.
  //
  // `pnpm verify:fast` is still the pre-commit gate: it is the one command a
  // human wants when the question is "is this committable", and `.githooks/pre-commit` runs it. The duplication between the two is
  // deliberate and cheap; the chain re-running `pnpm core build` is why these
  // lanes no longer do.
  //
  // Each `needs` below is the dependency the package actually resolves through
  // `exports` to a built `dist/`, established per package rather than assumed:
  //   * No engine package has tsconfig `paths`, so `@wafflebase/x` in
  //     sheets/docs/slides/board/cli resolves to that package's `dist/`.
  //   * The frontend aliases sheets/docs/notes/slides/board to their `src/` in
  //     `vite.config.ts` and does NOT alias core — so its lanes need `core:build`
  //     and nothing else.
  //   * The backend's jest `moduleNameMapper` maps every workspace import,
  //     core included, to `src/` — so `backend:test` needs no build at all.
  //     `backend:build` still does, because tsc resolves for real.
  {
    name: "sheets:check",
    cmd: "pnpm sheets typecheck && pnpm sheets test",
    group: "packages",
    coverageCmd: "pnpm sheets typecheck && pnpm sheets test --coverage",
    pkgs: ["sheets"],
    needs: ["core:build"],
  },
  {
    name: "docs:check",
    cmd: "pnpm --filter @wafflebase/docs typecheck && pnpm --filter @wafflebase/docs test",
    group: "packages",
    coverageCmd:
      "pnpm --filter @wafflebase/docs typecheck && pnpm --filter @wafflebase/docs test --coverage",
    pkgs: ["docs"],
    needs: ["core:build"],
  },
  {
    name: "slides:check",
    cmd: "pnpm slides typecheck && pnpm slides test",
    group: "packages",
    pkgs: ["slides"],
    needs: ["core:build", "docs:build"],
  },
  // notes reaches no BUILT workspace output, so this is the lane that can run
  // against a tree with nothing built.
  {
    name: "notes:check",
    cmd: "pnpm --filter @wafflebase/notes typecheck && pnpm --filter @wafflebase/notes test",
    group: "misc",
    pkgs: ["notes"],
  },
  {
    name: "board:check",
    cmd: "pnpm --filter @wafflebase/board typecheck && pnpm --filter @wafflebase/board test",
    group: "packages",
    pkgs: ["board"],
    needs: ["core:build", "docs:build", "slides:build"],
  },
  {
    name: "cli:check",
    cmd: "pnpm cli typecheck && pnpm cli test",
    group: "packages",
    coverageCmd: "pnpm cli typecheck && pnpm cli test --coverage",
    pkgs: ["cli"],
    needs: ["core:build", "docs:build", "slides:build"],
  },
  // The Rust crate is NOT built here: compiling Tauri needs the WebKit/GTK
  // development libraries (`webkit2gtk-4.1`, `javascriptcoregtk-4.1`), which
  // the Ubuntu runner does not have — a toolchain alone is not enough. So
  // this lane checks only what Node can see (the bundled page scripts and the
  // Tauri JSON config). The crate's own suite — the listener, the navigation
  // policy and the sign-in state machine — runs in `ci.yml`'s
  // `verify-desktop` jobs instead (macOS and Windows), where the webview is
  // the system's own and a toolchain is all the build needs.
  {
    name: "desktop:check",
    cmd: "pnpm --filter @wafflebase/desktop check",
    group: "packages",
    pkgs: ["desktop"],
  },
  // No `coverageCmd`, unlike the sheets/docs/cli lanes: backend coverage is
  // not a verdict (its `ci.yml` step carries `continue-on-error`), and this lane
  // is. Running coverage here would make it one; falling back to the plain
  // suite on failure would retry flaky tests until they pass. So `ci.yml` keeps
  // its own tolerated backend coverage step.
  { name: "backend:test", cmd: "pnpm backend test", group: "misc", pkgs: ["backend"] },
  { name: "frontend:lint", cmd: "pnpm frontend lint", group: "misc", pkgs: ["frontend"] },
  // `shardable`: under `WAFFLEBASE_SHARD=i/N` this lane runs vitest's
  // `--shard=i/N`, so CI can split its ~500s across parallel jobs.
  {
    name: "frontend:test",
    cmd: "pnpm frontend test",
    group: "frontend-test",
    pkgs: ["frontend"],
    needs: ["core:build"],
    shardable: true,
  },
  {
    name: "frontend:build",
    cmd: "pnpm frontend build",
    group: "misc",
    pkgs: ["frontend"],
    needs: ["core:build"],
  },
  {
    name: "verify:frontend:chunks",
    cmd: "pnpm verify:frontend:chunks",
    group: "misc",
    pkgs: ["frontend"],
    needs: ["frontend:build"],
  },
  // The backend imports `@wafflebase/board` (the agent board endpoints and
  // the board template seeds) through its `node` entry, so tsc needs board's
  // `dist/` the same way it needs slides'.
  {
    name: "board:build",
    cmd: "pnpm --filter @wafflebase/board build",
    group: "packages",
    pkgs: ["board"],
    needs: ["core:build", "docs:build", "slides:build"],
  },
  {
    name: "backend:build",
    cmd: "pnpm backend build",
    group: "misc",
    pkgs: ["backend"],
    needs: [
      "core:build",
      "docs:build",
      "sheets:build",
      "slides:build",
      "board:build",
    ],
  },
  {
    name: "cli:build",
    cmd: "pnpm cli build",
    group: "packages",
    pkgs: ["cli"],
    needs: ["core:build", "docs:build", "slides:build"],
  },
  // The VitePress docs site. NO LANE BUILT THIS BEFORE. `publish-ghpage.yml`
  // runs `pnpm build:all`, which builds it at DEPLOY time, so a broken docs site
  // failed the deployment rather than the pull request. That is survivable while
  // the deploy is unconditional and is not once the deploy waits on CI, so the
  // build moves in front of the merge.
  {
    name: "documentation:build",
    cmd: "pnpm documentation build",
    group: "misc",
    pkgs: ["documentation"],
    tags: ["documentation"],
  },
  // Repo-global by nature: knip's dead-code pass reasons over the whole import
  // graph, so an export can only be proven dead by looking at every package at
  // once. Hence `anyPkg` rather than a package list — any package change can
  // orphan an export somewhere else. `docsProse` is here because
  // `entropy.docStaleness` reads `docs/design`. It runs last because it is the
  // only lane that wants every `dist/` present.
  {
    name: "verify:entropy",
    cmd: "pnpm verify:entropy",
    group: "misc",
    anyPkg: true,
    tags: ["docsProse"],
    needs: [
      "core:build",
      "sheets:build",
      "docs:build",
      "slides:build",
      "board:build",
    ],
  },
];

const IS_POSIX = process.platform !== "win32";

/**
 * SIGKILL everything still in `pid`'s process group.
 *
 * Called once a lane has already exited, so the only members left are things it
 * leaked. `agent:tests` can leak: a test that spawns a child which outlives it
 * would otherwise run alongside every later lane and the coverage steps after
 * them. The 2026-08-06 incident's job teardown reported six such orphans. This
 * mattered more when `--test-force-exit` could end the runner mid-flight; it is
 * kept because the leak it cleans up is a property of the tests, not of that
 * flag, and a lane that ends on a timeout can still strand a child.
 *
 * Negative pid means "the group", which is why `runCommand` spawns detached: a
 * detached child is its own group LEADER, so its pid doubles as the group id.
 * Attached, it inherits this runner's group instead, its pid is not a group id
 * at all, and the signal lands on nothing (or on an unrelated group that
 * happens to hold that number). Verified by mutation — dropping `detached`
 * leaves the orphan running.
 *
 * Best-effort on purpose. ESRCH — the whole group already gone — is the normal
 * case and must not fail a lane that passed.
 */
function reapLaneGroup(pid) {
  if (!IS_POSIX || !pid) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone. Nothing to report and nothing to do.
  }
}

/**
 * Lane process groups that have not been reaped yet.
 *
 * `detached` also detaches the lane from the terminal's foreground group, so a
 * Ctrl-C that reaches this runner no longer reaches the lane. Forwarding it by
 * hand keeps the old behaviour: interrupting `pnpm verify:self` (this file is
 * the `pre-push` hook's entry point) still stops the build it started.
 */
const liveLaneGroups = new Set();
for (const [signal, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
]) {
  process.on(signal, () => {
    for (const pid of liveLaneGroups) reapLaneGroup(pid);
    process.exit(code);
  });
}

function runCommand(cmd, cwd) {
  return new Promise((resolve) => {
    const chunks = [];
    const proc = spawn("sh", ["-c", cmd], {
      cwd,
      stdio: ["inherit", "pipe", "pipe"],
      // See reapLaneGroup: its own process group is what makes the lane
      // reapable as a unit.
      detached: IS_POSIX,
    });
    const { pid } = proc;
    if (pid) liveLaneGroups.add(pid);

    proc.stdout.on("data", (data) => {
      process.stdout.write(data);
      chunks.push(data);
    });

    proc.stderr.on("data", (data) => {
      process.stderr.write(data);
      chunks.push(data);
    });

    // Reap on `exit`, NOT on `close`. `exit` fires when the lane's own process
    // ends; `close` waits for its stdout and stderr to close as well, and an
    // orphan that inherited those pipes holds them open indefinitely. Reaping
    // from `close` therefore never runs in the one case that most needs it —
    // measured: a lane that exits after backgrounding a pipe-holding child left
    // the orphan alive and the runner blocked past 20s, never reaching the next
    // lane. Killing the group here closes those pipes, which is what lets
    // `close` arrive at all.
    //
    // Reaping before the drain finishes costs nothing: bytes already written
    // sit in the pipe buffer and are still read after the writer dies. Only a
    // process still producing output *after* its own lane exited loses
    // anything, and that process is the leak.
    proc.on("exit", () => {
      liveLaneGroups.delete(pid);
      reapLaneGroup(pid);
    });

    // `close`, not `exit`, for the RESULT, so the lane's tail output is in
    // `chunks` before the report is written.
    //
    // Still not covered: a lane whose own process never exits — the
    // `stdio: "inherit"` case in the comment on `agent:tests` above, where the
    // test runner itself never learns its tests finished. Neither handler
    // fires, so nothing here bounds it; `ci.yml`'s `timeout-minutes` is the
    // only thing that does.
    proc.on("close", (exitCode) => {
      resolve({ exitCode: exitCode ?? 1, output: Buffer.concat(chunks).toString() });
    });
  });
}

function laneFileName(lane) {
  return lane.replaceAll(":", "-");
}

function writeLaneReport(report) {
  const filePath = path.resolve(reportDir, `${laneFileName(report.lane)}.json`);
  writeFileSync(filePath, JSON.stringify(report, null, 2) + "\n");
}

function writeSummary(results, totalStart) {
  const totalDurationMs = Date.now() - totalStart;
  // `some(fail)` and NOT `every(pass)`. The old form was equivalent only while
  // `skip` could not appear without a `fail` ahead of it — which is exactly what
  // `filtered` breaks. Under `every(pass)` a run where one lane was correctly
  // filtered and every other lane passed reports `overall: "fail"`, which would
  // have turned the whole point of this change into a red PR.
  const overall = results.some((r) => r.status === "fail") ? "fail" : "pass";
  const summary = {
    timestamp: new Date().toISOString(),
    overall,
    totalDurationMs,
    lanesRun: results.filter((r) => r.status === "pass" || r.status === "fail")
      .length,
    lanesFiltered: results.filter((r) => r.status === "filtered").length,
    lanesTotal: LANES.length,
    // Set only in a one-group CI job; `merge-lane-reports.mjs` folds the
    // jobs' summaries back into one whose `lanes` has no `elsewhere` rows.
    ...(laneGroup
      ? {
          group: laneGroup,
          shard: shard || null,
          lanesElsewhere: results.filter((r) => r.status === "elsewhere").length,
        }
      : {}),
    lanes: results.map(({ lane, status, durationMs }) => ({
      lane,
      status,
      durationMs,
    })),
  };
  writeFileSync(
    path.resolve(reportDir, "summary.json"),
    JSON.stringify(summary, null, 2) + "\n",
  );
  return summary;
}

/**
 * The commit HEAD points at, or `null` when that cannot be read (a vendored
 * copy or exported tarball, where the guard below does not apply).
 *
 * Read once before the lanes and again after each one. No lane may move the
 * developer's branch: a test that shells out to git and escapes its fixture
 * commits into THIS repository instead, on whatever branch is checked out,
 * replacing the branch tip. That happened — ten commits left a branch and the
 * resulting push read as deleting every file — and the only symptom was the
 * diff stat.
 *
 * Scoped via `readHeadSha` rather than trusting `cwd`, because this runner IS
 * the `pre-push` hook's entry point, and a hook is exactly where git exports
 * `GIT_DIR`. Reading `HEAD` with an inherited environment would let the guard
 * watch a different repository than the lanes can damage.
 *
 * Detects *net* movement of `HEAD` only. A lane that commits and resets back,
 * rewrites another ref, or mutates the index or stash is NOT covered; claiming
 * otherwise would be worse than the narrow guarantee, because it invites
 * trusting a green run.
 */
function readHead() {
  return readHeadSha(repoRoot);
}

// --- main ---

// A `needs` edge pointing forward is a lane whose prerequisite has not been
// built when it runs, and the selection closure cannot catch it — it would
// select both and still run them in this order. Refuse to start instead: a wrong
// answer here surfaces as a build error inside an unrelated package, which is
// the most expensive kind of failure to read.
const orderProblems = laneOrderViolations(LANES);
if (orderProblems.length > 0) {
  console.error("verify:self: the lane graph is inconsistent —");
  for (const problem of orderProblems) console.error(`  ${problem}`);
  process.exit(2);
}

// ONE TEST PASS, NOT TWO. `ci.yml` uploads coverage for the packages whose
// lanes carry a `coverageCmd`, and it used to get it by re-running those suites
// after this script — about two and a half minutes of tests that had just passed.
// With `WAFFLEBASE_COVERAGE=1` the lane runs its suite with coverage instead.
// Only the flag changes; the tests and the pass/fail verdict are the same. A
// filtered lane writes no report, so `ci.yml` collects what is still missing.
//
// Decided here, ahead of `--print-lanes`, so the lane test can run this exact
// switch under both settings of the variable.
const collectCoverage = process.env.WAFFLEBASE_COVERAGE === "1";

/** `--name=value` from argv, else the environment variable, else "". */
const option = (flag, envName) => {
  const arg = process.argv.find((a) => a.startsWith(`--${flag}=`));
  return (arg ? arg.slice(flag.length + 3) : process.env[envName] ?? "").trim();
};

// Which group this process runs (see LANE_GROUPS) and, for a `shardable` lane,
// which vitest shard. Both empty is the whole suite. Validated before anything
// runs: a typo here would otherwise run NOTHING and pass.
const laneGroup = option("group", "WAFFLEBASE_LANE_GROUP");
const shard = option("shard", "WAFFLEBASE_SHARD");
if (laneGroup && !LANE_GROUPS.includes(laneGroup)) {
  console.error(`verify:self: unknown lane group "${laneGroup}" (expected one of ${LANE_GROUPS.join(", ")})`);
  process.exit(2);
}
const shardMatch = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard);
if (shard && (!shardMatch || Number(shardMatch[1]) > Number(shardMatch[2]))) {
  console.error(`verify:self: WAFFLEBASE_SHARD must look like i/N with 1 <= i <= N, got "${shard}"`);
  process.exit(2);
}

const laneCommand = ({ cmd, coverageCmd, shardable }) => {
  const base = collectCoverage && coverageCmd ? coverageCmd : cmd;
  return shard && shardable ? `${base} --shard=${shard}` : base;
};

// The lane graph, for `scripts/test/verify-self-lanes.test.mjs`. A flag rather
// than an export because importing this module runs the suite; the test gets the
// real array as the runner sees it, not a copy that could drift from it.
if (process.argv.includes("--print-lanes")) {
  console.log(
    JSON.stringify(
      LANES.map(({ name, group, cmd, coverageCmd, shardable, pkgs, tags, needs, anyPkg }) => ({
        name,
        group,
        cmd,
        coverageCmd: coverageCmd ?? null,
        shardable: shardable ?? false,
        run: laneCommand({ cmd, coverageCmd, shardable }),
        pkgs: pkgs ?? [],
        tags: tags ?? [],
        needs: needs ?? [],
        anyPkg: anyPkg ?? false,
      })),
    ),
  );
  process.exit(0);
}

// In CI, `ci.yml`'s `changes` job has already decided this and passes it down in
// `WAFFLEBASE_CHANGED_AREAS`, which `resolve()` returns verbatim — so the gates on
// the two heavy jobs and the lane selection here cannot reach different
// conclusions. Locally there is no such hand-off, so `resolve()` diffs against the
// merge-base with `upstream/main` (then `origin/main`, then `main`) and every way
// that can fail returns "run everything".
//
// This is also the pre-push hook, so a push is checked against the areas it
// touches rather than the whole suite. What backstops that is the `push` run on
// `main`, which is never filtered and which the deploy waits on.
const resolved = resolveChangedAreas();
// Narrowed to this job's group on top of the changed-areas selection, so a group
// never runs a lane the change could not reach, and still runs every build its
// remaining lanes need. No group is exactly `selectLaneNames`.
const selected = selectGroupLaneNames(LANES, resolved, laneGroup);

// What would run, for a human or a test, without running it.
if (process.argv.includes("--print-plan")) {
  console.log(
    JSON.stringify({
      group: laneGroup || null,
      shard: shard || null,
      lanes: LANES.filter((l) => selected.has(l.name)).map((l) => ({
        name: l.name,
        run: laneCommand(l),
      })),
    }),
  );
  process.exit(0);
}

mkdirSync(reportDir, { recursive: true });

if (!resolved.full) {
  console.log("verify:self: lane filtering is ON");
  for (const reason of resolved.reasons ?? []) console.log(`  - ${reason}`);
}
if (laneGroup) {
  console.log(`verify:self: lane group ${laneGroup}${shard ? `, shard ${shard}` : ""}`);
}
if (!resolved.full || laneGroup) {
  console.log(`  running ${selected.size} of ${LANES.length} lanes`);
}

if (collectCoverage) console.log("verify:self: collecting coverage in the test lanes");

const results = [];
const totalStart = Date.now();
const headBefore = readHead();
let failed = false;

for (const lane of LANES) {
  const { name } = lane;
  // Checked before the `failed` cascade below, because the two mean different
  // things and must not be conflated: `filtered` is "no changed path can reach
  // this lane", `skip` is "an earlier lane failed, so this never got its turn".
  // `scripts/ci/summarize-ci.mjs` renders `skip` as the latter in prose, so
  // reusing `skip` would have made it state, confidently, something untrue about
  // every filtered lane; it counts `filtered` on its own.
  // Another group's lane, in a CI job that runs one group. Recorded in
  // `summary.json` so `scripts/ci/merge-lane-reports.mjs` keeps the lane order,
  // but no report file is written and nothing is printed: the job that owns the
  // lane reports it, and a second `filtered` would read as a claim about it.
  if (!selected.has(name) && laneGroup && lane.group !== laneGroup) {
    results.push({ lane: name, status: "elsewhere", durationMs: 0 });
    continue;
  }

  if (!selected.has(name)) {
    const filteredReport = {
      lane: name,
      status: "filtered",
      durationMs: 0,
      exitCode: null,
      failureSummary: null,
    };
    results.push(filteredReport);
    writeLaneReport(filteredReport);
    continue;
  }

  if (failed) {
    const skipReport = {
      lane: name,
      status: "skip",
      durationMs: 0,
      exitCode: null,
      failureSummary: null,
    };
    results.push(skipReport);
    writeLaneReport(skipReport);
    continue;
  }

  const start = Date.now();
  console.log(`\n▸ ${name}`);

  const { exitCode, output } = await runCommand(laneCommand(lane), repoRoot);
  const durationMs = Date.now() - start;

  // Checked after the exitCode split so a lane that genuinely failed keeps its
  // own diagnosis; a moved HEAD is then reported on top of it rather than
  // instead of it. `headAfter == null` while `headBefore` was readable means
  // the repository stopped answering during the lane, which is a worse outcome
  // than movement and must not pass as "unchanged".
  const headAfter = readHead();
  const headLost = Boolean(headBefore) && headAfter === null;
  const headMoved = Boolean(headBefore) && Boolean(headAfter) && headAfter !== headBefore;

  if (headMoved || headLost) {
    const detail = headMoved
      ? `moved HEAD ${headBefore.slice(0, 9)} -> ${headAfter.slice(0, 9)}`
      : "left HEAD unreadable";
    const report = {
      lane: name,
      status: "fail",
      durationMs,
      // Deliberately not the lane's own exit code: a lane can corrupt the
      // repository and still exit 0, and a report saying `fail` alongside
      // `exitCode: 0` reads as a contradiction to downstream consumers.
      exitCode: exitCode === 0 ? 1 : exitCode,
      failureSummary: `lane ${detail}${exitCode === 0 ? "" : ` (lane also exited ${exitCode})`}`,
    };
    results.push(report);
    writeLaneReport(report);
    console.error(`\n\u2717 ${name} ${detail}`);
    console.error("  This lane wrote to the repository. Inspect before doing anything else:");
    console.error("    git status && git reflog -n 20");
    if (headMoved) {
      console.error(`  The prior tip was ${headBefore}. Resetting to it DISCARDS uncommitted work,`);
      console.error("  so tag the current state first:  git tag rescue/$(date +%s) HEAD");
    }
    failed = true;
    continue;
  }

  if (exitCode === 0) {
    const report = {
      lane: name,
      status: "pass",
      durationMs,
      exitCode: 0,
      failureSummary: null,
    };
    results.push(report);
    writeLaneReport(report);
  } else {
    const report = {
      lane: name,
      status: "fail",
      durationMs,
      exitCode,
      failureSummary: extractFailureSummary(output),
    };
    results.push(report);
    writeLaneReport(report);
    failed = true;
  }
}

const summary = writeSummary(results, totalStart);

console.log("\n─── verify:self summary ───");
for (const r of results) {
  if (r.status === "elsewhere") continue;
  const icon =
    r.status === "pass"
      ? "✓"
      : r.status === "fail"
        ? "✗"
        : r.status === "filtered"
          ? "⊘"
          : "○";
  const dur =
    r.durationMs > 0 ? ` (${(r.durationMs / 1000).toFixed(1)}s)` : "";
  console.log(`  ${icon} ${r.lane}${dur}`);
}
// "All lanes passed" would be a false claim on a filtered run, so say what was
// actually run whenever anything was left out.
const passHeadline =
  summary.lanesFiltered > 0 || laneGroup
    ? `${summary.lanesRun} of ${summary.lanesTotal} lanes passed (${summary.lanesFiltered} filtered${
        laneGroup ? `, ${summary.lanesElsewhere} in other groups` : ""
      })`
    : "All lanes passed";
console.log(
  `\n  ${summary.overall === "pass" ? passHeadline : "FAILED"} in ${(summary.totalDurationMs / 1000).toFixed(1)}s`,
);
console.log(`  Report: ${reportDir}/summary.json\n`);

if (failed) {
  process.exit(1);
}
