// Runs the "Cleanup old assets" step of publish-ghpage.yml, taken from the
// YAML, against throwaway repositories. The step force-pushes the branch
// wafflebase.io is served from, so what it keeps is worth executing rather
// than pattern-matching.

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const YAML = createRequire(path.join(REPO, "packages/cli/package.json"))("yaml");

const { steps } = YAML.parse(
  readFileSync(path.join(REPO, ".github/workflows/publish-ghpage.yml"), "utf8"),
).jobs["build-and-deploy"];
const cleanup = steps.find((s) => s.name === "Cleanup old assets").run;

// A hook runs this suite with GIT_DIR and friends set, which would point every
// git call below at the real repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
Object.assign(env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
for (const role of ["AUTHOR", "COMMITTER"]) {
  env[`GIT_${role}_NAME`] = "test";
  env[`GIT_${role}_EMAIL`] = "test@example.com";
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

function write(root, file, text) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "ghpage-cleanup-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const origin = path.join(dir, "origin.git");
  const url = `file://${origin}`; // a plain path would ignore --depth
  git(dir, "init", "-q", "--bare", origin);

  // The checkout the job runs in: main, not gh-pages.
  const checkout = path.join(dir, "checkout");
  git(dir, "init", "-q", "-b", "main", checkout);
  git(checkout, "commit", "-q", "--allow-empty", "-m", "main");
  git(checkout, "remote", "add", "origin", url);
  git(checkout, "push", "-q", "origin", "main");

  let clones = 0;
  return {
    /** What the Deploy step does: one additive commit on a shallow clone. */
    deploy(
      n,
      manifest = [`assets/app-${n}.js`, `docs/assets/doc-${n}.js`],
      name = `2026010${n}T000000Z.txt`,
      pages = [],
    ) {
      const site = path.join(dir, `site-${clones++}`);
      if (git(origin, "for-each-ref", "refs/heads/gh-pages")) {
        git(dir, "clone", "-q", "--depth=1", "--single-branch", "-b", "gh-pages", url, site);
      } else {
        git(dir, "init", "-q", "-b", "gh-pages", site);
        git(site, "remote", "add", "origin", url);
        write(site, "CNAME", "example.com\n");
        write(site, "pdfjs/worker.js", "stable name\n");
      }
      write(site, "index.html", `build ${n}\n`);
      write(site, `assets/app-${n}.js`, `app ${n}\n`);
      write(site, `docs/assets/doc-${n}.js`, `doc ${n}\n`);
      for (const id of pages) write(site, `t/${id}.html`, `${id}\n`);
      write(site, `.manifests/${name}`, manifest.map((f) => `${f}\n`).join(""));
      git(site, "add", "-A");
      git(site, "commit", "-q", "-m", `deploy ${n}`);
      git(site, "push", "-q", "origin", "gh-pages");
    },
    /** `bash -e` is how Actions runs a `run:` block. */
    cleanup(script = cleanup) {
      return spawnSync("bash", ["-e", "-c", script.replaceAll("/tmp/", `${dir}/`)], {
        cwd: checkout,
        env,
        encoding: "utf8",
      });
    },
    /** The template pages of the build in the checkout. */
    build(...ids) {
      const dist = path.join(checkout, "packages/frontend/dist");
      rmSync(dist, { recursive: true, force: true });
      for (const id of ids) write(dist, `t/${id}.html`, `${id}\n`);
    },
    tip: () => git(origin, "rev-parse", "gh-pages"),
    commits: () => Number(git(origin, "rev-list", "--count", "gh-pages")),
    files: () => git(origin, "ls-tree", "-r", "--name-only", "gh-pages").split("\n"),
    message: () => git(origin, "log", "-1", "--format=%s", "gh-pages"),
    built: () => git(checkout, "rev-parse", "HEAD"),
    show: (file) => git(origin, "show", `gh-pages:${file}`),
    main: () => git(origin, "rev-list", "--count", "main"),
  };
}

const siteOf = (...builds) =>
  [
    "CNAME",
    "index.html",
    "pdfjs/worker.js",
    ...builds.flatMap((n) => [
      `.manifests/2026010${n}T000000Z.txt`,
      `assets/app-${n}.js`,
      `docs/assets/doc-${n}.js`,
    ]),
  ].sort();

test("every deploy leaves one commit holding the newest three builds", (t) => {
  const f = fixture(t);
  for (let n = 1; n <= 5; n++) {
    f.deploy(n);
    const run = f.cleanup();
    assert.equal(run.status, 0, run.stderr);
    assert.equal(f.commits(), 1);
    assert.deepEqual(f.files().sort(), siteOf(...[n - 2, n - 1, n].filter((b) => b > 0)));
    assert.equal(f.show("index.html"), `build ${n}`);
    assert.equal(f.message(), `Deploy ${f.built()}`);
  }
  assert.equal(f.main(), "1");
});

test("the first run drops history that already piled up", (t) => {
  const f = fixture(t);
  for (let n = 1; n <= 5; n++) f.deploy(n);
  assert.equal(f.commits(), 5);
  const run = f.cleanup();
  assert.equal(run.status, 0, run.stderr);
  assert.equal(f.commits(), 1);
  assert.deepEqual(f.files().sort(), siteOf(3, 4, 5));
});

test("a manifest missing a tree fails the step and leaves the branch alone", (t) => {
  const f = fixture(t);
  f.deploy(1);
  f.deploy(2, ["assets/app-2.js"]);
  const before = f.tip();
  assert.equal(f.cleanup().status, 1);
  assert.equal(f.tip(), before);
});

// The pruned tree is the only copy left, so a keep-set cut short by a read
// error must stop the step. The space splits the oldest name into two paths
// that do not exist.
test("an unreadable manifest fails the step and leaves the branch alone", (t) => {
  const f = fixture(t);
  f.deploy(1, undefined, "20260101 bad.txt");
  f.deploy(2);
  const before = f.tip();
  assert.notEqual(f.cleanup().status, 0);
  assert.equal(f.tip(), before);
});

test("a deploy that lands mid-run is not overwritten", (t) => {
  const f = fixture(t);
  f.deploy(1);
  const [head, tail] = cleanup.split(/^(?=TREE=)/m);
  assert.ok(tail, "expected the step to build its tree in a TREE= line");
  assert.equal(f.cleanup(head).status, 0);
  f.deploy(2);
  const landed = f.tip();
  // Resume where the first half stopped, holding its now-stale BASE.
  const resume = `BASE=$(git rev-parse gh-pages-tmp-base)\nKEEP_COUNT=3\ncd gh-pages-tmp\n${tail}`;
  const stale = f.cleanup(
    `git tag gh-pages-tmp-base "$(git -C gh-pages-tmp rev-parse HEAD)"\n${resume}`,
  );
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /stale info/);
  assert.equal(f.tip(), landed);
});

test("the page of a withdrawn template goes, the others stay", (t) => {
  const f = fixture(t);
  const pages = () => f.files().filter((file) => file.startsWith("t/"));
  f.deploy(1, undefined, undefined, ["a", "b"]);
  f.build("b", "c");
  f.deploy(2, undefined, undefined, ["b", "c"]);
  assert.equal(f.cleanup().status, 0);
  assert.deepEqual(pages(), ["t/b.html", "t/c.html"]);
  // A build without template pages says nothing about the published ones.
  f.build();
  f.deploy(3);
  assert.equal(f.cleanup().status, 0);
  assert.deepEqual(pages(), ["t/b.html", "t/c.html"]);
});

test("rebuilds of one commit take one place among the builds kept", (t) => {
  const f = fixture(t);
  f.deploy(1);
  f.deploy(2);
  for (const day of [3, 4, 5]) {
    f.deploy(2, undefined, `2026010${day}T000000Z.txt`);
    const run = f.cleanup();
    assert.equal(run.status, 0, run.stderr);
  }
  const files = f.files();
  assert.ok(files.includes("assets/app-1.js"));
  assert.deepEqual(
    files.filter((file) => file.startsWith(".manifests/")).sort(),
    [".manifests/20260101T000000Z.txt", ".manifests/20260105T000000Z.txt"],
  );
});
