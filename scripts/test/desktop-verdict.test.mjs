import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { LABELS, classify, verdict } from "../ci/desktop-verdict.mjs";

const done = (conclusion, extra = {}) => ({
  status: "completed",
  conclusion,
  runner_id: 7,
  steps: [{ name: "Test", conclusion }],
  ...extra,
});
// As the API returned job 159017267337, which waited 15 minutes for a Mac.
const noRunner = done("cancelled", {
  runner_id: 0,
  runner_name: "",
  steps: [],
  annotations: [
    "The job was not acquired by Runner of type hosted even after multiple attempts",
    "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.",
  ],
});

test("only a job that never got a runner is excused", () => {
  assert.equal(classify(done("success")), "passed");
  assert.equal(classify(noRunner), "no-runner");

  assert.equal(classify(done("failure")), "failed");
  assert.equal(classify(done("cancelled")), "failed", "timeout-minutes on a real runner");
  assert.equal(classify(done("cancelled", { steps: [] })), "failed", "runner lost before its first step");
  assert.equal(classify({ ...noRunner, annotations: ["The run was canceled by @someone."] }), "failed");
  assert.equal(classify({ ...noRunner, annotations: undefined }), "failed", "bad label, retired image");
  assert.equal(
    classify(done("success", { steps: [{ name: "Test", conclusion: "failure" }] })),
    "failed",
    "continue-on-error must not launder a failed step",
  );
  assert.equal(classify({ status: "queued", conclusion: null }), "pending");
});

test("a missing leg fails, and one leg does not excuse the other", () => {
  const mac = { ...noRunner, name: "verify-desktop (macOS)" };
  assert.deepEqual(verdict([mac]).map((r) => r.state), ["no-runner", "failed"]);
  const windows = { ...done("failure"), name: "verify-desktop (Windows)" };
  assert.deepEqual(verdict([mac, windows]).map((r) => r.state), ["no-runner", "failed"]);
});

test("ci.yml wires the verdict to verify-desktop", () => {
  const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const block = (name) => {
    const [, rest] = ci.split(`\n  ${name}:\n`);
    assert.ok(rest, `ci.yml has no ${name} job`);
    return rest.split(/\n {2}[A-Za-z0-9_-]+:\n/)[0];
  };
  const lanes = block("verify-desktop");
  const gate = block("verify-desktop-verdict");

  assert.deepEqual([...lanes.matchAll(/- label: (\S+)/g)].map((m) => m[1]), LABELS);

  // `continue-on-error` hides a real failure unless the verdict always runs.
  assert.match(lanes, /^ {4}continue-on-error: true$/m);
  assert.match(gate, /needs: verify-desktop$/m);
  for (const scope of ["actions", "checks"]) assert.match(gate, new RegExp(`^ {6}${scope}: read\\b`, "m"));
  assert.match(gate, /^ {4}if: \$\{\{ always\(\) \}\}$/m);
  assert.match(gate, /run: node \.\/scripts\/ci\/desktop-verdict\.mjs/);

  // `runs-on` cannot read `env`, so it repeats RUN_DESKTOP's condition. If they
  // drift, the cargo steps run on Ubuntu or a no-op waits for a Mac again.
  const flat = lanes.replace(/\s+/g, " ");
  const runsOn = flat.match(/runs-on: >- \$\{\{ \((.+?)\) && matrix\.runner \|\| 'ubuntu-latest' \}\}/);
  const runDesktop = flat.match(/RUN_DESKTOP: >- \$\{\{ (.+?) \}\}/);
  assert.ok(runsOn && runDesktop, "verify-desktop's runs-on or RUN_DESKTOP changed shape");
  assert.equal(runsOn[1], runDesktop[1]);
});
