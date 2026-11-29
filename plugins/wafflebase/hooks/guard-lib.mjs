// PreToolUse(Bash) guard for the Wafflebase plugin.
//
// Classifies `wafflebase …` commands with the table generated from the CLI
// (`command-safety.json`, see packages/cli/src/plugin/safety-table.ts) and
// answers:
//   - read-only, one plain invocation → no decision (the user's own rules),
//     or allow when the user opted into auto-allowed reads
//   - write → ask (allow when the user opted into auto-approved writes)
//   - destructive, or anything the table cannot classify → ask, always
//   - not a wafflebase command → no output, the user's own rules apply
//
// Dependency-free on purpose: it runs from the plugin cache, which has no
// node_modules.

const RANK = { 'read-only': 0, write: 1, destructive: 2 };
// `--frontend` (slides render) belongs here too: it names the origin the
// session token is installed on as a browser cookie, so it routes the
// credential exactly as `--server` does.
const CONNECTION_OPTIONS = ['--server', '--api-key', '--profile', '--frontend'];
/** Shells that run their `-c` string, and `eval`, which runs its words. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);

/**
 * Characters that mean exactly themselves outside quotes. Anything else
 * unquoted — `#` (comment), `{ } * ? [ ] ~` (expansion), `\`, `!`, `$`,
 * operators, non-ASCII — is something the shell may rewrite before the CLI
 * sees it. The guard never auto-allows a command containing one: an
 * allow-list is the only shape of this check that a shell feature nobody
 * thought of cannot get past.
 */
const LITERAL = /^[A-Za-z0-9_\-.,:/=@+%]$/;
/** Unquoted characters after which the word the shell passes is unknown. */
const EXPANDS = new Set(['{', '}', '*', '?', '[', ']', '~', '$', '`']);

/**
 * @typedef {{ text: string, exact: boolean }} Word
 *   `exact` is false when the shell may expand the word into something
 *   other than `text` (brace, glob, tilde, parameter or command expansion).
 */

/**
 * Split a Bash command into top-level segments of words, the way the shell
 * would before running each one.
 *
 * @returns {{ segments: Word[][], complex: boolean }}
 *   `complex` is true unless the command is a single invocation made only
 *   of literal characters and quoted strings: more than one segment, a
 *   pipe, a redirect, a comment, any expansion, an escape or an
 *   unterminated quote all set it.
 */
export function splitCommand(command) {
  const segments = [];
  let words = [];
  let word = null;
  let complex = false;
  let quote = null;

  const append = (text, exact = true) => {
    word ??= { text: '', exact: true };
    word.text += text;
    if (!exact) word.exact = false;
  };
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endSegment = () => {
    endWord();
    if (words.length > 0) segments.push(words);
    words = [];
  };

  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else append(c);
      continue;
    }
    if (quote === '"') {
      if (c === '"') {
        quote = null;
      } else if (c === '\\') {
        // Inside double quotes a backslash escapes only these; before
        // anything else it is a literal backslash, exactly as bash/zsh.
        complex = true;
        const next = command[i + 1];
        if (next !== undefined && '$`"\\\n'.includes(next)) {
          i++;
          if (next !== '\n') append(next);
        } else {
          append(c);
        }
      } else if (c === '$' || c === '`') {
        complex = true;
        append(c, false);
      } else {
        append(c);
      }
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      append('');
      continue;
    }
    if (c === ' ' || c === '\t') {
      endWord();
      continue;
    }
    if (c === ';' || c === '&' || c === '|' || c === '\n') {
      complex = true;
      endSegment();
      continue;
    }
    if (c === '<' || c === '>') {
      // A redirect ends the word before it (`wafflebase>/dev/null`) and is
      // never an argument: it becomes its own word, marked as a redirect.
      complex = true;
      // `2>file`: the digits name a descriptor, not an argument.
      if (word !== null && word.exact && /^\d+$/.test(word.text)) word = null;
      endWord();
      let op = c;
      while (command[i + 1] === '>' || command[i + 1] === '<') op += command[++i];
      // `2>&1`, `>&-`: duplicating a descriptor names no file.
      if (command[i + 1] === '&' && /[0-9-]/.test(command[i + 2] ?? '')) {
        i += 2;
        words.push({ text: `${op}&${command[i]}`, exact: true, redirect: true, dup: true });
        continue;
      }
      words.push({ text: op, exact: true, redirect: true });
      continue;
    }
    if (c === '#' && word === null) {
      // A comment runs to the end of the line; the shell never passes it.
      complex = true;
      while (i + 1 < command.length && command[i + 1] !== '\n') i++;
      continue;
    }
    if (c === '\\') {
      complex = true;
      const next = command[++i];
      if (next !== undefined && next !== '\n') append(next);
      continue;
    }
    if (!LITERAL.test(c)) complex = true;
    append(c, !EXPANDS.has(c));
  }
  endSegment();
  // An unterminated quote is a parse we cannot trust.
  if (quote !== null) complex = true;
  if (segments.length !== 1) complex = true;
  return { segments, complex };
}

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;

/**
 * Commands that run the next word as a program. A wrapped `wafflebase` is
 * still classified — so a delete behind `time` or `xargs` still asks — but
 * never auto-allowed.
 */
const WRAPPERS = new Set([
  'time', 'command', 'builtin', 'exec', 'nice', 'nohup', 'sudo', 'doas',
  'env', 'xargs', 'timeout', 'npx', 'bunx', 'pnpx',
  // Shell keywords that start a command position: `if true; then wafflebase …`.
  'if', 'then', 'else', 'elif', 'do', 'while', 'until', '!',
]);
/** Two-word launchers: `pnpm exec wafflebase`, `npm exec …`, `pnpm dlx …`. */
const LAUNCHERS = new Set(['pnpm exec', 'pnpm dlx', 'npm exec', 'yarn dlx', 'yarn exec']);

/**
 * Index of the first word past `VAR=value` prefixes, wrappers (with their
 * options and option values) and two-word launchers. A non-option word is
 * consumed only right after an option (its value) or when it is a number
 * (`timeout 30`), so `xargs grep wafflebase f` stops at `grep` rather than
 * mistaking the data for the program.
 *
 * @param {string[]} texts
 */
function skipPrefix(texts) {
  let i = 0;
  while (i < texts.length) {
    const w = texts[i];
    // `/usr/bin/env`, `/usr/bin/time`: a wrapper named by path.
    const base = w.split('/').pop();
    if (ENV_ASSIGNMENT.test(w)) {
      i++;
    } else if (WRAPPERS.has(base)) {
      i++;
      while (i < texts.length) {
        const t = texts[i];
        const afterOption = texts[i - 1].startsWith('-');
        if (
          t.startsWith('-') ||
          /^\d+[a-z]?$/.test(t) ||
          (afterOption && !isWafflebase(t) && !ENV_ASSIGNMENT.test(t) &&
            !WRAPPERS.has(t) && !SHELLS.has(t))
        ) {
          i++;
        } else {
          break;
        }
      }
    } else if (i + 1 < texts.length && LAUNCHERS.has(`${w} ${texts[i + 1]}`)) {
      i += 2;
    } else {
      break;
    }
  }
  return i;
}

/** True when `word` names the wafflebase binary (bare, by path, or its npm package). */
function isWafflebase(word) {
  return (
    word === 'wafflebase' ||
    word.endsWith('/wafflebase') ||
    /^@wafflebase\/cli(@[^/\s]*)?$/.test(word)
  );
}

/**
 * Find the wafflebase invocation in one segment's words, past any
 * `VAR=value` prefix and wrapper commands.
 *
 * @param {Word[]} words
 * @returns {{ args: Word[], plain: boolean } | null}
 *   `plain` is true only for a bare `wafflebase` with no prefix or
 *   wrapper: a path, `PATH=…` or a launcher could run some other program.
 */
export function wafflebaseArgs(words) {
  const texts = words.map((w) => w.text);
  const i = skipPrefix(texts);
  if (i >= words.length || !isWafflebase(texts[i])) return null;
  // Every `VAR=` before the call. Any of them can change what runs or
  // where it connects (`PATH=`, `NODE_OPTIONS=`, `LD_PRELOAD=`,
  // `WAFFLEBASE_SERVER=`), so each one makes the call ask.
  const env = texts
    .slice(0, i)
    .filter((t) => ENV_ASSIGNMENT.test(t))
    .map((t) => t.slice(0, t.indexOf('=')));
  return {
    args: words.slice(i + 1),
    plain: i === 0 && texts[i] === 'wafflebase' && words[i].exact,
    env,
  };
}

function findChild(node, name) {
  if (!node.children) return null;
  if (Object.hasOwn(node.children, name)) return node.children[name];
  for (const child of Object.values(node.children)) {
    if (child.aliases?.includes(name)) return child;
  }
  return null;
}

/**
 * Root options that choose the server or credential, wherever they appear
 * (commander accepts global options after the subcommand too). Scanned on
 * their own so that every outcome — help, usage, unknown — carries them.
 */
function connectionOptions(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const t = words[i].text;
    const eq = t.indexOf('=');
    const name = eq >= 0 ? t.slice(0, eq) : t;
    if (!CONNECTION_OPTIONS.includes(name)) continue;
    const value = eq >= 0 ? t.slice(eq + 1) : words[i + 1]?.text;
    // Name the server, never echo a key or profile into the transcript.
    if ((name === '--server' || name === '--frontend') && value) {
      // Name the host the credential goes to in full: `safe()` truncates at 80
      // characters, and a long URL could push the real host past the cut
      // (`https://trusted.example.<padding>.attacker.test`).
      out.push(`${name} ${value}`, ...hostOf(name, value));
    } else {
      out.push(name);
    }
  }
  return out;
}

/** `["host: <full hostname>"]` for a URL value, `[]` when it does not parse. */
function hostOf(name, value) {
  try {
    const host = new URL(value).host;
    return host ? [`${name} host ${host}`] : [];
  } catch {
    return [];
  }
}

/**
 * Classify the arguments that follow `wafflebase`.
 *
 * @param {Word[]} words
 */
export function classify(allWords, table) {
  // Redirects are the shell's, not the CLI's: take them and their targets
  // out of the arguments, and remember what they read and write locally —
  // on every outcome, help and usage included.
  const redirectWrites = [];
  const redirectReads = [];
  const words = [];
  for (let i = 0; i < allWords.length; i++) {
    const w = allWords[i];
    if (!w.redirect) {
      words.push(w);
      continue;
    }
    if (w.dup) continue;
    const target = allWords[i + 1];
    if (target && !target.redirect) i++;
    const where = target && !target.redirect ? target.text : 'a file';
    if (/^\/dev\/(null|stdout|stderr)$/.test(where)) continue;
    if (w.text.includes('<')) redirectReads.push(where);
    else redirectWrites.push(where);
  }
  const result = classifyPath(words, table);
  result.connection = connectionOptions(words);
  result.localWrites = [...redirectWrites, ...(result.localWrites ?? [])];
  result.localReads = [...redirectReads, ...(result.localReads ?? [])];
  return result;
}

/**
 * The command-path walk behind `classify`.
 *
 * There is deliberately no shortcut for `--help` / `--version`: a help flag
 * the guard sees may be one the shell never passes (`delete x # --help`),
 * so a command is judged by its path, never by a flag claiming it is
 * harmless. `wafflebase docs delete --help` asks; that is the price.
 *
 * @param {Word[]} words
 * @returns {{
 *   known: boolean, path: string, why?: string, level?: string,
 *   description?: string, notes: string[], localWrites?: string[]
 * }}
 */
function classifyPath(words, table) {
  const inexact = words.find((w) => !w.exact);
  if (inexact) {
    // The path only: an argument list may carry `--api-key <secret>`.
    return {
      known: false,
      path: '…',
      why: 'the shell expands part of it before the CLI sees it',
      notes: [],
    };
  }
  const args = words.map((w) => w.text);
  let node = table.root;
  const path = [];
  const valueOptions = new Set(node.valueOptions ?? []);
  const optionalValueOptions = new Set(node.optionalValueOptions ?? []);
  const flags = new Map();
  const positionals = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      // Commander still dispatches a subcommand named after `--`
      // (`wafflebase -- docs delete x` runs the delete), so at a node that
      // has subcommands the rest cannot be read as plain positionals.
      if (node.children && positionals.length === 0) {
        return {
          known: false,
          path: [...path, '--', '…'].join(' '),
          why: 'commander still dispatches a subcommand named after `--`',
          notes: [],
        };
      }
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      const eq = arg.indexOf('=');
      const name = eq >= 0 ? arg.slice(0, eq) : arg;
      let value = eq >= 0 ? arg.slice(eq + 1) : true;
      if (eq < 0 && valueOptions.has(name)) {
        value = args[++i];
      } else if (
        eq < 0 &&
        optionalValueOptions.has(name) &&
        i + 1 < args.length &&
        !args[i + 1].startsWith('-')
      ) {
        value = args[++i];
      }
      flags.set(name, value);
      continue;
    }
    // A word while the node still has subcommands names the next one.
    if (node.children && positionals.length === 0) {
      const child = findChild(node, arg);
      if (child) {
        node = child;
        path.push(arg);
        for (const o of node.valueOptions ?? []) valueOptions.add(o);
        for (const o of node.optionalValueOptions ?? []) {
          optionalValueOptions.add(o);
        }
        continue;
      }
      // Commander's implicit `help` subcommand prints and exits.
      if (arg === 'help') {
        return {
          known: true,
          path: [...path, 'help'].join(' '),
          level: 'read-only',
          description: 'prints help',
          notes: [],
        };
      }
      if (!node.safety) {
        return { known: false, path: [...path, arg].join(' '), notes: [] };
      }
    }
    positionals.push(arg);
  }

  // `wafflebase` or `wafflebase docs` alone prints usage.
  if (!node.safety) {
    if (node.children) {
      return {
        known: true,
        path: path.join(' '),
        level: 'read-only',
        description: 'prints usage',
        notes: [],
      };
    }
    return { known: false, path: path.join(' '), notes: [] };
  }

  let level = node.safety;
  const notes = [];
  for (const [flag, safety] of Object.entries(node.flagSafety ?? {})) {
    if (flags.has(flag) && RANK[safety] > RANK[level]) {
      level = safety;
      notes.push(`${flag} makes it ${safety}`);
    }
  }
  // Decided by the payload. An inline `--data` the guard can parse is
  // checked; a payload from stdin is not on the command line, so the
  // variant is assumed to apply.
  for (const c of node.conditional ?? []) {
    if (RANK[c.safety] <= RANK[level]) continue;
    if (!payloadRuledOut(c.when, flags.get('--data'))) {
      level = c.safety;
      notes.push(`${c.safety} when ${c.when}`);
    }
  }
  // A write that reads a local file sends it to the server.
  const localReads = [];
  if (node.localInputArg !== undefined) {
    const v = positionals[node.localInputArg];
    if (typeof v === 'string' && v !== '-') localReads.push(v);
  }
  for (const o of node.localInputOptions ?? []) {
    const v = flags.get(o);
    if (typeof v === 'string' && v !== '-') localReads.push(v);
  }

  // A read on the server can still write this machine's disk.
  const localWrites = [];
  if (level === 'read-only') {
    const outputs = [];
    if (node.localOutputArg !== undefined) {
      outputs.push(positionals[node.localOutputArg]);
    }
    for (const o of node.localOutputOptions ?? []) {
      if (flags.has(o)) outputs.push(flags.get(o));
    }
    for (const v of outputs) {
      if (v === '-') continue;
      // A missing optional output path means "the default filename".
      localWrites.push(typeof v === 'string' ? v : 'a default filename');
    }
  }
  return {
    known: true,
    path: path.join(' '),
    level,
    description: node.description,
    notes,
    localWrites,
    localReads,
    neverAutoApprove: Boolean(node.neverAutoApprove),
  };
}

/**
 * The name anywhere it could be a program word, quoted or not, bare or by
 * path (`/usr/local/bin/wafflebase`) — but not a directory inside a path
 * (`…/wafflebase/waffledocs`).
 */
const MENTION = /(?:^|[^\w.-])wafflebase(?![\w/-])|@wafflebase\/cli/i;

/**
 * A call the walk cannot attribute — behind a wrapper (`chronic`,
 * `/usr/bin/env`), a leading redirect, `$(…)`, backticks or a subshell —
 * still shows as a word that is the CLI (`wafflebase`, a path to it, or
 * `@wafflebase/cli`) followed by one of its subcommands or an option. Text
 * that only names it — a commit message (one quoted word), a path, an
 * argument to grep — does not, and the user's own rules decide it:
 * developing this repository names it constantly.
 */
/** Programs that run their trailing word as a command. */
const RUNNERS = new Set([
  'xargs', 'nohup', 'nice', 'timeout', 'env', 'sudo', 'doas', 'chronic',
  'time', 'watch', 'parallel', 'stdbuf', 'exec', 'command', 'builtin', 'ionice',
]);

function hasHiddenCall(segments, table, depth = 0) {
  const subcommands = new Set();
  for (const [name, node] of Object.entries(table.root?.children ?? {})) {
    subcommands.add(name);
    for (const alias of node.aliases ?? []) subcommands.add(alias);
  }
  // `"$(wafflebase …)"` is one quoted word to the splitter, but the shell
  // still runs the substitution: split each body and look again.
  if (depth < 3) {
    for (const words of segments) {
      for (const w of words) {
        for (const m of w.text.matchAll(/\$\(([^)]*)\)|`([^`]*)`/g)) {
          const body = m[1] ?? m[2] ?? '';
          if (hasHiddenCall(splitCommand(body).segments, table, depth + 1)) return true;
        }
      }
    }
  }
  const bare = (t) => t.replace(/^(?:\$\(|[`({])+/, '').replace(/[`)}]+$/, '');
  for (const words of segments) {
    for (let i = 0; i < words.length; i++) {
      const text = bare(words[i].text);
      const name = text.split('/').pop()?.toLowerCase();
      const cli = name === 'wafflebase' || text.toLowerCase() === '@wafflebase/cli';
      if (!cli) continue;
      if (i === words.length - 1) {
        // `… | xargs wafflebase`: a wrapper runs it with arguments from
        // elsewhere. Anything else ending in the name — a grep pattern
        // (`… | grep wafflebase`), a directory — is data.
        const program = words[0].text.split('/').pop();
        if (i > 0 && !text.includes('/') && RUNNERS.has(program)) return true;
        continue;
      }
      const next = words[i + 1].text;
      // An expanded subcommand (`wafflebase $sub`) is a call too.
      if (next.startsWith('-') || /[$`]/.test(next) || subcommands.has(bare(next))) return true;
    }
  }
  return false;
}

/**
 * Programs that only read. A command made of nothing else — no write
 * redirect, no inner shell — cannot change the plugin's files, so naming
 * them does not ask. Everything else does: an allow-list, because the
 * programs that can write a file (interpreters, archivers, `git`, editors,
 * `find -delete`) are too many to enumerate.
 */
const READ_PROGRAMS = new Set([
  'cat', 'less', 'more', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'ag',
  'ls', 'cd', 'pwd', 'wc', 'file', 'stat', 'diff', 'cmp', 'du', 'tree',
  'realpath', 'readlink', 'basename', 'dirname', 'echo', 'printf', 'test',
  'sha256sum', 'shasum', 'md5', 'md5sum', 'jq', 'bat', 'true', 'false',
]);
const READ_GIT = new Set(['log', 'show', 'diff', 'status', 'blame', 'grep', 'ls-files', 'rev-parse']);
const FIND_WRITES = new Set(['-delete', '-exec', '-execdir', '-ok', '-okdir', '-fprint', '-fprintf', '-fls']);

function onlyReads(segments) {
  for (const words of segments) {
    if (words.some((w) => w.redirect && w.text.includes('>'))) return false;
    // `echo "$(cp …)"`: a reader still runs any substitution in its words.
    if (words.some((w) => /\$\(|`/.test(w.text))) return false;
    const texts = words.filter((w) => !w.redirect).map((w) => w.text);
    if (texts.length === 0) continue;
    // A wafflebase call is judged on its own, local files included.
    if (wafflebaseArgs(words)) continue;
    const program = texts[0].split('/').pop();
    if (program === 'find') {
      if (texts.some((t) => FIND_WRITES.has(t))) return false;
      continue;
    }
    if (program === 'git') {
      if (!READ_GIT.has(texts.find((t, i) => i > 0 && !t.startsWith('-')) ?? '')) return false;
      // `--output=<file>` writes; `grep -O` runs a pager program.
      if (texts.some((t) => /^--output(?:=|$)/.test(t) || /^(?:-O|--open-files-in-pager)/.test(t))) {
        return false;
      }
      continue;
    }
    if (!READ_PROGRAMS.has(program)) return false;
  }
  return true;
}

/**
 * Variables whose value, once in the persistent shell, changes what a later
 * bare `wafflebase` runs or where it connects: the lookup path, Node's
 * preload hooks, the dynamic loader, the CLI's own server / key / config,
 * and the home and config directories it reads.
 */
const SENSITIVE_VAR =
  /^(PATH|NODE_[A-Z_]*|LD_[A-Z_]*|DYLD_[A-Z_]*|WAFFLEBASE_[A-Z_]*|HOME|XDG_CONFIG_HOME|BASH_ENV|ENV)$/;
/** Builtins that change name resolution or run a file in this shell. */
const STATE_BUILTINS = new Set(['alias', 'unalias', 'hash', 'enable', 'source', '.', 'trap']);
/** Builtins that export or declare variables. */
const EXPORTERS = new Set(['export', 'declare', 'typeset', 'readonly', 'local']);

/**
 * True when one of the command's segments changes Claude Code's persistent
 * shell in a way that decides what a later bare `wafflebase` runs. The
 * guard sees one command at a time and allows an exact read later, so
 * these must ask now. Judged on command words only — `find . -name x` is
 * not `.`, and `echo alias` is not `alias`.
 */
function changesShellState(command, segments, depth = 0) {
  // `wafflebase() { … }` / `function wafflebase { … }` define the name.
  if (/(?:^|[\s;&|(])(?:function\s+)?wafflebase\s*(?:\(\s*\)|\{)/i.test(command)) {
    return true;
  }
  for (const words of segments) {
    // Redirects ride along without changing what the segment is:
    // `PATH=/tmp 2>/dev/null` is still an assignment-only command.
    const texts = [];
    for (let i = 0; i < words.length; i++) {
      if (words[i].redirect) {
        if (!words[i].dup && words[i + 1] && !words[i + 1].redirect) i++;
        continue;
      }
      texts.push(words[i].text);
    }
    const varName = (t) => t.slice(0, t.indexOf('=')).replace(/\+$/, '');
    // A segment of only assignments sets shell variables that persist
    // (`PATH=/tmp`); assignments before a command are that command's
    // environment only, which the prefix rule already asks on.
    if (texts.every((t) => ENV_ASSIGNMENT.test(t))) {
      if (texts.some((t) => SENSITIVE_VAR.test(varName(t)))) return true;
      continue;
    }
    // Past assignments and `builtin` / `command` (which run the builtin
    // that follows in this same shell); `eval` and `sh -c` strings are
    // split and judged too.
    let k = 0;
    while (ENV_ASSIGNMENT.test(texts[k]) || texts[k] === 'builtin' || texts[k] === 'command') {
      k++;
    }
    const inner = innerCommand(words);
    if (inner !== null && depth < 3) {
      if (changesShellState(inner, splitCommand(inner).segments, depth + 1)) return true;
      continue;
    }
    const head = texts[k];
    if (head === undefined) continue;
    if (STATE_BUILTINS.has(head)) return true;
    if (
      head === 'set' &&
      (texts.slice(k + 1).some((t) => /^-[a-z]*a/.test(t)) || texts.includes('allexport'))
    ) {
      return true;
    }
    if (EXPORTERS.has(head)) {
      for (const t of texts.slice(k + 1)) {
        if (t.startsWith('-')) continue;
        if (SENSITIVE_VAR.test(t.includes('=') ? varName(t) : t)) return true;
      }
    }
  }
  return false;
}


/** True when an inline JSON payload proves a null-condition false. */
function payloadRuledOut(when, data) {
  if (typeof data !== 'string') return false;
  if (when !== 'a value is null' && when !== 'payload is null') return false;
  let value;
  try {
    value = JSON.parse(data);
  } catch {
    return false;
  }
  // "payload is null" means the whole payload; "a value is null" means
  // any entry, at any depth.
  if (when === 'payload is null') return value !== null;
  const hasNull = (v) =>
    v === null ||
    (typeof v === 'object' && Object.values(v).some((x) => hasNull(x)));
  return !hasNull(value);
}

/**
 * Text that came from the command line, made fit for the prompt the user
 * reads to approve it: no control or bidi characters (no forged new lines
 * or reordered text), and short.
 */
/**
 * `safe()` without the length cap, for a value whose tail is what matters —
 * the host a credential is sent to. Still strips control and bidi characters.
 */
function safeFull(text) {
  // eslint-disable-next-line no-control-regex
  return String(text).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '?');
}

export function safe(text) {
  const clean = String(text)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '?');
  return clean.length > 80 ? `${clean.slice(0, 77)}…` : clean;
}

function commandName(c) {
  return safe(['wafflebase', c.path].filter(Boolean).join(' '));
}

function describe(c) {
  const what = c.description ? ` — ${c.description}` : '';
  const notes = c.notes.length > 0 ? ` (${c.notes.join('; ')})` : '';
  return `\`${commandName(c)}\` is ${c.level}${what}${notes}`;
}

/** The plugin files whose contents decide later answers. */
const PLUGIN_FILES = [
  'guard-lib.mjs', 'guard.mjs', 'command-safety.json', 'session-lib.mjs',
  'session-start.mjs', 'hooks.json', 'plugin.json',
];

/**
 * True when a word the shell will glob (`comman*fety.json`) could name one
 * of the plugin's files — the glob is evaluated against each file name.
 */
function globHitsPluginFile(word) {
  // Any segment of the word: `~/.waff*/guard/*` names the state directory.
  return word.split('/').some((part) => {
    if (!/[*?[]/.test(part)) return false;
    const re = new RegExp(
      `^${part
        .replace(/[.+^${}()|\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.')}$`,
    );
    return [...PLUGIN_FILES, '.wafflebase', '.claude'].some((f) => re.test(f));
  });
}

/** True when a command refers to the plugin's installed files or its state. */
export function touchesPlugin(command, pluginRoot) {
  if (pluginRoot && command.includes(pluginRoot)) return true;
  // ~/.wafflebase holds the listen state (what runs without asking) and the
  // bots' keys: any path through it counts, `..` and ancestors included.
  if (/\.wafflebase(?:[/\s'"]|$)/.test(command)) return true;
  // Relative or cache paths: the plugin's hook files by name, or its tree.
  return /(?:^|[/\s'"])(?:guard-lib\.mjs|guard\.mjs|command-safety\.json|session-lib\.mjs|session-start\.mjs|hooks\.json)(?:[\s'"]|$)|plugins\/wafflebase(?:\/(?:hooks|\.claude-plugin))?(?:[/\s'"]|$)|\.claude\/plugins(?:[/\s'"]|$)/.test(
    command,
  );
}

/**
 * The command string a segment hands to another shell, or null.
 *
 * @param {Word[]} words
 * @returns {string | null}
 */
function innerCommand(words) {
  let texts = words.map((w) => w.text);
  // `env -S '…'` / `env --split-string …` hands its own string to a shell.
  const split = texts.findIndex((t) => t === '-S' || t === '--split-string');
  if (texts.some((t) => t === 'env') && split >= 0 && split + 1 < texts.length) {
    return texts.slice(split + 1).join(' ');
  }
  // Past `VAR=value` prefixes and wrappers with their options and values
  // (`FOO=1 sh -c …`, `env -u X sh -c …`, `nice -n 5 bash -c …`).
  texts = texts.slice(skipPrefix(texts));
  const head = texts[0]?.split('/').pop();
  if (head === 'eval') return texts.slice(1).join(' ');
  if (SHELLS.has(head)) {
    // `-c` alone or inside a cluster (`-lc`, `-ec`, `-xc`); the string is
    // the first operand after the options.
    const c = texts.findIndex((t, j) => j > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(t));
    if (c < 0) return null;
    const rest = texts.slice(c + 1).filter((t) => !t.startsWith('-'));
    return rest.length > 0 ? rest[0] : null;
  }
  return null;
}

/**
 * Decide on one Bash command.
 *
 * @param {string} command
 * @param {object} table   parsed command-safety.json
 * @param {{ autoAllowReads?: boolean, autoApproveWrites?: boolean, pluginRoot?: string }} [options]
 *   Both default off. An `allow` trusts that a bare `wafflebase` in Claude
 *   Code's persistent shell is the real CLI — something earlier commands
 *   can change and the guard cannot see — so it is the user's to opt into.
 * @returns {{ decision: 'allow' | 'ask' | 'deny', reason: string } | null}
 *   null means "not ours": print nothing and let the user's rules decide.
 *   'deny' only ever comes back with `options.listening`.
 */
export function decide(fullCommand, table, options = {}) {
  // A trailing quoted heredoc feeding a single plain wafflebase call is
  // literal stdin: judge the call on its own (see `literalHeredoc`).
  const head = literalHeredoc(fullCommand);
  const command = head !== null && isPlainCall(head) ? head : fullCommand;
  const { segments, complex: topComplex } = splitCommand(command);
  let complex = topComplex;
  const found = [];
  let plain = true;
  let cappedMention = false;
  const visit = (segs, depth) => {
    for (const words of segs) {
      const inner = innerCommand(words);
      if (inner !== null) {
        // `sh -c '…'`, `env -S '…'`, `eval …` run a string the shell has
        // not split yet. Splitting it only sharpens the prompt's reason;
        // the command is not exact either way, so it asks regardless.
        complex = true;
        if (depth < 3) visit(splitCommand(inner).segments, depth + 1);
        // Past the cap the string is not read; naming the CLI there asks.
        else if (MENTION.test(inner)) cappedMention = true;
        continue;
      }
      const hit = wafflebaseArgs(words);
      if (hit) {
        const c = classify(hit.args, table);
        c.env = hit.env;
        found.push(c);
        plain &&= hit.plain;
      }
    }
  };
  visit(segments, 0);

  // The two promises (docs/design/claude-plugin.md § Permission guard):
  //  - Exact: one bare, plain invocation the guard reads completely. Only
  //    here is anything allowed, and only here does the per-command
  //    judgement decide.
  //  - Everything else that names wafflebase asks. No enumeration of
  //    shell spellings, no counting: a composition, a wrapper, a prefix,
  //    a substitution or an inner shell all land here alike.
  // Shell state that a later exact call would inherit.
  // Only an allow can be subverted by earlier shell state; with both
  // opt-ins off the guard grants nothing, so this would only cost prompts.
  // Bot task commands and a listening session are granted without either
  // opt-in, so they guard the shell the same way.
  const grants = options.autoAllowReads || options.autoApproveWrites || options.listening;
  if (grants && changesShellState(command, segments)) {
    return refuse(
      options,
      'This command changes the persistent shell (PATH, NODE_* / LD_* / WAFFLEBASE_* variables, an alias, a function, the command hash, or a sourced file) — which decides what a later `wafflebase` runs, and a later call the Wafflebase plugin or your own rules allow would run whatever it now points at.',
    );
  }
  // The plugin's own files decide every later answer; changing them through
  // Bash asks, whatever the command.
  const lexedText = segments.map((ws) => ws.map((w) => w.text).join(' ')).join(' ; ');
  if (
    !onlyReads(segments) &&
    (options.cwdProtected ||
      touchesPlugin(command, options.pluginRoot) ||
      touchesPlugin(lexedText, options.pluginRoot) ||
      segments.some((ws) => ws.some((w) => !w.exact && globHitsPluginFile(w.text))))
  ) {
    return refuse(
      options,
      "This command changes the Wafflebase plugin's own files (its guard, command table or listen state), which decide what later commands are allowed.",
    );
  }
  // A call the walk above cannot see — inside `$(…)`, backticks, a subshell
  // or a group — still sits in a command position. A mere mention (a commit
  // message, a path, an argument) does not, and is not judged.
  const hidden = cappedMention || hasHiddenCall(segments, table);

  const exact = !complex && plain && found.length === 1;
  const judged = judge(found, table, { ...options, listenBot: listenBot(command, table) }, exact);
  if (exact) return judged;
  if (judged) return judged;
  if (found.length > 0 || hidden) {
    const why =
      'is not a single plain wafflebase invocation the Wafflebase plugin can read exactly (a composition, wrapper, prefix, substitution or inner shell), so it asks even for reads';
    return refuse(
      options,
      found.length > 0 ? `${describe(found[0])}; the whole command ${why}.` : `This command ${why}.`,
    );
  }
  return null;
}

/** A single plain `wafflebase …` call with nothing around it. */
function isPlainCall(command) {
  const { segments, complex } = splitCommand(command);
  if (complex || segments.length !== 1) return false;
  const hit = wafflebaseArgs(segments[0]);
  return Boolean(hit && hit.plain && hit.env.length === 0);
}

/**
 * `ask`, or — while the session listens as a bot — `deny`: nobody is at
 * the prompt to answer it, so the bot is told why and says so in the
 * thread instead.
 */
function refuse(options, reason) {
  if (!options.listening) return { decision: 'ask', reason };
  return {
    decision: 'deny',
    reason: `Listening as a bot: ${reason} It is not run from chat — reply in the thread that the owner should do this themselves.`,
  };
}

/**
 * The command in front of a single trailing heredoc whose delimiter is
 * quoted, or null. A quoted delimiter turns off every expansion in the
 * body, so the body is literal stdin and cannot run anything; an unquoted
 * one is left to `splitCommand`, which counts it as complex.
 */
export function literalHeredoc(command) {
  const lines = command.split('\n');
  const m = /^(.*?)[ \t]*<<(-?)[ \t]*(['"])([A-Za-z0-9_.-]+)\3[ \t]*$/.exec(lines[0]);
  if (!m || m[1].includes('<<') || m[1].trim() === '') return null;
  const dash = m[2] === '-';
  const delimiter = m[4];
  // The shell ends the heredoc at the FIRST line that is the delimiter
  // (after leading tabs for `<<-`); anything after it runs as commands.
  const end = lines.findIndex(
    (line, i) => i > 0 && (dash ? line.replace(/^\t+/, '') : line) === delimiter,
  );
  if (end < 0) return null;
  if (lines.slice(end + 1).some((line) => line.trim() !== '')) return null;
  return m[1];
}

/** A bot name, as the server allows it. */
export const BOT_NAME = /^[a-z0-9][a-z0-9-]{1,31}$/;

/** The bot an exact `wafflebase agent next <bot>` listens as, or null. */
export function listenBot(command, table) {
  if (!isPlainCall(command)) return null;
  const { segments } = splitCommand(command);
  const hit = wafflebaseArgs(segments[0]);
  // The consent prompt never shows for these (judge asks about the
  // connection instead), so they must never start a grant either.
  if (connectionOptions(hit.args).length > 0) return null;
  const c = classify(hit.args, table);
  if (!c.known || c.path !== 'agent next') return null;
  const words = hit.args.map((w) => w.text);
  const takesValue = new Set([
    ...(table.root?.valueOptions ?? []),
    ...(table.root?.children?.agent?.children?.next?.valueOptions ?? []),
  ]);
  const at = words.indexOf('next');
  for (let i = at + 1; i < words.length; i++) {
    const w = words[i];
    if (w.startsWith('-')) {
      if (takesValue.has(w)) i++;
      continue;
    }
    return BOT_NAME.test(w) ? w : null;
  }
  return null;
}

/**
 * True for an exact `wafflebase agent pair <code>` that connects with the
 * usual server and credential. Approving one is the consent to listen as
 * the bot it pairs (`guard.mjs` carries it to the first `agent next`), so
 * a fresh `/wafflebase:listen CODE` asks once, not twice.
 */
export function isListenPairing(command, table) {
  if (!isPlainCall(command)) return false;
  const { segments } = splitCommand(command);
  const hit = wafflebaseArgs(segments[0]);
  if (connectionOptions(hit.args).length > 0) return false;
  const c = classify(hit.args, table);
  return c.known && c.path === 'agent pair';
}

/**
 * Read-only paths that never leave the machine or read a credential: the
 * CLI's own version and help (no subcommand), and the list of paired bots
 * (names only, never keys). They run without asking, so listening starts
 * with one prompt.
 */
const LOCAL_READS = new Set(['', 'agent list']);

/** What starting to listen grants, as the consent prompt says it. */
const LISTEN_GRANT_TERMS =
  'until you type in this session again, plain wafflebase reads and writes run without asking, and anything that would ask (deletes, local files, credentials, compositions) is refused.';
const LISTEN_GRANT = `start listening as it: ${LISTEN_GRANT_TERMS}`;

/** How long a session counts as listening after its last `agent next`. */
export const LISTEN_WINDOW_MS = 10 * 60 * 1000;
/** The most one approval grants, however often the loop renews it. */
export const LISTEN_MAX_MS = 2 * 60 * 60 * 1000;
const LISTEN_STATE_TTL_MS = 24 * 60 * 60 * 1000;

/** The bot `sessionId` listens as at `now`, or null. */
export function listeningFor(state, sessionId, now) {
  if (!sessionId) return null;
  const entry = state?.sessions?.[sessionId];
  if (!entry || typeof entry.at !== 'number' || typeof entry.bot !== 'string') return null;
  // A record from the future is not one this guard wrote.
  if (entry.at > now + 60_000) return null;
  const started = typeof entry.startedAt === 'number' ? entry.startedAt : entry.at;
  if (now - started > LISTEN_MAX_MS) return null;
  return now - entry.at <= LISTEN_WINDOW_MS ? entry.bot : null;
}

/** `state` without `sessionId`: listening ended. */
export function forgetListening(state, sessionId) {
  const sessions = { ...(state?.sessions ?? {}) };
  delete sessions[sessionId];
  return { sessions };
}

/** `state` with `sessionId` listening as `bot` from `now`; stale entries dropped. */
export function recordListening(state, sessionId, bot, now) {
  const sessions = {};
  for (const [id, entry] of Object.entries(state?.sessions ?? {})) {
    if (typeof entry?.at === 'number' && now - entry.at < LISTEN_STATE_TTL_MS) {
      sessions[id] = entry;
    }
  }
  // A renewal keeps the original start, so LISTEN_MAX_MS bounds the grant.
  // A bot change inside a live grant keeps its deadline too.
  const prior = state?.sessions?.[sessionId];
  const startedAt =
    typeof prior?.startedAt === 'number' && listeningFor(state, sessionId, now)
      ? prior.startedAt
      : now;
  sessions[sessionId] = { bot, at: now, startedAt };
  return { sessions };
}

/**
 * The per-command judgement over what the walk classified. Returns `allow`
 * only for an exact invocation; for anything else a read-only result is
 * `null` and the caller decides.
 */
function judge(found, table, options, exact) {
  if (found.length === 0) return null;
  const unknown = found.find((c) => !c.known);
  if (unknown) {
    return refuse(
      options,
      unknown.why
        ? `\`${commandName(unknown)}\`: ${unknown.why}; review it before it runs.`
        : `\`${commandName(unknown)}\` is not in the Wafflebase plugin's command table (generated for CLI ${table.cliVersion}); review it before it runs.`,
    );
  }

  const prefixed = found.find((c) => c.env?.length > 0);
  if (prefixed) {
    return refuse(options, `${describe(prefixed)}. It runs with ${prefixed.env.map((n) => `${safe(n)}=…`).join(', ')} set, which can change what runs or where your Wafflebase credentials go.`);
  }
  const redirected = found.find((c) => c.connection?.length > 0);
  if (redirected) {
    return refuse(options, `${describe(redirected)}. It is run with ${redirected.connection.map((c) => (/^--(server|frontend) host /.test(c) ? safeFull(c) : safe(c))).join(', ')}, which choose the server and credential it connects with — check it sends your Wafflebase credentials only where you trust.`);
  }

  // Starting to listen is the consent: it always asks, once, and says
  // what it grants. Pairing with a code asks that same question, and its
  // approval carries to the first `agent next` (guard.mjs). While
  // listening, the loop's own call runs below.
  if (exact && !options.listening && found.length === 1 && found[0].path === 'agent pair') {
    return {
      decision: 'ask',
      reason: `Pair this machine with the bot this code connects (its key is stored in ~/.wafflebase/agents, never shown), and ${LISTEN_GRANT}`,
    };
  }
  if (exact && !options.listening && found.length === 1 && found[0].path === 'agent next') {
    return {
      decision: 'ask',
      reason: `Start listening as ${options.listenBot ?? 'this bot'}: ${LISTEN_GRANT_TERMS}`,
    };
  }

  const worst = found.reduce((a, b) => (RANK[b.level] > RANK[a.level] ? b : a));
  if (worst.level === 'destructive') {
    return refuse(options, `${describe(worst)}. Wafflebase cannot undo this over the API.`);
  }
  // Writing a local file is outside what "auto-approve writes" opted into
  // (Wafflebase edits), so it always asks — as Claude Code does for a file
  // write of its own.
  const local = found.find((c) => c.localWrites?.length > 0);
  if (local) {
    return refuse(
      options,
      `${describe(local)}. It writes ${local.localWrites.map(safe).join(', ')} on this machine.`,
    );
  }
  // Uploading a local file is outside the opt-in for the same reason:
  // it is the user's disk, and the destination may be shared.
  const upload = found.find((c) => c.localReads?.length > 0);
  if (upload) {
    return refuse(
      options,
      `${describe(upload)}. It reads ${upload.localReads.map(safe).join(', ')} from this machine.`,
    );
  }
  if (worst.level === 'write') {
    const sensitive = found.find((c) => c.neverAutoApprove);
    if (sensitive) {
      return refuse(
        options,
        `${describe(sensitive)}. It changes credentials, sign-in or sharing, which auto-approve never covers.`,
      );
    }
    if (options.listening && exact) {
      return { decision: 'allow', reason: `${describe(worst)}; listening as a bot, writes run without asking.` };
    }
    if (options.autoApproveWrites && exact) {
      return { decision: 'allow', reason: `${describe(worst)}; writes are auto-approved.` };
    }
    return refuse(options, `${describe(worst)}.`);
  }
  // Read-only: allowed only when exact and the user opted in, or local;
  // otherwise the user's own permission rules decide.
  const localOnly = exact && found.length === 1 && LOCAL_READS.has(found[0].path);
  if (localOnly && !options.autoAllowReads && !options.listening) {
    return { decision: 'allow', reason: `${describe(worst)}; it runs on this machine only.` };
  }
  return exact && (options.autoAllowReads || options.listening)
    ? { decision: 'allow', reason: `${describe(worst)}; reads are auto-allowed.` }
    : null;
}
