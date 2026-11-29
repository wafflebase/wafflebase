#!/usr/bin/env node
// Entry point for the PreToolUse(Bash) hook; the decision logic and its
// rationale live in guard-lib.mjs.

import {
  chmodSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decide,
  BOT_NAME,
  isListenPairing,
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

/**
 * PreToolUse showed the consent prompt for `bot`: a grant may follow.
 * `via` is how far a pairing got: 'pair' — its prompt showed, the bot is
 * not known yet; 'paired' — that approved pairing ran and named `bot`, so
 * the first `agent next` for it needs no second prompt.
 */
function markPending(sessionId, bot, via) {
  try {
    mkdirSync(GUARD_DIR, { recursive: true, mode: 0o700 });
    writeFileSync(pendingFile(sessionId), JSON.stringify({ bot, via, at: Date.now() }), {
      mode: 0o600,
    });
  } catch {
    // Without the mark no grant can start: the session keeps asking.
  }
}

/** The consent asked for in the last 15 minutes, or null; `take` consumes it. */
function readPending(sessionId, take) {
  try {
    const p = JSON.parse(readFileSync(pendingFile(sessionId), 'utf8'));
    if (take) unlinkSync(pendingFile(sessionId));
    if (typeof p?.at !== 'number' || Date.now() - p.at > 15 * 60_000) return null;
    return { bot: typeof p.bot === 'string' ? p.bot : null, via: p.via ?? null };
  } catch {
    return null;
  }
}

/** The bot an `agent pair` printed it paired, or null. */
function pairedBot(stdout) {
  try {
    const out = JSON.parse(String(stdout ?? ''));
    return typeof out?.botName === 'string' && BOT_NAME.test(out.botName) ? out.botName : null;
  } catch {
    return null;
  }
}

/**
 * Ends this session's grant. A file already gone is fine; otherwise it is
 * overwritten with a record that grants nothing. If neither works the file
 * cannot be written — and a grant is honoured only while its record can be
 * written (`liveGrant`), so it is closed anyway; stderr says to remove it.
 */
const REVOKED = JSON.stringify({ revoked: true });

/**
 * Ends this session's grant so that it stays ended. A file already gone is
 * fine; otherwise it is overwritten with a record that grants nothing — and
 * if the file is read-only, its owner (this user) can still make it
 * writable first, even inside a read-only directory, so the revocation is
 * written into the record itself and survives write access coming back.
 */
function endListening(sessionId) {
  for (const file of [stateFile(sessionId), pendingFile(sessionId)]) {
    try {
      unlinkSync(file);
      continue;
    } catch (e) {
      if (e?.code === 'ENOENT') continue;
    }
    try {
      writeFileSync(file, REVOKED, { mode: 0o600 });
      continue;
    } catch {
      // Read-only: make it writable, then write the revocation.
    }
    try {
      chmodSync(file, 0o600);
      writeFileSync(file, REVOKED, { mode: 0o600 });
    } catch {
      // Not even the owner can change it: it cannot be written, so
      // `liveGrant` refuses it; still tell the user.
      process.stderr.write(
        `Wafflebase plugin: could not revoke ${file}; listening is closed while it cannot be written, but remove it by hand.\n`,
      );
    }
  }
}

/**
 * This session's live grant, or null. It is honoured only if its record can
 * be opened for writing right now — a record that could not even be
 * revoked fails this — without truncating it, so a concurrent reader never
 * sees an empty record.
 */
function liveGrant(sessionId, now) {
  const state = readListenState(sessionId);
  if (listeningFor(state, sessionId, now) === null) return null;
  try {
    closeSync(openSync(stateFile(sessionId), 'r+'));
  } catch {
    return null;
  }
  return state;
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
  const current = liveGrant(sessionId, now) ? listeningFor(state, sessionId, now) : null;
  // An approved pairing that ran: its consent now names the bot, for the
  // first `agent next` to start listening without asking again.
  if (!current && isListenPairing(command, table)) {
    const paired = pairedBot(input.tool_response?.stdout);
    if (paired && readPending(sessionId, true)?.via === 'pair') {
      markPending(sessionId, paired, 'paired');
    }
    return;
  }
  const bot = listenBot(command, table);
  if (bot && printedTask(input.tool_response?.stdout)) {
    // A live grant renews. A new one needs the consent PreToolUse asked
    // for — never a poll that ran under a grant that has since expired.
    if (current) {
      writeListenState(sessionId, recordListening(state, sessionId, bot, now));
    } else if (readPending(sessionId, true)?.bot === bot) {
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
    // A file edit could change what `wafflebase` resolves to: a pairing's
    // consent does not survive one (see the Bash path below).
    if (sessionId && readPending(sessionId, false)?.via === 'paired') readPending(sessionId, true);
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
    const listening = liveGrant(sessionId, Date.now()) !== null;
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
    const pending = sessionId && !listening ? readPending(sessionId, false) : null;
    // A pairing's consent carries only to the very next command, and only
    // when that is `agent next` for the bot it paired: nothing may run in
    // between (a PATH change, an alias, an env export) to redirect what the
    // unprompted call runs or where it connects.
    if (pending?.via === 'paired' && pending.bot !== bot) readPending(sessionId, true);
    if (bot && result?.decision === 'ask' && pending?.via === 'paired' && pending.bot === bot) {
      // The user approved exactly this at pairing; the pending mark stays
      // for PostToolUse to turn into the grant.
      result = {
        decision: 'allow',
        reason: `Start listening as ${bot}: approved when this session paired it.`,
      };
    } else if (bot && result?.decision === 'ask') {
      markPending(sessionId, bot);
    } else if (sessionId && !listening && result?.decision === 'ask' && isListenPairing(command, table)) {
      markPending(sessionId, null, 'pair');
    }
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
