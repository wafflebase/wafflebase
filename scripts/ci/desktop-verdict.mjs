// The verdict on ci.yml's `verify-desktop` jobs: did the desktop crate FAIL, or
// did GitHub never hand the job a runner?
//
// Hosted macOS runners run short, and a job left waiting for one is cancelled
// after ~15 minutes, which concludes the whole CI run `failure`. GitHub has no
// "skip when no runner is free" setting, so `verify-desktop` is
// `continue-on-error` and this script decides from the jobs API instead.
//
// Fails closed: a missing job, an unreadable API, or anything that ran and did
// not succeed is a failure. Only a job that never reached a machine passes.

import { pathToFileURL } from "node:url";

export const LABELS = ["macOS", "Windows"];

/** `passed`, `no-runner`, `pending`, or `failed` for one jobs-API record. */
export function classify(job) {
  if (!job) return "failed";
  if (job.status !== "completed") return "pending";
  if (job.conclusion === "success") return "passed";
  // A job that never got a machine has no runner and no steps. One that hit
  // `timeout-minutes` is `cancelled` too, but it has both.
  const neverStarted = !job.runner_id && (job.steps ?? []).length === 0;
  const gaveUp = ["cancelled", "failure"].includes(job.conclusion);
  return neverStarted && gaveUp ? "no-runner" : "failed";
}

/** One `{ name, state, conclusion }` per expected matrix leg. */
export function verdict(jobs) {
  return LABELS.map((label) => {
    const name = `verify-desktop (${label})`;
    const job = jobs.find((j) => j.name === name);
    return { name, state: classify(job), conclusion: job?.conclusion ?? "missing" };
  });
}

async function fetchJobs() {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_TOKEN } = process.env;
  const jobs = [];
  for (let page = 1; ; page++) {
    // `filter=latest` keeps a "re-run failed jobs" attempt complete: jobs that
    // were not re-run still report their earlier result.
    const response = await fetch(
      `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/jobs` +
        `?filter=latest&per_page=100&page=${page}`,
      {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${GITHUB_TOKEN}`,
        },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!response.ok) throw new Error(`jobs API answered ${response.status}`);
    const batch = (await response.json()).jobs;
    jobs.push(...batch);
    if (batch.length < 100) return jobs;
  }
}

async function main() {
  // The API can trail the scheduler by a few seconds, so an unfinished or
  // unreadable answer is asked again before it counts.
  let results = null;
  let error = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, 5_000));
    try {
      results = verdict(await fetchJobs());
      error = null;
      if (!results.some((r) => r.state === "pending")) break;
    } catch (e) {
      error = e;
    }
  }
  if (error || !results) {
    console.log(`::error::Could not read the verify-desktop results: ${error?.message}`);
    process.exitCode = 1;
    return;
  }

  for (const { name, state, conclusion } of results) {
    if (state === "passed") {
      console.log(`${name}: passed`);
    } else if (state === "no-runner") {
      console.log(
        `::warning::${name} never got a runner, so this commit is NOT verified there. ` +
          "Re-run the job once runners are available.",
      );
    } else {
      console.log(`::error::${name} concluded '${conclusion}' (${state}). Open that job for its output.`);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
