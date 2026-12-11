// `scripts/ci/merge-lane-reports.mjs`: the parallel verify-self jobs' reports
// folded back into the one `ci-lane-reports` artifact its readers expect.

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { mergeJobs } from "../ci/merge-lane-reports.mjs";

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../ci/merge-lane-reports.mjs",
);

const job = (group, lanes, reports = {}) => ({
  summary: { group, overall: "pass", totalDurationMs: 1000, lanesTotal: lanes.length, lanes },
  reports: new Map(Object.entries(reports)),
});
const row = (lane, status, durationMs = 0) => ({ lane, status, durationMs });

test("each lane takes its worst status across jobs", () => {
  const { summary } = mergeJobs([
    job("packages", [row("core:build", "pass", 3), row("sheets:check", "pass", 40), row("frontend:test", "elsewhere")]),
    job("misc", [row("core:build", "skip"), row("sheets:check", "elsewhere"), row("frontend:test", "elsewhere")]),
    job("frontend-test", [row("core:build", "pass", 4), row("sheets:check", "elsewhere"), row("frontend:test", "fail", 170)]),
  ]);
  assert.deepEqual(summary.lanes, [
    row("core:build", "pass", 4),
    row("sheets:check", "pass", 40),
    row("frontend:test", "fail", 170),
  ]);
  assert.equal(summary.overall, "fail");
  assert.equal(summary.lanesRun, 3);
  assert.equal(summary.jobs.length, 3);
});

test("a lane no job reported is a skip, never a pass", () => {
  // Its job died before writing summary.json: every surviving job says elsewhere.
  const { summary } = mergeJobs([job("misc", [row("slides:check", "elsewhere"), row("backend:test", "pass", 60)])]);
  assert.equal(summary.lanes[0].status, "skip");
  assert.equal(summary.overall, "pass");
});

test("every failing shard's summary is kept", () => {
  const fail = (failureSummary) => ({ lane: "frontend:test", status: "fail", exitCode: 1, failureSummary });
  const { reports } = mergeJobs([
    job("frontend-test", [row("frontend:test", "fail", 10)], { "frontend:test": fail("a.test.ts") }),
    job("frontend-test", [row("frontend:test", "fail", 12)], { "frontend:test": fail("b.test.ts") }),
  ]);
  const report = reports.get("frontend:test");
  assert.match(report.failureSummary, /a\.test\.ts[\s\S]*b\.test\.ts/);
  assert.equal(report.durationMs, 12);
});

test("the CLI writes a summary.json summarize-ci can read", () => {
  const root = mkdtempSync(path.join(tmpdir(), "merge-lanes-"));
  const write = (dir, name, data) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, name), JSON.stringify(data));
  };
  // One artifact at its root, one that kept the `.harness-reports/` directory.
  const a = path.join(root, "ci-lane-reports-packages");
  const b = path.join(root, "ci-lane-reports-misc", ".harness-reports");
  write(a, "summary.json", { overall: "fail", lanes: [row("docs:check", "fail", 5), row("lint:scripts", "elsewhere")] });
  write(a, "docs-check.json", { lane: "docs:check", status: "fail", exitCode: 1, failureSummary: "boom" });
  write(b, "summary.json", { overall: "pass", lanes: [row("docs:check", "elsewhere"), row("lint:scripts", "pass", 2)] });
  write(b, "lint-scripts.json", { lane: "lint:scripts", status: "pass", exitCode: 0, failureSummary: null });

  const out = path.join(root, "merged");
  execFileSync("node", [SCRIPT, "--out", out, a, path.join(root, "ci-lane-reports-misc")]);
  const summary = JSON.parse(readFileSync(path.join(out, "summary.json"), "utf8"));
  assert.equal(summary.overall, "fail");
  assert.deepEqual(summary.lanes.map((l) => l.status), ["fail", "pass"]);
  const docs = JSON.parse(readFileSync(path.join(out, "docs-check.json"), "utf8"));
  assert.equal(docs.failureSummary, "boom");
});
