// Tests for packages/documentation/scripts/gen-mcp-tools.mjs, which keeps the
// tool table in developers/mcp.md in step with the MCP server's catalog, and
// for the agent instructions in llms.txt that name the same tools.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  DOC_FILE,
  drift,
  firstSentence,
  kindOf,
  readCatalog,
  updateDoc,
} from '../../packages/documentation/scripts/gen-mcp-tools.mjs';
import { agentInstructions } from '../../packages/documentation/.vitepress/llms.mjs';

const catalog = readCatalog();
const doc = readFileSync(DOC_FILE, 'utf8');

test('the catalog is read statically, across the spread tools-*.ts arrays', () => {
  const names = catalog.map((t) => t.name);
  for (const name of ['list_documents', 'comments_list', 'sheets_add_tab', 'copy_document', 'slides_lint']) {
    assert.ok(names.includes(name), `${name} is in the catalog`);
  }
  assert.equal(kindOf(catalog.find((t) => t.name === 'sheets_write_range')), 'Write (overwrites)');
  assert.equal(kindOf(catalog.find((t) => t.name === 'restore_revision')), 'Sensitive');
});

test('the committed table matches the server', () => {
  assert.deepEqual(drift(doc, catalog), []);
  assert.equal(updateDoc(doc, catalog), doc, 'regenerating changes nothing');
});

test('a removed, added, or reclassified tool is drift', () => {
  const removed = doc.replace(/^\| `notes_append` \|.*\n/m, '');
  assert.match(drift(removed, catalog).join('\n'), /missing row for `notes_append`/);

  const reclassified = doc.replace(/^(\| `notes_append` \|.*\| )Write( \|)$/m, '$1Sensitive$2');
  assert.match(drift(reclassified, catalog).join('\n'), /`notes_append` is "Sensitive"/);

  const extra = doc.replace('| `list_documents` |', '| `old_tool` | Gone | Read |\n| `list_documents` |');
  assert.match(drift(extra, catalog).join('\n'), /`old_tool`, which the server does not register/);
});

test('regenerating keeps hand-written summaries and seeds a new tool from the backend', () => {
  const removed = doc.replace(/^\| `notes_append` \|.*\n/m, '');
  const regenerated = updateDoc(removed, catalog);
  assert.match(regenerated, /^\| `notes_append` \| Append Markdown to the end of a note \| Write \|$/m);
  assert.match(regenerated, /^\| `list_documents` \| List documents, most recently updated first, optionally of one type \| Read \|$/m);
  assert.deepEqual(drift(regenerated, catalog), []);
});

test('firstSentence stops at a sentence end, not at an abbreviation', () => {
  assert.equal(firstSentence('Place an image (e.g. a logo) over a tab. More.'), 'Place an image (e.g. a logo) over a tab');
  assert.equal(firstSentence('Append Markdown to the end of a note.'), 'Append Markdown to the end of a note');
});

test('every tool the llms.txt instructions name is one the server registers', () => {
  const text = agentInstructions(() => null).join('\n');
  const names = new Set(catalog.map((t) => t.name));
  const named = text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
  assert.ok(named.length >= 5, 'the instructions name tools');
  for (const name of named) {
    if (name === 'tab_id') continue; // a read_document argument, not a tool
    assert.ok(names.has(name), `${name} is a registered tool`);
  }
});

test('the homepage "45+ tools" fact still holds', () => {
  // packages/frontend/src/app/home/own-section.tsx states "45+" agent tools.
  const own = readFileSync(
    new URL('../../packages/frontend/src/app/home/own-section.tsx', import.meta.url),
    'utf8',
  );
  const claimed = Number(/id: "agentTools", value: "(\d+)\+"/.exec(own)?.[1]);
  assert.ok(claimed > 0, 'own-section.tsx states an agent tool count');
  assert.ok(readCatalog().length >= claimed, `the server registers at least ${claimed} tools`);
});
