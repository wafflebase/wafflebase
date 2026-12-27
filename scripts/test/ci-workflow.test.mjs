// Structural guards on `.github/workflows/ci.yml` that only a real merge-queue
// entry would otherwise catch — which is the worst possible place to find them,
// because the symptom is a pull request that waits an hour and is then dequeued.
//
// Line-based rather than a YAML parse, matching `scripts/agent/review-panel.test.mjs`:
// `scripts/` has no package.json of its own, so it has no dependency to import a
// parser from, and the properties below are all shallow enough to read off the
// indentation.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const CI_PATH = path.join(REPO_ROOT, ".github/workflows/ci.yml");

/**
 * `ci.yml`'s jobs: `{ name, lines }`, where `lines` is everything from the job
 * header up to the next one.
 */
function readJobs() {
  const lines = readFileSync(CI_PATH, "utf8").split("\n");
  const jobsAt = lines.findIndex((l) => l === "jobs:");
  assert.ok(jobsAt >= 0, "ci.yml has no `jobs:` block");

  const headers = [];
  for (let i = jobsAt + 1; i < lines.length; i++) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) headers.push(i);
  }
  return headers.map((start, n) => ({
    name: lines[start].trim().replace(/:$/, ""),
    lines: lines.slice(start, headers[n + 1] ?? lines.length),
  }));
}

/** The job-level `if:` of a job block, flattened, or null. */
function jobLevelIf(jobLines) {
  const at = jobLines.findIndex((l) => /^ {4}if:/.test(l));
  if (at < 0) return null;
  const out = [jobLines[at].replace(/^ {4}if:/, "").trim()];
  for (let i = at + 1; i < jobLines.length; i++) {
    // A continuation of a folded scalar is indented deeper than the key.
    if (!/^ {6}\S/.test(jobLines[i])) break;
    out.push(jobLines[i].trim());
  }
  return out.join(" ");
}

const hasMatrix = (jobLines) => jobLines.some((l) => /^ {6}matrix:\s*$/.test(l));

test("ci.yml job structure", async (t) => {
  const jobs = readJobs();

  await t.test("the parser found the jobs", () => {
    const names = jobs.map((j) => j.name);
    for (const expected of ["changes", "verify-self-lanes", "verify-self", "verify-browser", "verify-integration"]) {
      assert.ok(names.includes(expected), `expected to find the ${expected} job, got ${names.join(", ")}`);
    }
  });

  await t.test("no matrix job is gated on the path filter", () => {
    // THE BUG THIS EXISTS FOR. #803 gated `verify-browser` and
    // `verify-integration` with a job-level `if: … heavy == 'true' …`, on the
    // reasoning that GitHub records a skipped job as a `skipped` check run which
    // satisfies a required check. True — but a job with a `strategy.matrix` that
    // is skipped by its `if:` NEVER EXPANDS THE MATRIX, so the check run is filed
    // under the bare job name. Measured on the `merge_group` SHA for #799:
    //
    //   verify-self (22.x)   success   <- ran, matrix expanded
    //   verify-browser       skipped   <- BARE NAME
    //   verify-integration   skipped   <- BARE NAME
    //
    // The required contexts are `verify-browser (22.x)` and
    // `verify-integration (22.x)`. Neither existed, so the queue sat on
    // "Expected — Waiting for status to be reported" until its timeout. Skipping a
    // matrix job renames its check, and a required check that changes name is a
    // required check that never reports.
    //
    // The fix is to gate the STEPS and let the job always expand. This asserts
    // nobody reverts to the shorter-looking version.
    //
    // Deliberately narrow: a matrix job MAY carry an `if:` that can only be false
    // when the run is already doomed — `needs.verify-self.result == 'success'` is
    // allowed, because if verify-self failed then `verify-self (22.x)` reports the
    // failure and the entry is dequeued rather than stranded. What is banned is the
    // FILTER decision, which is false on perfectly mergeable pull requests.
    const banned = [/outputs\.heavy/, /outputs\.full\b/, /full-ci/];
    for (const job of jobs) {
      if (!hasMatrix(job.lines)) continue;
      const condition = jobLevelIf(job.lines);
      if (!condition) continue;
      for (const pattern of banned) {
        assert.ok(
          !pattern.test(condition),
          `job \`${job.name}\` has a matrix and a job-level \`if:\` matching ${pattern} — ` +
            `a skipped matrix job files its check under the BARE name, so the ` +
            `\`(22.x)\` context required by branch protection would never report. ` +
            `Gate the steps instead.\n  if: ${condition}`,
        );
      }
    }
  });

  await t.test("the filtered heavy jobs gate every step", () => {
    // The other half of the same contract: if the job always runs, then every step
    // that costs real time must carry the gate, or filtering buys nothing. A step
    // added later without one would quietly reinstate the full cost.
    for (const name of [
      "verify-browser-lanes",
      "verify-integration",
      "verify-backend-image",
      "verify-selfhost",
    ]) {
      const job = jobs.find((j) => j.name === name);
      assert.ok(job, `${name} not found`);
      assert.ok(
        job.lines.some((l) => /^ {6}RUN_HEAVY:/.test(l)),
        `${name} must declare RUN_HEAVY at job level`,
      );

      const stepStarts = job.lines
        .map((l, i) => (/^ {6}- (name|uses):/.test(l) ? i : -1))
        .filter((i) => i >= 0);
      assert.ok(stepStarts.length >= 5, `${name}: expected to find its steps, found ${stepStarts.length}`);
      // The notice step is the one exception: it runs precisely WHEN the
      // filter says there is nothing to do, so it carries the inverse test.


      for (const at of stepStarts) {
        const label = job.lines[at].trim();
        // Read this step's own keys, which are indented one level deeper.
        const body = [];
        for (let i = at + 1; i < job.lines.length && !/^ {6}- /.test(job.lines[i]); i++) {
          body.push(job.lines[i]);
        }
        const condition = [job.lines[at], ...body]
          .filter((l) => /^ {8}if:/.test(l))
          .join(" ");
        assert.ok(
          /RUN_HEAVY/.test(condition),
          `${name}: step \`${label}\` has no RUN_HEAVY condition — it would run even ` +
            `when the filter says there is nothing to test.\n  if: ${condition || "(none)"}`,
        );
      }
    }
  });
});

test("ci-report.yml's inlined glob matcher cannot drift", async (t) => {
  // `ci-report.yml` decides the `ci-config-changed` label itself, from the API's
  // file list and the base branch's `ci.ciConfig`, rather than from the
  // fork-written artifact. To do that it needs glob matching, and it deliberately
  // checks out no code — so it carries its own copy of `globToRegExp`.
  //
  // A copy is the right call there and the wrong thing to leave unguarded: if it
  // drifts from the real one, the label starts disagreeing with the run it
  // describes, silently and in whichever direction the divergence falls. So the
  // copy is extracted from the workflow and compared against the module.
  const source = readFileSync(
    path.join(REPO_ROOT, ".github/workflows/ci-report.yml"),
    "utf8",
  );
  const open = source.indexOf("const globToRegExp = (glob) => {");
  assert.ok(open > 0, "ci-report.yml no longer inlines globToRegExp — delete this test or fix the label path");
  const close = source.indexOf("};", source.indexOf("return new RegExp", open)) + 2;
  const inlined = source.slice(open, close).replace(/^ +/gm, "");

  const copy = new Function(`${inlined}; return globToRegExp;`)();
  const { globToRegExp: real } = await import("../changed-areas.mjs");

  const globs = [
    ...JSON.parse(readFileSync(path.join(REPO_ROOT, "harness.config.json"), "utf8")).ci.ciConfig,
    "docs/**",
    "*.md",
    "**/*.ts",
    "packages/documentation/**",
    "a.b+c(d)",
  ];
  const paths = [
    "harness.config.json",
    "a/harness.config.json",
    "harnessXconfig.json",
    "scripts/changed-areas.mjs",
    "scripts/verify-self.mjs",
    "scripts/verify-.mjs",
    "scripts/agent/verify-x.mjs",
    "scripts/test/changed-areas.test.mjs",
    ".github/workflows/ci.yml",
    ".github/workflows/a/b/c.yml",
    ".github/CODEOWNERS",
    "package.json",
    "packages/frontend/package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "knip.json",
    "README.md",
    "packages/README.md",
    "docs/design/README.md",
    "packages/documentation/.vitepress/config.ts",
    "a.b+c(d)",
  ];

  await t.test("agrees with scripts/changed-areas.mjs on every pair", () => {
    for (const glob of globs) {
      for (const file of paths) {
        assert.equal(
          copy(glob).test(file),
          real(glob).test(file),
          `divergence: glob ${JSON.stringify(glob)} against ${file}`,
        );
      }
    }
  });

  await t.test("the pairs actually exercise both branches", () => {
    // A vacuous comparison would pass the subtest above while proving nothing, so
    // assert the corpus contains at least one match and one non-match.
    const results = globs.flatMap((g) => paths.map((f) => real(g).test(f)));
    assert.ok(results.some(Boolean), "no glob matched anything");
    assert.ok(results.some((r) => !r), "every glob matched everything");
  });
});

// ---------------------------------------------------------------------------
// `ci-report.yml` holds the only write-capable token in the CI pair, and runs on
// `workflow_run` — so a mistake in it cannot fail a pull request. It fails after
// the merge, on main, and the only symptom is a report that stops arriving. Both
// guards below exist because that already happened.

const REPORT_PATH = path.join(REPO_ROOT, ".github/workflows/ci-report.yml");

/**
 * `ci-report.yml`'s steps: `{ name, token, script }`. Line-based for the same
 * reason as `readJobs()` above. `script` is the block scalar's body, dedented;
 * null if the step has none.
 */
function readReportSteps() {
  const lines = readFileSync(REPORT_PATH, "utf8").split("\n");
  const heads = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^ {6}- (name|uses):/.test(lines[i])) heads.push(i);
  }
  assert.ok(
    heads.length >= 5,
    `ci-report.yml: expected to find its steps, found ${heads.length}`,
  );

  return heads.map((start, n) => {
    const body = lines.slice(start, heads[n + 1] ?? lines.length);
    const nameLine = body.find((l) => /^ {6}- name:|^ {8}name:/.test(l));
    const tokenLine = body.find((l) => /^ {10}github-token:/.test(l));
    const ifLine = body.find((l) => /^ {8}if:/.test(l));

    let script = null;
    const scriptAt = body.findIndex((l) => /^ {10}script: \|/.test(l));
    if (scriptAt >= 0) {
      const out = [];
      for (let i = scriptAt + 1; i < body.length; i++) {
        if (body[i].trim() !== "" && !/^ {12}/.test(body[i])) break;
        out.push(body[i].slice(12));
      }
      script = out.join("\n");
    }

    return {
      name: nameLine ? nameLine.replace(/^\s*-?\s*name:/, "").trim() : `step ${n + 1}`,
      token: tokenLine ? tokenLine.replace(/^ {10}github-token:/, "").trim() : null,
      condition: ifLine ? ifLine.replace(/^ {8}if:/, "").trim() : null,
      script,
    };
  });
}

test("ci-report.yml's inline scripts require only Node builtins", () => {
  // THE BUG THIS EXISTS FOR. #831 wanted a second Octokit on the ambient token
  // and built it inside the `github-script` body with
  //
  //   require('@actions/github').getOctokit(process.env.READ_TOKEN)
  //
  // `actions/github-script` injects one already-bound `github` client per step
  // and does NOT make `@actions/github` requirable: the action is bundled, and
  // this workflow checks out no code on purpose, so `require` has no
  // `node_modules` to resolve against. `READ_TOKEN` was unconditionally set, so
  // the require ran on every run and threw before the first API call. That took
  // the label AND the comment with it, on every pull request from #831 until the
  // split into a read step and a write step.
  const allowed = new Set(builtinModules);
  const steps = readReportSteps().filter((s) => s.script);
  assert.ok(steps.length >= 2, "ci-report.yml has no inline scripts to check");

  for (const step of steps) {
    for (const [, spec] of step.script.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      assert.ok(
        allowed.has(spec.replace(/^node:/, "")),
        `ci-report.yml step \`${step.name}\` requires ${JSON.stringify(spec)}, which is ` +
          `not a Node builtin. This workflow checks out no code, so there is nothing ` +
          `for require to resolve against and the step throws before its first API ` +
          `call. To use a second token, add another actions/github-script step with ` +
          `its own \`github-token:\` — do NOT add a checkout.`,
      );
    }
  }
});

test("ci-report.yml keeps its reads off the App token", () => {
  // The App token is minted with `permission-issues: write` and nothing else,
  // because asking for a permission the installation lacks makes the mint step
  // fail and its `continue-on-error` would then degrade every write. So the
  // reads have to come from a separate step on the ambient token.
  //
  // Nothing catches a violation at runtime today: the repository is public, so
  // these endpoints answer any valid token, and a read wrongly issued on the App
  // token would work here and 403 on a private fork of this harness. The split
  // is therefore only ever enforced by this test.
  const AMBIENT = "${{ github.token }}";
  const READS = [
    "actions.listJobsForWorkflowRun", // needs actions: read
    "pulls.listFiles", //                needs pull-requests: read
    "repos.getContent", //               needs contents: read
  ];
  const WRITES = [
    "issues.createComment",
    "issues.updateComment",
    "issues.addLabels",
    "issues.removeLabel",
  ];

  const steps = readReportSteps().filter((s) => s.script);
  const readers = steps.filter((s) => READS.some((r) => s.script.includes(r)));
  const writers = steps.filter((s) => WRITES.some((w) => s.script.includes(w)));

  assert.ok(readers.length > 0, "expected a step doing the privileged reads");
  assert.ok(writers.length > 0, "expected a step doing the PR writes");

  for (const step of readers) {
    assert.equal(
      step.token,
      AMBIENT,
      `ci-report.yml step \`${step.name}\` reads an endpoint the App token has no ` +
        `permission for, but does not run on the ambient token. Move the read to ` +
        `the resolve step, or give this step \`github-token: ${AMBIENT}\`.`,
    );
  }

  for (const step of writers) {
    assert.match(
      step.token ?? "",
      /steps\.app-token\.outputs\.token/,
      `ci-report.yml step \`${step.name}\` writes to the pull request but does not ` +
        `use the App token. The ambient token is read-only here, so the write ` +
        `would fail — silently, on a fork.`,
    );
  }

  assert.equal(
    readers.some((r) => writers.includes(r)),
    false,
    "one step both reads with ambient-only permissions and writes with the App " +
      "token — `github-script` binds ONE client per step, so it cannot do both.",
  );
});

test("ci-report.yml's skip facts read ci.yml's gate-marker step", () => {
  // THE BUG THIS EXISTS FOR. The first version of this read the heavy job's own
  // conclusion — `j.conclusion === 'skipped'`. `ci.yml` gates the STEPS and never
  // the job, because a job-level `if:` files the check run under the bare name and
  // branch protection requires the matrix one. So a heavy job that did nothing
  // still concludes `success`, that comparison was never true, and every reduced
  // run was reported as "Full CI / No job was skipped" — the comment's entire
  // payload, wrong in the one direction it exists to report, with nothing failing.
  const resolve = readReportSteps().find((s) => /Resolve what to report/.test(s.name));
  assert.ok(resolve?.script, "ci-report.yml has no `Resolve what to report` step");

  assert.ok(
    !/\.conclusion\s*===\s*['"]skipped['"]/.test(resolve.script),
    "ci-report.yml decides `skipped` by comparing a conclusion to 'skipped'. For a " +
      "JOB that is always false — ci.yml gates steps, not jobs — so read the " +
      "gate-marker step's conclusion instead.",
  );

  const declared = resolve.script.match(/const GATE_STEP = '([^']+)'/);
  assert.ok(declared, "ci-report.yml no longer declares GATE_STEP");
  const gateStep = declared[1];

  // The coupling, and the reason this test spans both files: that name has to be a
  // real step in every heavy job, and it has to be the one that runs only when the
  // gate is CLOSED. Rename it in ci.yml alone and every run reports as full CI.
  const jobs = readJobs();
  // `verify-browser-lanes` too: ci-report.yml matches job names by the
  // `verify-browser` PREFIX, which the shards' display names share with the
  // aggregator, so whichever it lands on must carry the marker.
  for (const name of ["verify-browser", "verify-browser-lanes", "verify-integration"]) {
    const job = jobs.find((j) => j.name === name);
    assert.ok(job, `${name} not found in ci.yml`);

    const at = job.lines.findIndex((l) => /^ {6}- name:/.test(l) && l.includes(gateStep));
    assert.ok(
      at >= 0,
      `ci-report.yml looks for a step named ${JSON.stringify(gateStep)} in ${name}, ` +
        `and ci.yml has none — the two files have drifted and every reduced run ` +
        `would be reported as the whole suite.`,
    );

    const body = [];
    for (let i = at + 1; i < job.lines.length && !/^ {6}- /.test(job.lines[i]); i++) {
      body.push(job.lines[i]);
    }
    const condition = body.filter((l) => /^ {8}if:/.test(l)).join(" ");
    assert.match(
      condition,
      /RUN_HEAVY != 'true'/,
      `${name}: the gate-marker step ${JSON.stringify(gateStep)} must run only when ` +
        `the gate is closed (\`RUN_HEAVY != 'true'\`), or its success proves nothing ` +
        `about whether the job did any work.\n  if: ${condition || "(none)"}`,
    );
  }
});

test("ci-report.yml writes nothing until the pull request is bound", () => {
  // `ci-context/pr-number` is produced by a job that ran the pull request's own
  // code, so on a fork it is attacker-chosen. The read step validates it against
  // `run.head_sha` and leaves `pr_number` unset when it does not match — this
  // `if:` is the whole reason that validation binds rather than advises.
  const writes = readReportSteps().filter((s) => s.token?.includes("app-token"));
  assert.equal(
    writes.length,
    1,
    `expected exactly one App-token step in ci-report.yml, found ${writes.length}`,
  );
  assert.match(
    writes[0].condition ?? "(none)",
    /steps\.resolve\.outputs\.pr_number != ''/,
    `step \`${writes[0].name}\` writes on the App token with no \`pr_number\` gate, ` +
      `so an unvalidated number would be commented on and labelled.`,
  );
});

test("ci-report.yml's scope heading is what ran, not what changed", () => {
  // `skipped` is measured from the run's own steps. The gating-file list is
  // recomputed independently — base-branch globs against the API's file list — so
  // the two can disagree, and only the first is evidence of what happened. The
  // gating-file block may append a reason; it must never own the heading, or the
  // comment asserts a suite that did not run.
  const step = readReportSteps().find((s) => s.script?.includes("const marker ="));
  assert.ok(step, "ci-report.yml has no comment-body step");
  const lines = step.script.split("\n");

  const scopeAt = lines.findIndex((l) => l.includes("if (skipped === null)"));
  const gatingAt = lines.findIndex((l) => l.includes("if (gatingFiles"));
  assert.ok(scopeAt >= 0, "the body no longer branches on `skipped`");
  assert.ok(gatingAt >= 0, "the body no longer reports which gating files changed");
  assert.ok(
    scopeAt < gatingAt,
    "the gating-file branch is reached first, so a run whose heavy jobs were " +
      "skipped is still reported as the whole suite. The heading has to come from " +
      "`skipped`, and the gating files after it.",
  );

  // Bounded to the gating block. `readReportSteps` has already dedented the script
  // body, so the closing brace sits at column 0.
  const end = lines.findIndex((l, i) => i > gatingAt && /^\}$/.test(l));
  assert.ok(end > gatingAt, "could not find the end of the gating-file block");
  const block = lines.slice(gatingAt, end).join("\n");
  assert.ok(
    !/lines\.push\([`']###/.test(block),
    "the gating-file block pushes its own `###` heading. It may add a reason, but " +
      "the heading must state what the run actually did.",
  );

  // The three headings the run's own facts produce, and nothing else.
  for (const heading of ["### CI scope unknown", "### Reduced CI", "### Full CI"]) {
    assert.ok(
      step.script.includes(heading),
      `the comment body no longer has a ${JSON.stringify(heading)} branch`,
    );
  }
});

test("ci-report.yml interpolates no artifact field raw", () => {
  // `summary.json` and `areas.json` are written by a job running the pull
  // request's own code. Reaching markdown, every string from them goes through
  // `clean` (which strips `<`, `>`, backticks, pipes and newlines) and every count
  // through a numeric coercion. Interpolated raw, one of them can forge the
  // `<!-- harness-verification -->` marker this file upserts on — arbitrary hidden
  // markup published under the bot's identity, on a comment reviewers trust.
  const step = readReportSteps().find((s) => s.script?.includes("const marker ="));
  assert.ok(step, "ci-report.yml has no comment-body step");

  for (const line of step.script.split("\n")) {
    if (!/lines\.push\(/.test(line)) continue;
    for (const [, expr] of line.matchAll(/\$\{([^}]+)\}/g)) {
      assert.ok(
        !/\b(summary|areas)\b/.test(expr),
        `ci-report.yml interpolates \`${expr.trim()}\` straight into the comment. ` +
          `Route it through \`clean\`, or coerce it if it is a count.\n  ${line.trim()}`,
      );
    }
  }
});

test("the heavy jobs do not wait for verify-self", () => {
  // None of them reads anything verify-self produces, so a `needs` edge to it
  // only puts the two longest jobs end to end: verify-self (~15-20 min) and
  // then verify-browser (~10-12 min). Parallel, the critical path is the longer.
  const jobs = readJobs();
  for (const name of [
    "verify-browser",
    "verify-browser-lanes",
    "verify-integration",
    "verify-backend-image",
    "verify-selfhost",
    "verify-helm-chart",
  ]) {
    const job = jobs.find((j) => j.name === name);
    assert.ok(job, `${name} not found`);
    // The `needs:` line plus any block-sequence items under it.
    const at = job.lines.findIndex((l) => /^ {4}needs:/.test(l));
    assert.ok(at >= 0, `${name} has no needs`);
    let end = at + 1;
    while (end < job.lines.length && /^ {6}- /.test(job.lines[end])) end++;
    const needs = job.lines.slice(at, end).join(" ");
    assert.ok(
      !/verify-self/.test(needs),
      `${name} waits for verify-self again, serialising the two longest jobs.\n  ${needs.trim()}`,
    );
  }
});

test("verify-self runs each coverage suite once", () => {
  // The lanes collect coverage under WAFFLEBASE_COVERAGE, so a `Collect coverage`
  // step may only run when its package's lane was filtered and left no report.
  // Backend is the exception: its coverage is a tolerated job of its own, off
  // the critical path, not a lane.
  const jobs = readJobs();
  const job = jobs.find((j) => j.name === "verify-self-lanes");
  assert.ok(job, "verify-self-lanes not found");
  assert.ok(
    job.lines.some((l) => /^ {10}WAFFLEBASE_COVERAGE:/.test(l)),
    "verify:self no longer receives WAFFLEBASE_COVERAGE, so its lanes skip coverage",
  );

  const steps = job.lines
    .map((l, i) => [l, i])
    .filter(([l]) => /^ {6}- name: Collect coverage \(/.test(l));
  assert.deepEqual(
    steps.map(([l]) => l.match(/\((\w+)\)/)[1]).sort(),
    ["cli", "docs", "sheets"],
    "expected the sheets, cli and docs Collect coverage steps",
  );
  for (const [line, at] of steps) {
    const pkg = line.match(/\((\w+)\)/)[1];
    const body = [];
    for (let i = at + 1; i < job.lines.length && !/^ {6}- /.test(job.lines[i]); i++) {
      body.push(job.lines[i]);
    }
    const condition = body.join(" ");
    assert.ok(
      condition.includes(`hashFiles('packages/${pkg}/coverage/lcov.info') == ''`),
      `Collect coverage (${pkg}) re-runs the suite even when its lane wrote the report`,
    );
    // The group that owns the coverage lanes; in any other job the lane never
    // ran, so the step would run the whole suite again on every shard.
    assert.ok(
      condition.includes("matrix.group == 'packages'"),
      `Collect coverage (${pkg}) runs in every lane group, not just the one that owns ${pkg}`,
    );
  }

  const backend = jobs.find((j) => j.name === "backend-coverage");
  assert.ok(backend, "backend-coverage not found");
  assert.ok(
    backend.lines.some((l) => /^ {8}continue-on-error: true/.test(l)),
    "backend coverage must stay tolerated: `backend:test` is the verdict",
  );
  const aggregator = jobs.find((j) => j.name === "verify-self");
  assert.ok(
    !aggregator.lines.some((l) => /backend-coverage/.test(l)),
    "verify-self waits on backend-coverage, putting it back on the critical path",
  );
});

test("verify-self (22.x) is the verdict over every lane group", () => {
  // The required context. Its lanes now run in `verify-self-lanes`, one job per
  // group and shard, and this job must report whatever happened to them.
  const jobs = readJobs();
  const job = jobs.find((j) => j.name === "verify-self");
  assert.ok(job, "verify-self not found");
  assert.ok(hasMatrix(job.lines), "verify-self needs its matrix for the (22.x) suffix");
  assert.ok(
    job.lines.some((l) => /^ {8}node-version: \[22\.x\]/.test(l)),
    "verify-self's matrix must produce exactly `verify-self (22.x)`",
  );
  assert.ok(
    !job.lines.some((l) => /^ {4}name:/.test(l)),
    "verify-self sets a name; the required context comes from the matrix suffix",
  );
  assert.equal(
    jobLevelIf(job.lines),
    "${{ always() }}",
    "without always(), a failed group SKIPS the required check — and a skip passes",
  );
  const needs = job.lines.find((l) => /^ {4}needs:/.test(l)) ?? "";
  assert.match(needs, /verify-self-lanes/, "verify-self no longer waits on the lane groups");
  const verdict = job.lines.join("\n");
  assert.match(verdict, /LANES_RESULT: \$\{\{ needs\.verify-self-lanes\.result \}\}/);
  assert.match(verdict, /"\$LANES_RESULT" = "success"/);
  assert.match(verdict, /^ {10}name: ci-lane-reports$/m, "the merged reports keep the core's artifact name");

  // Every group runs, and each uploads its reports under its own name.
  const lanes = jobs.find((j) => j.name === "verify-self-lanes");
  assert.ok(lanes, "verify-self-lanes not found");
  const ids = lanes.lines.map((l) => l.match(/^ {10}- \{ id: ([\w-]+), group: ([\w-]+)/)).filter(Boolean);
  assert.deepEqual(
    [...new Set(ids.map((m) => m[2]))].sort(),
    ["frontend-test", "misc", "packages"],
    "the matrix must run every LANE_GROUPS entry, or that group's lanes run nowhere",
  );
  assert.equal(new Set(ids.map((m) => m[1])).size, ids.length, "matrix ids must be unique");
  assert.ok(
    lanes.lines.some((l) => /^ {10}name: ci-lane-reports-\$\{\{ matrix\.id \}\}$/.test(l)),
    "each group's lane reports need a name of their own, or the uploads collide",
  );
});

test("the changes job forces the full suite when it cannot resolve one", () => {
  // THE FAILURE THIS EXISTS FOR. `What changed` clones at `fetch-depth: 0`, and that
  // checkout occasionally stalls — measured, it takes 13-22s and never more than
  // 57s, but its failures all sit at the job timeout with nothing in between. The
  // job now absorbs that and SUCCEEDS, because nothing is broken: the scope simply
  // is not known, and the run goes on to measure everything.
  //
  // Succeeding is what makes this test necessary. Every gate downstream reads
  // `needs.changes.result != 'success' || needs.changes.outputs.heavy == 'true'`, so
  // a job that succeeds with `heavy` unset satisfies neither term — and
  // `verify-browser (22.x)` and `verify-integration (22.x)` are REQUIRED checks,
  // which would then report green having run nothing at all. Forcing `heavy=true` on
  // the unresolved path is the only thing standing between a stalled checkout and a
  // mergeable pull request that verified nothing.
  //
  // NOT covered here: nothing in this repository executes `ci.yml`, so this reads
  // the wiring rather than the behaviour.
  const job = readJobs().find((j) => j.name === "changes");
  assert.ok(job, "ci.yml has no `changes` job");

  const heavyLine = job.lines.find((l) => /^ {6}heavy:/.test(l));
  assert.ok(heavyLine, "the changes job no longer declares a `heavy` output");

  const ids = [...heavyLine.matchAll(/steps\.([A-Za-z0-9_-]+)\.outputs\.heavy/g)].map((m) => m[1]);
  assert.ok(
    ids.length >= 2,
    `the \`heavy\` output reads only ${JSON.stringify(ids)}. An output the resolver never ` +
      `set is the empty string, which the gates read as "nothing heavy changed", so the ` +
      `two required heavy checks would report green having run nothing.\n  ${heavyLine.trim()}`,
  );

  // Whatever backs it up has to actually force the suite on.
  const stepBody = (id) => {
    const at = job.lines.findIndex((l) => new RegExp(`^ {8}id: ${id}$`).test(l));
    if (at < 0) return null;
    const out = [];
    for (let i = at; i < job.lines.length; i++) {
      if (i > at && /^ {6}- /.test(job.lines[i])) break;
      out.push(job.lines[i]);
    }
    return out;
  };

  for (const id of ids.filter((i) => i !== "resolve")) {
    const body = stepBody(id);
    assert.ok(body, `the \`heavy\` output names step \`${id}\`, which does not exist`);
    assert.ok(
      body.some((l) => /\bheavy=true\b/.test(l)),
      `step \`${id}\` backs the \`heavy\` output but never writes \`heavy=true\`, so an ` +
        `unresolved run would gate the required heavy checks off instead of measuring ` +
        `everything.`,
    );
  }

  // And the resolver must not be reachable without a checkout, or it fails the job
  // on the very path this fallback exists to keep green.
  const resolve = stepBody("resolve");
  assert.ok(resolve, "the changes job has no `resolve` step");
  assert.ok(
    resolve.some((l) => /^ {8}if:.*steps\.\w+\.outcome == 'success'/.test(l)),
    "`Resolve changed areas` is not guarded on a checkout outcome, so it would run in " +
      "an empty workspace and fail the job instead of falling back to the full suite.",
  );
});

test("verify-browser aggregates its shards under the required name", async (t) => {
  // `verify-browser (22.x)` is a REQUIRED context. The browser suite runs in the
  // `verify-browser-lanes` shards; `verify-browser` only turns their outcome into
  // that one check. Each property below is one way the split could leave the
  // required context missing, or green with nothing run.
  const jobs = readJobs();
  const agg = jobs.find((j) => j.name === "verify-browser");
  const lanes = jobs.find((j) => j.name === "verify-browser-lanes");
  assert.ok(agg, "verify-browser not found");
  assert.ok(lanes, "verify-browser-lanes not found");
  const text = agg.lines.join("\n");

  await t.test("keeps the matrix that produces the (22.x) suffix", () => {
    assert.ok(hasMatrix(agg.lines), "verify-browser lost its matrix, so its check is no longer `verify-browser (22.x)`");
    assert.ok(/node-version: \[22\.x\]/.test(text), "verify-browser's matrix no longer yields `22.x`");
    assert.ok(
      !agg.lines.some((l) => /^ {4}name:/.test(l)),
      "verify-browser sets a display `name:`, which replaces the `verify-browser (22.x)` check name",
    );
  });

  await t.test("waits for every shard and always reports", () => {
    const needs = agg.lines.find((l) => /^ {4}needs:/.test(l)) ?? "";
    assert.match(needs, /verify-browser-lanes/, "verify-browser does not wait for the shards");
    // A job whose needs failed is skipped unless its `if:` says otherwise, and a
    // skipped matrix job files its check under the bare name.
    assert.match(jobLevelIf(agg.lines) ?? "", /always\(\)/, "verify-browser must run with `if: always()`");
  });

  await t.test("passes only on success, or a skip with the gate closed", () => {
    assert.match(text, /needs\.verify-browser-lanes\.result/, "verify-browser never reads the shards' result");
    assert.match(text, /"\$LANES_RESULT" = "success"/, "verify-browser no longer accepts a successful shard run");
    assert.match(
      text,
      /"\$LANES_RESULT" = "skipped" \] && \[ "\$RUN_HEAVY" != "true" \]/,
      "verify-browser accepts a skipped shard run without checking the gate was closed",
    );
    // The gate it judges by must be the gate the shards obeyed.
    const gate = (job) => {
      const at = job.lines.findIndex((l) => /^ {6}RUN_HEAVY:/.test(l));
      const out = [];
      for (let i = at + 1; i < job.lines.length && /^ {8}\S/.test(job.lines[i]); i++) {
        out.push(job.lines[i].trim());
      }
      return out.join(" ");
    };
    assert.ok(gate(agg), "verify-browser declares no RUN_HEAVY");
    assert.equal(gate(agg), gate(lanes), "verify-browser's RUN_HEAVY drifted from verify-browser-lanes'");
  });

  await t.test("every shard names lanes the runner knows", async () => {
    // A typo fails the shard at runtime, but only once CI runs; this catches it here.
    const runner = readFileSync(path.join(REPO_ROOT, "scripts/verify-browser-lanes.mjs"), "utf8");
    const known = [...runner.slice(runner.indexOf("const LANES = {")).split("};")[0].matchAll(/^\s+"?([a-z-]+)"?:/gm)].map((m) => m[1]);
    assert.ok(known.includes("visual"), `could not read the lane names, got ${JSON.stringify(known)}`);
    const declared = lanes.lines
      .filter((l) => /^ {12}lanes:/.test(l))
      .flatMap((l) => l.replace(/^ {12}lanes:/, "").trim().split(/\s+/));
    assert.ok(declared.length > 0, "verify-browser-lanes' matrix declares no lanes");
    for (const lane of declared) {
      assert.ok(known.includes(lane), `verify-browser-lanes runs unknown lane ${JSON.stringify(lane)}`);
    }
    for (const lane of known) {
      assert.ok(declared.includes(lane), `browser lane ${JSON.stringify(lane)} is in no CI shard, so CI never runs it`);
    }
  });
});

test("verify-desktop asks for a real runner exactly when it has work", () => {
  // `runs-on` cannot read `env`, so it repeats RUN_DESKTOP. If the two drift,
  // the cargo steps run on Ubuntu, or a no-op waits for a Mac and fails the run.
  const job = readJobs().find((j) => j.name === "verify-desktop");
  assert.ok(job, "ci.yml has no verify-desktop job");
  const flat = job.lines.join(" ").replace(/\s+/g, " ");
  const runsOn = flat.match(/runs-on: >- \$\{\{ \((.+?)\) && matrix\.runner \|\| 'ubuntu-latest' \}\}/);
  const gate = flat.match(/RUN_DESKTOP: >- \$\{\{ (.+?) \}\}/);
  assert.ok(runsOn && gate, "verify-desktop's runs-on or RUN_DESKTOP changed shape");
  assert.equal(runsOn[1], gate[1]);
  // Spelled out whole: a bare `full == 'true'` beside these terms would claim a
  // Mac on every main push again, and no check for a single term would see it.
  assert.equal(
    gate[1],
    [
      "needs.changes.result != 'success'",
      "needs.changes.outputs.desktop == 'true'",
      "(matrix.label == 'Windows' && needs.changes.outputs.full == 'true')",
      "contains(github.event.pull_request.labels.*.name, 'full-ci')",
    ].join(" || "),
  );

  // A missing output reads as an empty string, which turns the macOS leg off
  // without failing anything.
  const changes = readJobs().find((j) => j.name === "changes").lines.join("\n");
  assert.ok(
    changes.includes(
      "\n      desktop: ${{ steps.resolve.outputs.desktop || steps.unresolved.outputs.desktop }}\n",
    ),
    "the changes job no longer publishes the resolver's `desktop` output",
  );

  // No checkout means no diff, which must claim the Mac.
  assert.match(changes, /echo "desktop=true"/);
});
