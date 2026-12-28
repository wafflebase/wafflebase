// One local verify run at a time per machine, across worktrees and clones.
//
// Every test runner takes all cores but one. A few sessions verifying at once
// starve each other until tests that are slow on their own cross their time
// limit, so a second run waits here for the first to end.
//
// THE LOCK IS A LISTENING PORT on 127.0.0.1. The kernel lets one process have
// it and takes it back when that process dies, `kill -9` included, so there is
// no stale lock to detect. A waiting run stays connected to the holder: the
// connection closing is what tells it to try again. When several wait, any of
// them may be next.
//
// It fails open. If the port cannot be used, another program has it, or one run
// holds it for 30 minutes, the command runs without the queue: verification must not depend on this file.
//
// Usage: node scripts/verify-queue.mjs <command> [args...]
//   WAFFLEBASE_VERIFY_QUEUE=off   run now, without waiting
// CI runs the command directly: each job has a machine of its own.

import { spawn } from "node:child_process";
import { constants } from "node:os";
import { connect, createServer } from "node:net";

const NAME = "wafflebase-verify-queue";
/** Below the ephemeral ranges of macOS and Linux, so no client socket takes it. */
const PORT = Number(process.env.WAFFLEBASE_VERIFY_QUEUE_PORT) || 27_483;
const HOST = "127.0.0.1";
/** A holder answers at once; this long only passes on a badly loaded machine. */
const GREETING_TIMEOUT_MS = 30_000;
const REMINDER_MS = 60_000;
/** More than twice a slow `verify:self`: a run this long is stuck. */
const HOLDER_LIMIT_MS = Number(process.env.WAFFLEBASE_VERIFY_QUEUE_LIMIT_MS) || 30 * 60_000;
/** A holder that is ending may hang up unnamed once or twice, never this often. */
const MAX_SILENT_TRIES = 50;

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("Usage: node scripts/verify-queue.mjs <command> [args...]");
  process.exit(2);
}

const say = (message) => console.error(`[verify:queue] ${message}`);

/** Resolves to the listening server, or null when the port is taken. */
function tryAcquire() {
  const greeting = `${JSON.stringify({
    name: NAME,
    pid: process.pid,
    cwd: process.cwd(),
    command: [command, ...args].join(" "),
    startedAt: Date.now(),
  })}\n`;
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => {
      socket.on("error", () => {}); // a waiting run that was interrupted
      socket.write(greeting);
    });
    server.once("error", (error) => {
      if (error.code === "EADDRINUSE") resolve(null);
      else reject(error);
    });
    server.listen({ port: PORT, host: HOST, exclusive: true }, () => resolve(server));
  });
}

function parseHolder(line) {
  try {
    const holder = JSON.parse(line);
    const valid =
      holder?.name === NAME &&
      Number.isInteger(holder.pid) &&
      typeof holder.cwd === "string" &&
      typeof holder.command === "string" &&
      Number.isFinite(holder.startedAt);
    return valid ? holder : null;
  } catch {
    return null;
  }
}

/** The text came over a socket: keep it from driving the terminal. */
const printable = (value) => String(value).replace(/[^\x20-\x7e\u00a0-\uffff]/g, "?").slice(0, 300);

/** Resolves when the holder is gone; rejects when the port is not a queue. */
function waitForHolder(onHolder) {
  return new Promise((resolve, reject) => {
    let received = "";
    let known = false;
    const socket = connect({ port: PORT, host: HOST });
    const giveUp = (reason) => {
      reject(new Error(reason));
      socket.destroy();
    };
    const notAQueue = () => giveUp(`port ${PORT} belongs to another program`);
    let timer = setTimeout(notAQueue, GREETING_TIMEOUT_MS);
    socket.setEncoding("utf8");
    socket.on("data", (data) => {
      if (known) return;
      received += data;
      const end = received.indexOf("\n");
      if (end === -1) {
        if (received.length > 65_536) notAQueue();
        return;
      }
      const holder = parseHolder(received.slice(0, end));
      if (!holder) return notAQueue();
      known = true;
      clearTimeout(timer);
      timer = setTimeout(
        () => giveUp(`pid ${printable(holder.pid)} is still running and may be stuck`),
        HOLDER_LIMIT_MS,
      );
      onHolder(holder);
    });
    socket.on("error", () => {}); // refused or reset: `close` follows
    socket.on("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function describe({ pid, cwd, command: running, startedAt }) {
  const minutes = Math.floor((Date.now() - startedAt) / 60_000);
  return `\`${printable(running)}\` in ${printable(cwd)} (pid ${printable(pid)}, running for ${minutes} min)`;
}

async function acquire() {
  let reminder;
  let silentTries = 0;
  try {
    for (;;) {
      const server = await tryAcquire();
      if (server) return server;
      silentTries += 1;
      await waitForHolder((holder) => {
        silentTries = 0;
        say(`waiting for ${describe(holder)}`);
        reminder = setInterval(() => say(`still waiting for ${describe(holder)}`), REMINDER_MS);
      });
      clearInterval(reminder);
      if (silentTries >= MAX_SILENT_TRIES) {
        throw new Error(`port ${PORT} is taken, but nothing on it answers`);
      }
      // Several runs wake together; spread them, and do not spin on a port
      // that refuses both a listener and a client.
      await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 80));
    }
  } finally {
    clearInterval(reminder);
  }
}

function run(env) {
  const child = spawn(command, args, {
    env,
    stdio: "inherit",
    // `pnpm` is a .cmd file on Windows, which only a shell can start.
    shell: process.platform === "win32",
  });
  // Stay alive until the command has ended, or the next run would start while
  // this one is still shutting down.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => child.kill(signal));
  }
  child.on("error", (error) => {
    say(`could not start ${command}: ${error.message}`);
    process.exit(127);
  });
  child.on("exit", (status, signal) => {
    process.exit(signal ? 128 + constants.signals[signal] : status);
  });
}

const env = { ...process.env };
const skip = env.CI || env.WAFFLEBASE_VERIFY_QUEUE === "off" || env.WAFFLEBASE_VERIFY_QUEUE_HELD;
if (!skip) {
  try {
    await acquire(); // the open server holds the port until this process ends
    env.WAFFLEBASE_VERIFY_QUEUE_HELD = "1";
    // This cap is for test runs that share the machine. This one has its turn.
    delete env.VITEST_MAX_WORKERS;
  } catch (error) {
    say(`running without the queue: ${error.message}`);
  }
}
run(env);
