// The verdict on ci.yml's `verify-desktop` jobs: did the desktop crate FAIL, or
// did GitHub never hand the job a runner?
//
// Hosted macOS runners run short, and a job left waiting for one is cancelled
// after ~15 minutes, which concludes the whole CI run `failure`. GitHub has no
// "skip when no runner is free" setting, so `verify-desktop` is
// `continue-on-error` and this script decides from the jobs API instead.
//
// Fails closed: a missing job, an unreadable API, or anything that ran and did
// not succeed is a failure. Only a job GitHub says it found no runner for passes.

import { pathToFileURL } from "node:url";

export const LABELS = ["macOS", "Windows"];

/** A finished job that never got a machine: no runner and no steps. */
export function neverStarted(job) {
  return job.status === "completed" && !job.runner_id && (job.steps ?? []).length === 0;
}

/**
 * `passed`, `no-runner`, `pending`, or `failed` for one jobs-API record.
 * `job.annotations` holds its check run's messages, read only if it never started.
 */
export function classify(job) {
  if (!job) return "failed";
  if (job.status !== "completed") return "pending";
  if (job.conclusion === "success") {
    // The steps too, so `continue-on-error` can never launder a failed one.
    const bad = (job.steps ?? []).some((s) => !["success", "skipped"].includes(s.conclusion));
    return bad ? "failed" : "passed";
  }
  // GitHub's own words, because a retired image or a bad `runs-on` label never
  // starts either, and must not turn this lane off quietly. If the wording
  // changes, a shortage fails CI again, which is the safe direction.
  const shortage = (job.annotations ?? []).some((m) => /not acquired by Runner/i.test(m));
  return neverStarted(job) && shortage ? "no-runner" : "failed";
}

/** One `{ name, state, conclusion }` per expected matrix leg. */
export function verdict(jobs) {
  return LABELS.map((label) => {
    const name = `verify-desktop (${label})`;
    const job = jobs.find((j) => j.name === name);
    return { name, state: classify(job), conclusion: job?.conclusion ?? "missing" };
  });
}

async function get(url) {
  const response = await fetch(url, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

async function fetchJobs() {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  const jobs = [];
  for (let page = 1; ; page++) {
    // `filter=latest` keeps a "re-run failed jobs" attempt complete: jobs that
    // were not re-run still report their earlier result.
    const { jobs: batch } = await get(
      `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/jobs` +
        `?filter=latest&per_page=100&page=${page}`,
    );
    jobs.push(...batch);
    if (batch.length < 100) break;
  }
  for (const job of jobs) {
    if (job.name.startsWith("verify-desktop (") && neverStarted(job)) {
      job.annotations = (await get(`${job.check_run_url}/annotations`)).map((a) => a.message);
    }
  }
  return jobs;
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
