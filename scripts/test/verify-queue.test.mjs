import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const QUEUE = path.join(ROOT, "scripts", "verify-queue.mjs");

/** A port nothing listens on, so no test meets the machine's real queue. */
async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A failed assertion must not leave a holder running, or this file never ends. */
const children = new Set();
after(() => {
  for (const child of children) child.kill("SIGTERM");
});

/** Runs `node -e <code>` through the queue, away from the caller's CI/queue env. */
function queued(port, code, env = {}) {
  const base = { ...process.env };
  for (const name of [
    "CI",
    "VITEST_MAX_WORKERS",
    "WAFFLEBASE_VERIFY_QUEUE",
    "WAFFLEBASE_VERIFY_QUEUE_HELD",
  ]) delete base[name];
  const child = spawn(process.execPath, [QUEUE, process.execPath, "-e", code], {
    env: { ...base, WAFFLEBASE_VERIFY_QUEUE_PORT: String(port), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(child);
  child.on("exit", () => children.delete(child));
  const run = { child, out: "", err: "" };
  child.stdout.on("data", (d) => (run.out += d));
  child.stderr.on("data", (d) => (run.err += d));
  run.done = new Promise((resolve) =>
    child.on("close", (status, signal) => resolve({ status, signal, out: run.out, err: run.err })),
  );
  return run;
}

async function until(check, what) {
  const deadline = Date.now() + 20_000;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const HOLD = "console.log('started'); setInterval(() => {}, 1000)";

function scratch(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "verify-queue-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("runs on one port never overlap, and each one runs", async (t) => {
  const port = await freePort();
  const log = path.join(scratch(t), "log");
  const code = `const fs = require("node:fs");
    fs.appendFileSync(${JSON.stringify(log)}, "start\\n");
    setTimeout(() => fs.appendFileSync(${JSON.stringify(log)}, "end\\n"), 150);`;
  const results = await Promise.all([1, 2, 3, 4].map(() => queued(port, code).done));
  assert.deepEqual(results.map((r) => r.status), [0, 0, 0, 0]);
  assert.deepEqual(
    readFileSync(log, "utf8").trim().split("\n"),
    ["start", "end", "start", "end", "start", "end", "start", "end"],
  );
});

test("a waiting run says what it waits for, and starts when that ends", async (t) => {
  const port = await freePort();
  const go = path.join(scratch(t), "go");
  const first = queued(
    port,
    `console.log("started");
     setInterval(() => require("node:fs").existsSync(${JSON.stringify(go)}) && process.exit(0), 20)`,
  );
  await until(() => first.out.includes("started"), "the first run");
  const second = queued(port, "console.log('second ran')");
  await until(() => second.err.includes("waiting"), "the waiting message");
  assert.match(second.err, new RegExp(`pid ${first.child.pid}\\b`));
  assert.ok(second.err.includes(process.cwd()), second.err);
  assert.equal(second.out, "");
  assert.equal(existsSync(go), false);
  (await import("node:fs")).writeFileSync(go, "");
  assert.equal((await first.done).status, 0);
  const result = await second.done;
  assert.equal(result.status, 0);
  assert.match(result.out, /second ran/);
});

test("a killed holder leaves nothing that blocks the next run", async () => {
  const port = await freePort();
  const code = `process.stdout.write("pid=" + process.pid + ";"); setInterval(() => {}, 1000)`;
  const first = queued(port, code);
  await until(() => /pid=\d+;/.test(first.out), "the first run");
  const orphan = Number(/pid=(\d+);/.exec(first.out)[1]);
  first.child.kill("SIGKILL");
  try {
    const next = await queued(port, "").done;
    assert.equal(next.status, 0);
    assert.doesNotMatch(next.err, /without the queue/); // it took the lock
  } finally {
    // SIGKILL cannot be forwarded, so its child is this test's to stop.
    process.kill(orphan, "SIGKILL");
  }
});

test("the exit code is the command's own", async () => {
  const port = await freePort();
  assert.equal((await queued(port, "process.exit(7)").done).status, 7);
});

test("a signal reaches the command and is reported as a failure", async () => {
  const port = await freePort();
  const run = queued(port, HOLD);
  await until(() => run.out.includes("started"), "the run");
  run.child.kill("SIGTERM");
  assert.equal((await run.done).status, 143);
});

test("a signal ends a run that is still waiting", async () => {
  const port = await freePort();
  const first = queued(port, HOLD);
  await until(() => first.out.includes("started"), "the first run");
  const second = queued(port, "console.log('ran')");
  await until(() => second.err.includes("waiting"), "the waiting message");
  second.child.kill("SIGINT");
  const result = await second.done;
  assert.notEqual(result.status, 0);
  assert.equal(result.out, "");
  first.child.kill("SIGTERM");
  await first.done;
});

test("a queued command inside a queued command does not wait for itself", async () => {
  const port = await freePort();
  const inner = `const r = require("node:child_process").spawnSync(process.execPath,
      [${JSON.stringify(QUEUE)}, process.execPath, "-e", "console.log('inner ran')"],
      { stdio: "inherit", timeout: 15000 });
    process.exit(r.status ?? 1)`;
  const result = await queued(port, inner).done;
  assert.equal(result.status, 0, result.err);
  assert.match(result.out, /inner ran/);
});

test("the holder gets every core; a run that skips the queue keeps its cap", async () => {
  const port = await freePort();
  const code = "console.log('cap=' + process.env.VITEST_MAX_WORKERS)";
  const cap = { VITEST_MAX_WORKERS: "3" };
  assert.match((await queued(port, code, cap).done).out, /cap=undefined/);
  assert.match((await queued(port, code, { ...cap, CI: "true" }).done).out, /cap=3/);
  assert.match(
    (await queued(port, code, { ...cap, WAFFLEBASE_VERIFY_QUEUE: "off" }).done).out,
    /cap=3/,
  );
});

test("CI and an explicit opt-out do not wait", async () => {
  const port = await freePort();
  const first = queued(port, HOLD);
  await until(() => first.out.includes("started"), "the first run");
  for (const env of [{ CI: "true" }, { WAFFLEBASE_VERIFY_QUEUE: "off" }]) {
    const result = await queued(port, "console.log('ran')", env).done;
    assert.equal(result.status, 0);
    assert.match(result.out, /ran/);
  }
  first.child.kill("SIGTERM");
  await first.done;
});

test("another program on the port does not block verification", async (t) => {
  const server = createServer((socket) => socket.end("SSH-2.0-something\r\n"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const result = await queued(server.address().port, "console.log('ran')").done;
  assert.equal(result.status, 0);
  assert.match(result.out, /ran/);
  assert.match(result.err, /without the queue/);
});

test("a malformed greeting does not block verification", async (t) => {
  for (const fields of [{}, { pid: 1, cwd: "/a", command: "x", startedAt: { toString: null } }]) {
    const greeting = JSON.stringify({ name: "wafflebase-verify-queue", ...fields });
    const server = createServer((socket) => {
      socket.on("error", () => {});
      socket.write(`${greeting}\n`);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const result = await queued(server.address().port, "console.log('ran')", {
      WAFFLEBASE_VERIFY_QUEUE_LIMIT_MS: "2000",
    }).done;
    assert.equal(result.status, 0, result.err);
    assert.match(result.out, /ran/);
    assert.match(result.err, /belongs to another program/);
  }
});

test("a port that hangs up without a word does not block verification", async (t) => {
  const server = createServer((socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const result = await queued(server.address().port, "console.log('ran')").done;
  assert.equal(result.status, 0);
  assert.match(result.out, /ran/);
  assert.match(result.err, /without the queue/);
});

test("a holder that never ends does not block the next run for good", async () => {
  const port = await freePort();
  const holder = queued(port, HOLD);
  await until(() => holder.out.includes("started"), "the holder to start");
  const next = await queued(port, "console.log('ran')", {
    WAFFLEBASE_VERIFY_QUEUE_LIMIT_MS: "200",
  }).done;
  assert.equal(next.status, 0);
  assert.match(next.out, /ran/);
  assert.match(next.err, /waiting for/);
  assert.match(next.err, /without the queue: .*still running/);
  holder.child.kill("SIGTERM");
  await holder.done;
});

test("a holder's text cannot send escape sequences to the terminal", async (t) => {
  const server = createServer((socket) => {
    socket.write(`${JSON.stringify({
      name: "wafflebase-verify-queue",
      pid: 1,
      cwd: "/a\u001b]52;c;eA==\u0007\u009b2J",
      command: "x\r\ny",
      startedAt: 0,
    })}\n`);
    socket.on("error", () => {});
    setTimeout(() => {
      server.close();
      socket.destroy();
    }, 200);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const result = await queued(server.address().port, "").done;
  assert.equal(result.status, 0);
  assert.match(result.err, /waiting for/);
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(result.err, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
});

test("verify:fast and verify:self go through the queue", () => {
  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(scripts["verify:fast"], "node ./scripts/verify-queue.mjs pnpm verify:fast:run");
  assert.equal(
    scripts["verify:self"],
    "node ./scripts/verify-queue.mjs node ./scripts/verify-self.mjs",
  );
});
