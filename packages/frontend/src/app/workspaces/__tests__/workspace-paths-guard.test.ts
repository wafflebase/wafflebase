// @vitest-environment dom-free
/**
 * Every link to a workspace's bare root goes through `workspace-paths.ts`.
 *
 * `/w/:workspaceId` used to be the documents list and is now the workspace
 * home, which forwards to Chat or Documents. A bare `` `/w/${slug}` `` left
 * behind silently changes meaning: a "back to the list" that lands in Chat.
 * Each call site has to say which it means, `workspaceHomePath` (entering)
 * or `workspaceDocumentsPath` (returning to the list), so this test fails
 * the moment a new bare literal appears. See
 * docs/design/chat-first-workspace.md.
 *
 * Only the bare root is guarded: `` `/w/${slug}/settings` `` and friends name
 * their destination already.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * The workspace root, whatever the variable is called: `` `/w/${…}` ``
 * closing right after the interpolation, or continuing with a query, a hash
 * or another interpolation (`` `/w/${slug}${suffix}` ``); or `"/w/" + slug`.
 */
const BARE_ROOT = /`\/w\/\$\{[^}]*\}(`|\?|#|\$\{)|["'`]\/w\/["'`]\s*\+/;

/** Files allowed to build the bare root, and why. */
const ALLOWED: Record<string, string> = {
  "app/workspaces/workspace-paths.ts": "the helpers themselves",
  "components/nav-main.tsx":
    "rewrites an id URL to its slug form for matching; not a destination",
};

function sourceFiles(dir: string): Array<string> {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return entry === "__tests__" ? [] : sourceFiles(path);
    }
    if (!/\.tsx?$/.test(path)) return [];
    if (/\.test\.tsx?$/.test(path)) return [];
    return [path];
  });
}

describe("workspace paths", () => {
  const files = sourceFiles(SRC).map((path) => ({
    path: path.slice(SRC.length + 1),
    text: readFileSync(path, "utf8"),
  }));

  it("finds the source it is supposed to guard", () => {
    // A wrong root would make the check below vacuous.
    expect(files.some((f) => f.path === "app/workspaces/workspace-paths.ts"))
      .toBe(true);
    expect(
      BARE_ROOT.test(
        files.find((f) => f.path === "app/workspaces/workspace-paths.ts")!.text,
      ),
    ).toBe(true);
  });

  it("recognises every spelling of the bare root, and no sub-route", () => {
    const bare = [
      "`/w/${slug}`",
      "`/w/${ws.slug}?folder=${id}`",
      "`/w/${slug}#members`",
      "`/w/${slug}${suffix}`",
      '"/w/" + slug',
    ];
    const named = ["`/w/${slug}/settings`", "`/w/${slug}/chat/${id}`"];
    expect(bare.filter((s) => !BARE_ROOT.test(s))).toEqual([]);
    expect(named.filter((s) => BARE_ROOT.test(s))).toEqual([]);
  });

  it("builds the bare workspace root only through the helpers", () => {
    const offenders = files
      .filter(({ path, text }) => !(path in ALLOWED) && BARE_ROOT.test(text))
      .map(({ path }) => path);

    expect(offenders).toEqual([]);
  });
});
