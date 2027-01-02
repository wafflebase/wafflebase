// Runs the step of publish-ghpage.yml that picks the commit a scheduled run
// deploys, taken from the YAML, with a stand-in for `gh`.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const YAML = createRequire(path.join(REPO, "packages/cli/package.json"))("yaml");
const { steps } = YAML.parse(
  readFileSync(path.join(REPO, ".github/workflows/publish-ghpage.yml"), "utf8"),
).jobs["build-and-deploy"];
const step = steps.find((s) => s.name === "Find the newest commit that passed CI");

/** The step's exit status and output, where `gh` answers with these. */
function run(t, sha, status) {
  const dir = mkdtempSync(path.join(tmpdir(), "ghpage-commit-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const gh = path.join(dir, "gh");
  writeFileSync(
    gh,
    `#!/bin/sh\ncase "$2" in\n  */runs*) echo "${sha}" ;;\n  */compare/main...${sha}) echo "${status}" ;;\n  *) exit 9 ;;\nesac\n`,
  );
  chmodSync(gh, 0o755);
  const out = path.join(dir, "output");
  writeFileSync(out, "");
  const result = spawnSync("bash", ["-e", "-c", step.run], {
    env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", GITHUB_OUTPUT: out },
    encoding: "utf8",
  });
  return { status: result.status, output: readFileSync(out, "utf8") };
}

test("the newest green commit of main is built", (t) => {
  for (const status of ["identical", "behind"]) {
    assert.deepEqual(run(t, "abc123", status), { status: 0, output: "sha=abc123\n" });
  }
});

test("a commit that left main, or none at all, stops the run", (t) => {
  for (const status of ["diverged", "ahead", ""]) {
    assert.deepEqual(run(t, "abc123", status), { status: 1, output: "" });
  }
  assert.deepEqual(run(t, "", ""), { status: 1, output: "" });
});

test("the checkout uses what the step found, before main's tip", () => {
  const ref = steps.find((s) => s.name === "Checkout").with.ref;
  assert.equal(step.if, "github.event_name == 'schedule'");
  assert.match(ref, new RegExp(`steps\\.${step.id}\\.outputs\\.sha \\|\\| github\\.ref`));
});
