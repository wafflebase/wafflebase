import { execSync } from "node:child_process";
import { accessSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PREFIX = "[verify:browser]";
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");

const isDocker = process.env.WAFFLEBASE_DOCKER_BROWSER === "true";

// Each lane, by the name CI's `verify-browser-lanes` matrix passes on the
// command line. No arguments runs all of them, in this order, which is what
// `pnpm verify:ci` and the local Docker runner want. CI splits them across
// parallel jobs instead: visual alone takes about as long as the other two
// together, so one job each is the balanced cut.
const LANES = {
  visual: "pnpm verify:frontend:visual",
  interaction: "pnpm verify:frontend:interaction",
  // The UI hunter's free oracles. Runs here rather than in `verify:self` because it
  // needs Chromium, and because an oracle that silently stops firing is invisible
  // from the outside — a run with no findings and a run with a dead detector produce
  // the same empty report, so the detector needs its own lane.
  "hunt-oracles": "pnpm verify:hunt:oracles",
};

const requested = process.argv.slice(2).flatMap((arg) => arg.split(/[\s,]+/)).filter(Boolean);
const unknown = requested.filter((name) => !Object.hasOwn(LANES, name));
if (unknown.length > 0) {
  // Fail loudly: a typo in a CI matrix entry must not turn into a job that
  // runs nothing and reports green.
  console.error(
    `${PREFIX} Unknown lane(s): ${unknown.join(", ")}. Known: ${Object.keys(LANES).join(", ")}.`,
  );
  process.exit(2);
}
const selected = requested.length > 0 ? requested : Object.keys(LANES);

function isPlaywrightAvailable() {
  try {
    const require = createRequire(
      path.resolve(repoRoot, "packages/frontend/package.json"),
    );
    const playwrightPath = require.resolve("playwright");
    const { chromium } = require(playwrightPath);
    if (!chromium) return false;
    const execPath = chromium.executablePath();
    accessSync(execPath);
    return true;
  } catch {
    return false;
  }
}

if (!isDocker && !isPlaywrightAvailable()) {
  console.log(
    `${PREFIX} ⚠ Chromium not found — skipping browser lanes.`,
  );
  console.log(
    `${PREFIX}   Install with: pnpm --filter @wafflebase/frontend exec playwright install chromium`,
  );
  process.exit(0);
}

console.log(`${PREFIX} Chromium found — running browser lanes.`);

// Build library packages that frontend depends on. Core must come
// first because sheets/docs/slides/frontend all import
// `@wafflebase/core` (geometry, tokens) from its gitignored `dist/`.
console.log(`${PREFIX} Building library packages...`);
try {
  execSync("pnpm core build", {
    cwd: repoRoot,
    stdio: "inherit",
  });
  execSync("pnpm --filter @wafflebase/sheets build", {
    cwd: repoRoot,
    stdio: "inherit",
  });
} catch (error) {
  console.error(`${PREFIX} Library build failed.`);
  process.exit(error.status ?? 1);
}

try {
  for (const name of selected) {
    console.log(`${PREFIX} Lane ${name}.`);
    execSync(LANES[name], {
      cwd: repoRoot,
      stdio: "inherit",
    });
  }
} catch (error) {
  process.exit(error.status ?? 1);
}
