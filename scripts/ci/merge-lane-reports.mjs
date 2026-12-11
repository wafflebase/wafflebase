// Fold the lane reports of CI's parallel `verify-self` jobs back into one.
//
// WHY. `ci.yml` runs `scripts/verify-self.mjs` once per lane group (and the
// frontend tests once per shard), and each job uploads its own
// `.harness-reports/` as `ci-lane-reports-<id>`. Two readers expect ONE
// artifact named `ci-lane-reports` with one `summary.json`: `ci-report.yml`,
// and the shared harness's `agent-iterate-ci.yml`, whose name and layout are
// not this repository's to change (see `scripts/ci/summarize-ci.mjs`). The
// `verify-self (22.x)` aggregator job runs this and uploads the result under
// that name, so both keep working unchanged.
//
// HOW. Each job's `summary.json` lists every lane in the runner's order — its
// own lanes with a real status, the other groups' as `elsewhere`. A lane is
// merged from every job that reported it, worst status first:
//
//   fail > pass > skip > filtered > elsewhere
//
// so a build that passed in one job and was skipped after a failure in another
// reads `pass`, and a shard that failed makes `frontend:test` fail. A lane no
// job reported (its job died before writing a summary) is `skip`: it never got
// its turn, which is what `skip` already means. Durations take the maximum —
// the jobs ran in parallel, so that is the wall time the lane cost.
//
// Usage: node scripts/ci/merge-lane-reports.mjs --out <dir> <job dir>...
//   Each job dir holds `summary.json`, at its root or under `.harness-reports/`.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RANK = { elsewhere: 0, filtered: 1, skip: 2, pass: 3, fail: 4 };

const rank = (status) => RANK[status] ?? -1;

/** The report file name `verify-self.mjs` gives a lane. */
const laneFileName = (lane) => `${String(lane).replaceAll(":", "-")}.json`;

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** `{ summary, base }` for one job directory, or null when it has none. */
function loadJob(dir) {
  for (const base of [dir, path.join(dir, ".harness-reports")]) {
    const summary = readJson(path.join(base, "summary.json"));
    if (summary && typeof summary === "object" && Array.isArray(summary.lanes)) {
      return { summary, base };
    }
  }
  return null;
}

/**
 * Merge jobs' `{ summary, reports }` into one `{ summary, reports }`, where
 * `reports` maps a lane name to its per-lane report.
 *
 * @param {{ summary: object, reports: Map<string, object> }[]} jobs
 */
export function mergeJobs(jobs) {
  const order = [];
  const best = new Map(); // lane -> { status, durationMs }
  const failures = new Map(); // lane -> [failureSummary]
  const reports = new Map();

  for (const { summary, reports: jobReports } of jobs) {
    for (const row of summary.lanes) {
      if (typeof row?.lane !== "string") continue;
      const { lane } = row;
      if (!best.has(lane)) order.push(lane);
      const prev = best.get(lane);
      const durationMs = Math.max(prev?.durationMs ?? 0, Number(row.durationMs) || 0);
      if (!prev || rank(row.status) > rank(prev.status)) {
        best.set(lane, { status: row.status, durationMs });
        const report = jobReports.get(lane);
        if (report) reports.set(lane, { ...report });
      } else {
        prev.durationMs = durationMs;
      }
      const failure = jobReports.get(lane)?.failureSummary;
      if (row.status === "fail" && failure) {
        const list = failures.get(lane) ?? [];
        if (!list.includes(failure)) list.push(failure);
        failures.set(lane, list);
      }
    }
  }

  const lanes = order.map((lane) => {
    let { status, durationMs } = best.get(lane);
    if (status === "elsewhere") status = "skip";
    const report = reports.get(lane) ?? {
      lane,
      status,
      durationMs: 0,
      exitCode: null,
      failureSummary: null,
    };
    report.status = status;
    report.durationMs = durationMs;
    // Every failing shard's summary, not just the first: they failed different files.
    if (failures.has(lane)) report.failureSummary = failures.get(lane).join("\n\n");
    reports.set(lane, report);
    return { lane, status, durationMs };
  });

  const summaries = jobs.map((j) => j.summary);
  const summary = {
    timestamp: new Date().toISOString(),
    overall: lanes.some((l) => l.status === "fail") ? "fail" : "pass",
    totalDurationMs: Math.max(0, ...summaries.map((s) => Number(s.totalDurationMs) || 0)),
    lanesRun: lanes.filter((l) => l.status === "pass" || l.status === "fail").length,
    lanesFiltered: lanes.filter((l) => l.status === "filtered").length,
    lanesTotal: Math.max(lanes.length, ...summaries.map((s) => Number(s.lanesTotal) || 0)),
    jobs: summaries.map((s) => ({
      group: s.group ?? null,
      shard: s.shard ?? null,
      overall: s.overall ?? null,
      totalDurationMs: Number(s.totalDurationMs) || 0,
    })),
    lanes,
  };
  return { summary, reports };
}

function main(argv) {
  const at = argv.indexOf("--out");
  if (at < 0 || !argv[at + 1]) {
    console.error("usage: merge-lane-reports.mjs --out <dir> <job dir>...");
    return 2;
  }
  const out = argv[at + 1];
  const dirs = argv.filter((_, i) => i !== at && i !== at + 1);

  const jobs = [];
  for (const dir of dirs) {
    const job = loadJob(dir);
    if (!job) {
      console.error(`[ci:merge] ${dir}: no summary.json, skipped`);
      continue;
    }
    const reports = new Map();
    for (const row of job.summary.lanes) {
      if (row?.status === "elsewhere" || typeof row?.lane !== "string") continue;
      const name = laneFileName(row.lane);
      // Read from an artifact: never let a lane name leave the directory.
      if (name !== path.basename(name) || name.startsWith(".")) continue;
      const report = readJson(path.join(job.base, name));
      if (report && typeof report === "object") reports.set(row.lane, report);
    }
    jobs.push({ summary: job.summary, reports });
  }
  if (jobs.length === 0) {
    console.error("[ci:merge] no lane reports to merge");
    return 1;
  }

  const { summary, reports } = mergeJobs(jobs);
  mkdirSync(out, { recursive: true });
  for (const [lane, report] of reports) {
    writeFileSync(path.join(out, laneFileName(lane)), JSON.stringify(report, null, 2) + "\n");
  }
  writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(
    `[ci:merge] ${jobs.length} job(s), ${summary.lanes.length} lanes: overall ${summary.overall}, ` +
      `${summary.lanesRun} run, ${summary.lanesFiltered} filtered`,
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
