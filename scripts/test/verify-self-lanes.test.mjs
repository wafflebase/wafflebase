// The lane graph in `verify-self.mjs`, checked as data.
//
// The array is read back out of the runner via `--print-lanes` rather than
// imported, because importing that module runs the suite. So these assertions
// are made against the real array the runner uses, not a copy of it that could
// drift — which matters most for the two properties nothing else can catch: that
// every `needs` edge points backwards, and that every lane can actually be
// selected by something.

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  laneOrderViolations,
  readCiConfig,
  readWorkspaceGraph,
  selectGroupLaneNames,
  selectLaneNames,
} from "../changed-areas.mjs";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

// The group and shard are cleared: this suite runs INSIDE a CI job that sets
// them (`scripts:tests` is in `misc`), and must see the whole graph.
const runner = (args, env = {}) =>
  JSON.parse(
    execFileSync("node", ["scripts/verify-self.mjs", ...args], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      env: {
        ...process.env,
        WAFFLEBASE_COVERAGE: "",
        WAFFLEBASE_LANE_GROUP: "",
        WAFFLEBASE_SHARD: "",
        ...env,
      },
    }),
  );
const printLanes = (coverage) => runner(["--print-lanes"], { WAFFLEBASE_COVERAGE: coverage });

// The groups CI runs as parallel jobs; `ci.yml`'s verify-self-lanes matrix.
const GROUPS = ["packages", "misc", "frontend-test"];

const LANES = printLanes("");

const names = LANES.map((l) => l.name);
const byName = new Map(LANES.map((l) => [l.name, l]));

// Lanes with no `pkgs`, `tags` or `anyPkg`: they can only ever run on a full
// pass. Enumerated rather than merely counted, so ADDING one has to be a
// deliberate edit here — an accidentally selector-less lane would silently stop
// running on every filtered PR, which is the failure this file exists to catch.
const DELIBERATELY_FULL_ONLY = ["scripts:tests"];

test("the lane graph", async (t) => {
  await t.test("is non-trivial", () => {
    assert.ok(LANES.length > 20, `expected the decomposed set, got ${LANES.length}`);
  });

  await t.test("lane names are unique", () => {
    assert.equal(new Set(names).size, names.length);
  });

  await t.test("every needs edge points backwards at a known lane", () => {
    assert.deepEqual(laneOrderViolations(LANES), []);
  });

  await t.test("every pkgs entry is a real workspace package", () => {
    const graph = readWorkspaceGraph(REPO_ROOT);
    for (const lane of LANES) {
      for (const pkg of lane.pkgs) {
        assert.ok(
          Object.hasOwn(graph, pkg),
          `lane ${lane.name} names package "${pkg}", which is not in packages/`,
        );
      }
    }
  });

  await t.test("every inert tag in harness.config.json is claimed by a lane", () => {
    // The failure this catches is silent and expensive: an inert entry whose tag
    // no lane selects stops forcing a full run AND leaves its paths tested by
    // nothing, which reads as a fast CI rather than as missing coverage. It bites
    // hardest for the inert *packages* — an inert match short-circuits the
    // packages/ classification, so `pkgs` alone can never select their lane.
    const laneTags = new Set(LANES.flatMap((l) => l.tags));
    for (const entry of readCiConfig(REPO_ROOT).inert) {
      for (const tag of entry.tags ?? []) {
        assert.ok(
          laneTags.has(tag),
          `inert tag "${tag}" (${entry.paths.join(", ")}) is claimed by no lane`,
        );
      }
    }
  });

  await t.test("only the enumerated lanes lack a selector", () => {
    const selectorless = LANES.filter(
      (l) => l.pkgs.length === 0 && l.tags.length === 0 && !l.anyPkg,
    ).map((l) => l.name);
    assert.deepEqual(selectorless, DELIBERATELY_FULL_ONLY);
  });

  await t.test("every workspace package is covered by some lane", () => {
    // A package with no lane naming it would be typechecked and tested by
    // nothing on a filtered run, while still looking covered because the full
    // run tests it. Only packages with a manifest are in the graph, which is why a
    // manifest-less directory (`packages/design-sdk` was one) cannot appear here.
    const graph = readWorkspaceGraph(REPO_ROOT);
    const covered = new Set(LANES.flatMap((l) => l.pkgs));
    for (const pkg of Object.keys(graph)) {
      assert.ok(covered.has(pkg), `no lane covers packages/${pkg}`);
    }
  });
});

test("selection against the real lane graph", async (t) => {
  const select = (resolved) => selectLaneNames(LANES, resolved);

  await t.test("full selects every lane", () => {
    assert.equal(select({ full: true }).size, LANES.length);
  });

  await t.test("an agent-only change runs three cheap lanes", () => {
    const selected = select({ full: false, packages: [], tags: ["agent"] });
    assert.deepEqual([...selected].sort(), ["agent-arms:tests", "agent:tests", "lint:scripts"]);
  });

  await t.test("a docs-prose change runs the prose lanes and entropy's builds", () => {
    const selected = select({ full: false, packages: [], tags: ["docsProse"] });
    assert.ok(selected.has("verify:entropy"));
    assert.ok(selected.has("verify:doc-index"));
    // Pulled in by `needs`, not by a tag — entropy wants every dist present.
    assert.ok(selected.has("core:build"));
    assert.ok(selected.has("slides:build"));
    assert.ok(!selected.has("frontend:test"));
    assert.ok(!selected.has("backend:test"));
  });

  await t.test("a .claude-only change runs nothing", () => {
    assert.equal(select({ full: false, packages: [], tags: [] }).size, 0);
  });

  await t.test("a notes change runs notes and its dependents, not its siblings", () => {
    // The reverse closure of `notes` is {notes, frontend}.
    const selected = select({
      full: false,
      packages: ["notes", "frontend"],
      tags: [],
    });
    assert.ok(selected.has("notes:check"));
    assert.ok(selected.has("frontend:test"));
    assert.ok(selected.has("frontend:build"));
    assert.ok(selected.has("verify:frontend:chunks"));
    // core:build is reached only through frontend:test's `needs`.
    assert.ok(selected.has("core:build"), "the needs closure must pull core:build");
    // Siblings that cannot be affected.
    assert.ok(!selected.has("sheets:check"));
    assert.ok(!selected.has("backend:test"));
    assert.ok(!selected.has("cli:check"));
    // entropy runs on any package change.
    assert.ok(selected.has("verify:entropy"));
  });

  await t.test("a documentation change runs its build and the theme test", () => {
    const selected = select({
      full: false,
      packages: ["documentation"],
      tags: ["documentation"],
    });
    assert.ok(selected.has("documentation:build"));
    // The Korean pages are checked against the English ones.
    assert.ok(selected.has("verify:docs-ko"));
    // core's docs-site-theme test reads the docs theme.
    assert.ok(selected.has("core:test"));
    assert.ok(!selected.has("frontend:build"));
    assert.ok(!selected.has("sheets:check"));
  });

  await t.test("a core change reaches every package lane", () => {
    const graph = readWorkspaceGraph(REPO_ROOT);
    const selected = select({
      full: false,
      packages: Object.keys(graph),
      tags: [],
    });
    for (const lane of LANES) {
      if (lane.pkgs.length === 0) continue;
      assert.ok(selected.has(lane.name), `${lane.name} must run when core changes`);
    }
  });

  await t.test("a selected lane never runs without its prerequisites", () => {
    // Exhaustive over the graph: for each lane, build the narrowest resolution
    // that selects it, then walk its whole `needs` chain and assert every link
    // came along. One missing link means a lane running against an unbuilt
    // dependency, which fails as if the change under test were broken.
    for (const lane of LANES) {
      const selected = selectLaneNames(LANES, {
        full: false,
        packages: lane.pkgs,
        tags: lane.tags,
      });
      if (!selected.has(lane.name)) continue; // a full-only lane; nothing to check
      const pending = [...lane.needs];
      while (pending.length > 0) {
        const need = pending.pop();
        assert.ok(
          selected.has(need),
          `${lane.name} was selected without its prerequisite ${need}`,
        );
        pending.push(...(byName.get(need)?.needs ?? []));
      }
    }
  });
});

test("coverage lanes run the same tests, with coverage", async (t) => {
  // `ci.yml` sets `WAFFLEBASE_COVERAGE=1` and uploads one `lcov.info` per
  // package below, so their lanes must collect it. (Backend coverage stays a
  // tolerated step of its own; see the `backend:test` lane.) And a
  // `coverageCmd` may only add the coverage flag: the lane's verdict must not
  // depend on whether CI wanted coverage that run.
  const covered = LANES.filter((l) => l.coverageCmd);

  for (const pkg of ["sheets", "cli", "docs"]) {
    await t.test(`${pkg} has a coverage lane`, () => {
      assert.ok(
        covered.some((l) => l.pkgs.includes(pkg)),
        `no lane for ${pkg} has a coverageCmd, so CI would test ${pkg} twice`,
      );
    });
  }

  for (const lane of covered) {
    await t.test(`${lane.name} only adds coverage`, () => {
      assert.equal(lane.coverageCmd.replace(/ test --coverage\b/g, " test"), lane.cmd);
      assert.notEqual(lane.coverageCmd, lane.cmd);
    });
  }
});

test("WAFFLEBASE_COVERAGE switches exactly the coverage lanes", () => {
  // Runs the runner's own switch (`laneCommand`) under both settings, rather
  // than re-deriving it here.
  const withCoverage = new Map(printLanes("1").map((l) => [l.name, l.run]));
  for (const lane of LANES) {
    assert.equal(lane.run, lane.cmd, `${lane.name} must run its cmd by default`);
    assert.equal(
      withCoverage.get(lane.name),
      lane.coverageCmd ?? lane.cmd,
      `${lane.name} under WAFFLEBASE_COVERAGE=1`,
    );
  }
});

test("lane groups split the suite without losing a lane", async (t) => {
  const FULL = { full: true };
  const all = selectLaneNames(LANES, FULL);
  const perGroup = new Map(GROUPS.map((g) => [g, selectGroupLaneNames(LANES, FULL, g)]));

  await t.test("every lane has a known home group", () => {
    for (const lane of LANES) {
      assert.ok(GROUPS.includes(lane.group), `${lane.name} has group ${JSON.stringify(lane.group)}`);
    }
  });

  await t.test("the groups' union is every lane", () => {
    const union = new Set([...perGroup.values()].flatMap((s) => [...s]));
    assert.deepEqual([...union].sort(), [...names].sort());
  });

  await t.test("only builds run in more than one group", () => {
    // A build pulled in by `needs` is the one thing two jobs may both run. A
    // test or check in two groups would be run twice and double-counted.
    for (const lane of LANES) {
      const homes = GROUPS.filter((g) => perGroup.get(g).has(lane.name));
      if (homes.length > 1) {
        assert.match(lane.name, /:build$/, `${lane.name} runs in ${homes.join(", ")}`);
      }
    }
  });

  await t.test("a group carries every build its lanes need", () => {
    for (const [group, set] of perGroup) {
      for (const name of set) {
        for (const need of byName.get(name).needs) {
          assert.ok(set.has(need), `${group}: ${name} runs without ${need}`);
        }
      }
    }
  });

  await t.test("a group composes with the changed-areas selection", () => {
    // A notes change: frontend-test gets frontend:test and its build, and the
    // packages group — no notes lane lives there — gets nothing at all, even
    // though misc's `verify:entropy` pulls in builds whose home is packages.
    const resolved = { full: false, packages: ["notes", "frontend"], tags: [] };
    const group = (g) => selectGroupLaneNames(LANES, resolved, g);
    assert.deepEqual([...group("frontend-test")].sort(), ["core:build", "frontend:test"]);
    assert.equal(group("packages").size, 0);
    assert.ok(group("misc").has("notes:check"));
    assert.ok(group("misc").has("slides:build"), "entropy's builds run where entropy does");
    // Never wider than the ungrouped selection, and together they cover it.
    // Exhaustive over each lane's narrowest resolution, as the prerequisite test
    // above is.
    for (const r of [resolved, ...LANES.map((l) => ({ full: false, packages: l.pkgs, tags: l.tags }))]) {
      const selected = selectLaneNames(LANES, r);
      const union = new Set(GROUPS.flatMap((g) => [...selectGroupLaneNames(LANES, r, g)]));
      assert.deepEqual([...union].sort(), [...selected].sort(), JSON.stringify(r));
    }
  });

  await t.test("no group is the whole selection", () => {
    assert.deepEqual(selectGroupLaneNames(LANES, FULL, ""), all);
  });

  await t.test("the runner's plan agrees, and shards only the shardable lane", () => {
    const plan = runner(["--print-plan"], {
      WAFFLEBASE_CHANGED_AREAS: JSON.stringify({ full: true }),
      WAFFLEBASE_LANE_GROUP: "frontend-test",
      WAFFLEBASE_SHARD: "2/3",
    });
    assert.deepEqual(plan.lanes, [
      { name: "core:build", run: "pnpm core build" },
      { name: "frontend:test", run: "pnpm frontend test --shard=2/3" },
    ]);
    const shardable = LANES.filter((l) => l.shardable).map((l) => l.name);
    assert.deepEqual(shardable, ["frontend:test"]);
  });

  await t.test("an unknown group or malformed shard refuses to run", () => {
    for (const env of [{ WAFFLEBASE_LANE_GROUP: "frontend" }, { WAFFLEBASE_SHARD: "4/3" }, { WAFFLEBASE_SHARD: "1-3" }]) {
      assert.throws(
        () => runner(["--print-plan"], { WAFFLEBASE_CHANGED_AREAS: JSON.stringify({ full: true }), ...env }),
        (e) => e.status === 2,
        JSON.stringify(env),
      );
    }
  });
});
