// Keep the tool table in `developers/mcp.md` in step with the MCP server.
//
// The server's catalog is `TOOLS` in packages/backend/src/mcp/tools.ts, which
// spreads in the arrays of its sibling `tools-*.ts` files. This script reads
// those files with the TypeScript parser (no backend build, no boot) and
// rewrites the table between `<!-- mcp-tools:start -->` and
// `<!-- mcp-tools:end -->`.
//
// WHAT IS GENERATED AND WHAT IS NOT. The row set and the Kind column come from
// the source: a tool that is added, removed, or reclassified (`class`,
// `overwrites`) changes the table. The "What it does" cell does not: the
// backend's `description` is written for a model (parameter names, "as the
// user", "use this before…"), so the reader-facing summary stays hand-written
// and is carried over from the current table. A new tool's row starts with the
// first sentence of its backend description; reword it in the table, and the
// next run keeps your wording.
//
// KOREAN. `ko/developers/mcp.md` carries the same table with translated cells.
// This script does not write it: after a change here, edit its rows by hand.
// `pnpm verify:docs-ko` fails until the tools and kinds match.
//
// ORDER. Rows are grouped Read, Write, Sensitive. Within a group, rows already
// in the table keep their place and new tools follow, in catalog order.
//
// Usage (from anywhere in the repository):
//   node packages/documentation/scripts/gen-mcp-tools.mjs          rewrite the table
//   node packages/documentation/scripts/gen-mcp-tools.mjs --check  exit 1 on drift
// `pnpm verify:mcp-tools` runs `--check`; `pnpm verify:fast` and a
// `verify:self` lane include it.

import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PREFIX = "[verify:mcp-tools]";
const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../../..");
export const TOOLS_FILE = path.join(REPO_ROOT, "packages/backend/src/mcp/tools.ts");
export const DOC_FILE = path.join(REPO_ROOT, "packages/documentation/developers/mcp.md");
export const START = "<!-- mcp-tools:start -->";
export const END = "<!-- mcp-tools:end -->";

const CLASSES = ["read", "write", "sensitive"];
const HEADER = ["| Tool | What it does | Kind |", "|---|---|---|"];

// TypeScript is a root devDependency; resolve it from the repository root.
const ts = createRequire(path.join(REPO_ROOT, "package.json"))("typescript");

function parse(file) {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
}

/** File-level `const NAME = <string expression>` declarations, unevaluated. */
function constInitializers(source) {
  const out = new Map();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.initializer) out.set(decl.name.text, decl.initializer);
    }
  }
  return out;
}

/**
 * A string built from literals, `+`, parentheses, file-level consts, and
 * template literals whose substitutions are themselves such strings.
 */
function evalString(node, consts, where) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.reduce(
      (text, span) => text + evalString(span.expression, consts, where) + span.literal.text,
      node.head.text,
    );
  }
  if (ts.isParenthesizedExpression(node)) return evalString(node.expression, consts, where);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return evalString(node.left, consts, where) + evalString(node.right, consts, where);
  }
  if (ts.isIdentifier(node) && consts.has(node.text)) {
    return evalString(consts.get(node.text), consts, where);
  }
  throw new Error(`${PREFIX} ${where}: cannot read \`${node.getText()}\` statically`);
}

function readTool(call, consts, file) {
  const [arg] = call.arguments;
  const where = `${path.relative(REPO_ROOT, file)}:${call.getSourceFile().getLineAndCharacterOfPosition(call.getStart()).line + 1}`;
  if (!arg || !ts.isObjectLiteralExpression(arg)) throw new Error(`${PREFIX} ${where}: tool() without an object literal`);
  const props = new Map();
  for (const prop of arg.properties) {
    if (ts.isPropertyAssignment(prop) && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
      props.set(prop.name.text, prop.initializer);
    }
  }
  const str = (key) => (props.has(key) ? evalString(props.get(key), consts, `${where} ${key}`) : undefined);
  const name = str("name");
  // A flag must be a literal: reading `overwrites: isDestructive` as false
  // would document a destructive tool as a plain Write.
  const flag = (key) => {
    const value = props.get(key);
    if (value === undefined || value.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (value.kind === ts.SyntaxKind.TrueKeyword) return true;
    throw new Error(`${PREFIX} ${where}: \`${key}\` of tool ${name ?? "(unnamed)"} must be true or false, not \`${value.getText()}\``);
  };
  const tool = {
    name,
    title: str("title"),
    description: str("description"),
    class: str("class"),
    overwrites: flag("overwrites"),
    openWorld: flag("openWorld"),
  };
  if (!tool.name || !tool.description || !CLASSES.includes(tool.class)) {
    throw new Error(`${PREFIX} ${where}: a tool needs a literal name, description and class`);
  }
  return tool;
}

/** The tools of the array literal `name` exported from `file`, in order. */
function readToolArray(file, name) {
  const source = parse(file);
  const consts = constInitializers(source);
  const array = consts.get(name);
  if (!array || !ts.isArrayLiteralExpression(array)) {
    throw new Error(`${PREFIX} ${path.relative(REPO_ROOT, file)}: no array literal \`${name}\``);
  }
  const imports = new Map();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const el of bindings.elements) imports.set(el.name.text, statement.moduleSpecifier.text);
  }

  const tools = [];
  for (const el of array.elements) {
    if (ts.isCallExpression(el) && ts.isIdentifier(el.expression) && el.expression.text === "tool") {
      tools.push(readTool(el, consts, file));
    } else if (ts.isSpreadElement(el) && ts.isIdentifier(el.expression)) {
      const id = el.expression.text;
      const spec = imports.get(id);
      if (spec?.startsWith(".")) {
        // TS ESM imports may name the emitted `.js`; the source is the `.ts`.
        const source = /\.[cm]?[jt]s$/.test(spec) ? spec.replace(/\.([cm]?)js$/, ".$1ts") : `${spec}.ts`;
        tools.push(...readToolArray(path.resolve(path.dirname(file), source), id));
      } else if (consts.has(id)) {
        tools.push(...readToolArray(file, id));
      } else {
        throw new Error(`${PREFIX} ${path.relative(REPO_ROOT, file)}: cannot follow \`...${id}\``);
      }
    } else {
      throw new Error(`${PREFIX} ${path.relative(REPO_ROOT, file)}: unexpected \`${el.getText().slice(0, 40)}\` in ${name}`);
    }
  }
  return tools;
}

/** Every tool the MCP server registers, in catalog order. */
export function readCatalog(file = TOOLS_FILE) {
  const tools = readToolArray(file, "TOOLS");
  const seen = new Set();
  for (const t of tools) {
    if (seen.has(t.name)) throw new Error(`${PREFIX} duplicate tool ${t.name}`);
    seen.add(t.name);
  }
  return tools;
}

/** The Kind cell: the class, plus "(overwrites)" for a write that replaces. */
export function kindOf(tool) {
  if (tool.class === "read") return "Read";
  if (tool.class === "sensitive") return "Sensitive";
  return tool.overwrites ? "Write (overwrites)" : "Write";
}

/** The backend description's first sentence, for a new tool's row. */
export function firstSentence(text) {
  const match = /^.*?[.!?](?=\s+[A-Z(]|\s*$)/s.exec(text.trim());
  return (match ? match[0] : text).replace(/\s+/g, " ").replace(/\.$/, "").trim();
}

const escapeCell = (text) => text.replace(/\|/g, "\\|");

/** The current table's rows, `{ name, summary, kind }`, in order. */
export function parseTable(region) {
  const rows = [];
  for (const line of region.split("\n")) {
    const match = /^\|\s*`([^`]+)`\s*\|\s*(.*)\s*\|\s*([^|]*?)\s*\|\s*$/.exec(line);
    if (match) rows.push({ name: match[1], summary: match[2].trim(), kind: match[3] });
  }
  return rows;
}

/** The table for `catalog`, keeping summaries and order from `previous`. */
export function renderTable(catalog, previous = []) {
  const byName = new Map(catalog.map((t) => [t.name, t]));
  const summaries = new Map(previous.map((r) => [r.name, r.summary]));
  const rank = new Map(previous.map((r, i) => [r.name, i]));
  const ordered = [...catalog].sort((a, b) => {
    const group = CLASSES.indexOf(a.class) - CLASSES.indexOf(b.class);
    if (group) return group;
    const ra = rank.get(a.name) ?? Infinity;
    const rb = rank.get(b.name) ?? Infinity;
    if (ra !== rb) return ra - rb;
    return catalog.indexOf(a) - catalog.indexOf(b);
  });
  const rows = ordered.map((t) => {
    const summary = summaries.get(t.name) ?? escapeCell(firstSentence(t.description));
    return `| \`${t.name}\` | ${summary} | ${kindOf(byName.get(t.name))} |`;
  });
  return [...HEADER, ...rows].join("\n");
}

/** Split `doc` around the markers. */
export function splitDoc(doc) {
  const start = doc.indexOf(START);
  const end = doc.indexOf(END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`${PREFIX} ${path.relative(REPO_ROOT, DOC_FILE)} needs ${START} … ${END} around the tool table`);
  }
  return {
    before: doc.slice(0, start + START.length),
    region: doc.slice(start + START.length, end),
    after: doc.slice(end),
  };
}

/** `doc` with its table regenerated from `catalog`. */
export function updateDoc(doc, catalog) {
  const { before, region, after } = splitDoc(doc);
  return `${before}\n\n${renderTable(catalog, parseTable(region))}\n\n${after}`;
}

/** Human-readable differences between the table in `doc` and `catalog`. */
export function drift(doc, catalog) {
  const rows = parseTable(splitDoc(doc).region);
  const inTable = new Map(rows.map((r) => [r.name, r.kind]));
  const problems = [];
  for (const t of catalog) {
    if (!inTable.has(t.name)) problems.push(`missing row for \`${t.name}\``);
    else if (inTable.get(t.name) !== kindOf(t)) {
      problems.push(`\`${t.name}\` is "${inTable.get(t.name)}" in the table, "${kindOf(t)}" in the server`);
    }
  }
  const names = new Set(catalog.map((t) => t.name));
  for (const r of rows) if (!names.has(r.name)) problems.push(`row for \`${r.name}\`, which the server does not register`);
  if (!problems.length && updateDoc(doc, catalog) !== doc) problems.push("rows are out of order or the table is malformed");
  return problems;
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  // `--doc <path>` points at another copy of the page, for trying the check.
  const docAt = process.argv.indexOf("--doc");
  const docArg = docAt === -1 ? null : process.argv[docAt + 1];
  if (docAt !== -1 && (!docArg || docArg.startsWith("--"))) {
    console.error(`${PREFIX} usage: gen-mcp-tools.mjs [--check] [--doc <path>]`);
    process.exit(2);
  }
  const docFile = docArg ? path.resolve(docArg) : DOC_FILE;
  const catalog = readCatalog();
  const doc = readFileSync(docFile, "utf8");
  if (process.argv.includes("--check")) {
    const problems = drift(doc, catalog);
    if (problems.length) {
      console.error(`${PREFIX} the tool table in ${path.relative(REPO_ROOT, docFile)} has drifted from the MCP server:`);
      for (const p of problems) console.error(`  - ${p}`);
      console.error(`${PREFIX} to regenerate it, run: node packages/documentation/scripts/gen-mcp-tools.mjs`);
      process.exit(1);
    }
    console.log(`${PREFIX} ok: ${catalog.length} tools`);
  } else {
    const next = updateDoc(doc, catalog);
    if (next !== doc) writeFileSync(docFile, next);
    console.log(`${PREFIX} ${next === doc ? "unchanged" : "updated"}: ${catalog.length} tools`);
    if (next !== doc && !docArg) console.log(`${PREFIX} now update the same rows in packages/documentation/ko/developers/mcp.md`);
  }
}
