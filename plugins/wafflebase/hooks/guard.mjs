#!/usr/bin/env node
// Entry point for the PreToolUse(Bash) hook; the decision logic and its
// rationale live in guard-lib.mjs.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decide,
  listenBot,
  listeningFor,
  recordListening,
  safe,
} from './guard-lib.mjs';

function loadTable() {
  const here = dirname(fileURLToPath(import.meta.url));
  return JSON.parse(readFileSync(join(here, 'command-safety.json'), 'utf8'));
}

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

/**
 * A path with symlinks resolved, also for a file that does not exist yet:
 * the nearest existing ancestor is resolved and the rest re-appended, so a
 * symlinked directory cannot carry an edit into the plugin unnoticed.
 */
function realPath(p) {
  let head = p;
  const tail = [];
  for (;;) {
    try {
      return join(realpathSync(head), ...tail.reverse());
    } catch {
      const parent = dirname(head);
      if (parent === head) return p;
      tail.push(basename(head));
      head = parent;
    }
  }
}

const PLUGIN_ROOT = realPath(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

// Which sessions listen as a bot (docs/design/agent-runner.md § 5): one
// file per session in a directory of its own — no read-modify-write shared
// between sessions, and no bot's agent file can collide with it. The guard
// protects ~/.wafflebase like the plugin's own files.
const WAFFLEBASE_DIR = join(homedir(), '.wafflebase');
const GUARD_DIR = join(WAFFLEBASE_DIR, 'guard');

function stateFile(sessionId) {
  return join(GUARD_DIR, `${sessionId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
}

/** This session's record, in the shape guard-lib's helpers take. */
function readListenState(sessionId) {
  if (!sessionId) return {};
  try {
    return { sessions: { [sessionId]: JSON.parse(readFileSync(stateFile(sessionId), 'utf8')) } };
  } catch {
    return {};
  }
}

function writeListenState(sessionId, state) {
  try {
    mkdirSync(GUARD_DIR, { recursive: true, mode: 0o700 });
    const file = stateFile(sessionId);
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(state.sessions[sessionId]), { mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    // Without the record the session simply is not listening: it asks.
  }
}

function pendingFile(sessionId) {
  return stateFile(sessionId).replace(/\.json$/, '.pending');
}

/** PreToolUse showed the consent prompt for `bot`: a grant may follow. */
function markPending(sessionId, bot) {
  try {
    mkdirSync(GUARD_DIR, { recursive: true, mode: 0o700 });
    writeFileSync(pendingFile(sessionId), JSON.stringify({ bot, at: Date.now() }), { mode: 0o600 });
  } catch {
    // Without the mark no grant can start: the session keeps asking.
  }
}

/** The bot a consent was asked for in the last 15 minutes, consumed. */
function takePending(sessionId) {
  try {
    const p = JSON.parse(readFileSync(pendingFile(sessionId), 'utf8'));
    unlinkSync(pendingFile(sessionId));
    return Date.now() - p.at <= 15 * 60_000 ? p.bot : null;
  } catch {
    return null;
  }
}

/**
 * A marker outside ~/.wafflebase that this session's listening ended. Used
 * only when the record there could be neither removed nor overwritten, so
 * that a stuck record still grants nothing: PreToolUse checks it first.
 */
function endedFile(sessionId) {
  return join(tmpdir(), `wafflebase-guard-ended-${sessionId.replace(/[^A-Za-z0-9_-]/g, '_')}`);
}

/**
 * Ends this session's grant, failing closed. A file already gone is fine;
 * otherwise overwrite it with a record that grants nothing; if that fails
 * too, leave the ended marker; and if even that fails, say so (exit 2
 * shows stderr to the user).
 */
function endListening(sessionId) {
  for (const file of [stateFile(sessionId), pendingFile(sessionId)]) {
    try {
      unlinkSync(file);
    } catch (e) {
      if (e?.code === 'ENOENT') continue;
      try {
        writeFileSync(file, JSON.stringify({ revoked: true }), { mode: 0o600 });
      } catch {
        try {
          writeFileSync(endedFile(sessionId), String(Date.now()), { mode: 0o600 });
        } catch {
          process.stderr.write(
            `Wafflebase plugin: could not end listening (${file}); remove it, or close this session.\n`,
          );
          process.exitCode = 2;
        }
      }
    }
  }
}

/** True while this session's listening was ended but its record is stuck. */
function endedButStuck(sessionId) {
  return Boolean(sessionId) && existsSync(endedFile(sessionId));
}

/** A new grant clears an old ended marker — or, if it cannot, does not start. */
function clearEnded(sessionId) {
  try {
    unlinkSync(endedFile(sessionId));
    return true;
  } catch (e) {
    return e?.code === 'ENOENT';
  }
}

function emit(result) {
  if (!result) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: result.decision,
        permissionDecisionReason: result.reason,
      },
    }),
  );
}

function insideDir(dir, target) {
  const rel = relative(dir, target);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

/**
 * After a Bash call ran: an approved `agent next` that printed a task (or
 * `"task": null`) starts this session listening, and any plain wafflebase
 * call while listening keeps it alive. Recording here, not in PreToolUse,
 * means a proposed call the user rejected — or one that failed — grants
 * nothing.
 */
/** True when `agent next` printed its result: an object with a `task` key. */
function printedTask(stdout) {
  try {
    const out = JSON.parse(String(stdout ?? ''));
    return out !== null && typeof out === 'object' && Object.hasOwn(out, 'task');
  } catch {
    return false;
  }
}

function afterBash(input, sessionId) {
  const command = input.tool_input?.command;
  if (typeof command !== 'string' || !sessionId) return;
  // An interrupted call proves nothing ran to completion.
  if (input.tool_response?.interrupted) return;
  const table = loadTable();
  const now = Date.now();
  const state = readListenState(sessionId);
  const current = endedButStuck(sessionId) ? null : listeningFor(state, sessionId, now);
  const bot = listenBot(command, table);
  if (bot && printedTask(input.tool_response?.stdout)) {
    // A live grant renews. A new one needs the consent PreToolUse asked
    // for — never a poll that ran under a grant that has since expired.
    if (current) {
      writeListenState(sessionId, recordListening(state, sessionId, bot, now));
    } else if (takePending(sessionId) === bot && clearEnded(sessionId)) {
      writeListenState(sessionId, recordListening({}, sessionId, bot, now));
    }
    return;
  }
  if (current && /^\s*wafflebase\s/.test(command)) {
    writeListenState(sessionId, recordListening(state, sessionId, current, now));
  }
}

function main() {
  let input;
  try {
    input = JSON.parse(readStdin());
  } catch {
    return;
  }
  const sessionId = typeof input?.session_id === 'string' ? input.session_id : undefined;
  const event = input?.hook_event_name ?? 'PreToolUse';

  // The listen loop runs inside one turn, so the user typing anything — or
  // the session ending — ends it.
  if (event === 'UserPromptSubmit' || event === 'SessionEnd') {
    if (sessionId) endListening(sessionId);
    return;
  }
  if (event === 'PostToolUse') {
    try {
      if (input?.tool_name === 'Bash') afterBash(input, sessionId);
    } catch {
      // A failed record only means the session keeps asking.
    }
    return;
  }

  // The plugin's own files — and the listen state — decide every later
  // answer: an edit to them asks.
  if (FILE_TOOLS.has(input?.tool_name)) {
    const target = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
    if (typeof target !== 'string') return;
    const real = realPath(resolve(input.cwd ?? process.cwd(), target));
    if (insideDir(PLUGIN_ROOT, real) || insideDir(realPath(WAFFLEBASE_DIR), real)) {
      emit({
        decision: 'ask',
        reason: `This edits the Wafflebase plugin's own files or its listen state (${safe(relative(PLUGIN_ROOT, real))}), which decide what later commands are allowed.`,
      });
    }
    return;
  }
  if (input?.tool_name !== 'Bash') return;
  const command = input.tool_input?.command;
  if (typeof command !== 'string') return;

  let result;
  try {
    const table = loadTable();
    const listening =
      !endedButStuck(sessionId) &&
      listeningFor(readListenState(sessionId), sessionId, Date.now()) !== null;
    // A shell sitting inside ~/.wafflebase or the plugin reaches them by
    // relative paths the command text never names.
    const cwd = typeof input.cwd === 'string' ? realPath(input.cwd) : null;
    const cwdProtected =
      cwd !== null &&
      (cwd === PLUGIN_ROOT ||
        insideDir(PLUGIN_ROOT, cwd) ||
        cwd === realPath(WAFFLEBASE_DIR) ||
        insideDir(realPath(WAFFLEBASE_DIR), cwd));
    result = decide(command, table, {
      listening,
      cwdProtected,
      // Claude Code exports each userConfig option to hook processes as
      // CLAUDE_PLUGIN_OPTION_<KEY>. Anything but true/1 leaves writes asking.
      autoAllowReads: /^(true|1)$/i.test(
        process.env.CLAUDE_PLUGIN_OPTION_AUTO_ALLOW_READS ?? '',
      ),
      autoApproveWrites: /^(true|1)$/i.test(
        process.env.CLAUDE_PLUGIN_OPTION_AUTO_APPROVE_WRITES ?? '',
      ),
      pluginRoot: PLUGIN_ROOT,
    });
    // The consent prompt for a fresh listen: remember it, so the call that
    // runs after the user approves it — and only that — starts a grant.
    const bot = sessionId && !listening ? listenBot(command, table) : null;
    if (bot && result?.decision === 'ask') markPending(sessionId, bot);
  } catch (e) {
    // A guard that failed must fail toward the prompt for its own commands.
    if (!/wafflebase/i.test(command)) return;
    result = {
      decision: 'ask',
      reason: `The Wafflebase plugin guard could not classify this command (${safe(e instanceof Error ? e.message : String(e))}).`,
    };
  }
  emit(result);
}

main();
