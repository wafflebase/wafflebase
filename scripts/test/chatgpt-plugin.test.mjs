// The ChatGPT plugin package (`plugins/chatgpt/`) ships with every release.
//
// Nothing else reads it, so it used to stay at the version it was first
// submitted with while the MCP server tripled its tools. These checks make a
// release that forgets it fail, and catch what the OpenAI portal would refuse:
// https://developers.openai.com/apps-sdk/deploy/submission

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readCatalog } from "../../packages/documentation/scripts/gen-mcp-tools.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => readFileSync(path.join(REPO_ROOT, file), "utf8");
const manifest = JSON.parse(read("plugins/chatgpt/plugin.json"));
const openai = manifest.extensions["com.openai"];
const tools = new Set(readCatalog().map((t) => t.name));

test("the plugin carries the repository's version", () => {
  assert.equal(manifest.version, JSON.parse(read("package.json")).version);
});

test("the review has exactly five positive and three negative cases", () => {
  const { positive, negative } = openai.review.test_cases;
  assert.equal(positive.length, 5);
  assert.equal(negative.length, 3);
  for (const c of positive) {
    assert.ok(c.description && c.prompt && c.expected_behavior, c.description);
    const named = c.tools_triggered.split(", ");
    assert.deepEqual(named.filter((n) => !tools.has(n)), [], `${c.description}: unknown tools`);
  }
  for (const c of negative) assert.ok(c.description && c.prompt, c.description);
});

test("the onboarding skill names only tools the server has", () => {
  const skill = read("plugins/chatgpt/skills/get-started/SKILL.md");
  // Backticked words that are arguments or `guide` topics, not tools.
  const notTools = new Set(["tab_id", "range", "docs", "slides", "boards", "sheets"]);
  const named = [...skill.matchAll(/`([a-z]+(?:_[a-z]+)*)`/g)].map((m) => m[1]);
  assert.ok(named.length > 0);
  assert.deepEqual(named.filter((n) => !tools.has(n) && !notTools.has(n)), []);
});

test("the listing fits the portal's limits", () => {
  const ui = openai.interface;
  assert.ok(ui.displayName.length <= 30);
  assert.ok(ui.shortDescription.length <= 30);
  assert.ok(ui.longDescription.length <= 4000);
  assert.ok(ui.capabilities.length <= 20);
  assert.ok(ui.defaultPrompt.length <= 3);
  for (const prompt of ui.defaultPrompt) assert.ok(prompt.length <= 128, prompt);
  assert.ok(openai.publication.release_notes);
});
