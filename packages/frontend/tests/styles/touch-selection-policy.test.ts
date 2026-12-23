// @vitest-environment dom-free
/**
 * The touch selection policy in `src/index.css`: on a coarse pointer the app
 * chrome is not selectable and raises no callout, so a press-and-hold opens
 * the app's own menu instead of iOS growing a selection over the whole
 * content area; real text opts back in. jsdom applies no media queries and
 * computes no `user-select`, so pin what the stylesheets actually say: a
 * typo here would either bring the stray selection back or silently make
 * form fields, editors and marked text unselectable on every phone.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(resolve(__dirname, "../../src", p), "utf8");

/** The body of the first block that opens with `head`, braces matched. */
function block(css: string, head: string): string {
  const start = css.indexOf(head);
  expect(start, `missing ${head}`).toBeGreaterThan(-1);
  let depth = 0;
  const open = css.indexOf("{", start);
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error(`unterminated ${head}`);
}

/** Rules of a flat block as `selectors -> declarations`. */
function rules(body: string): Array<{ selectors: string[]; decls: Record<string, string> }> {
  const out: Array<{ selectors: string[]; decls: Record<string, string> }> = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const selectors = m[1]
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const decls: Record<string, string> = {};
    for (const d of m[2].split(";")) {
      const [k, ...v] = d.split(":");
      if (k?.trim() && v.length) decls[k.trim()] = v.join(":").trim();
    }
    out.push({ selectors, decls });
  }
  return out;
}

describe("touch selection policy", () => {
  const coarse = rules(block(src("index.css"), "@media (pointer: coarse)"));

  it("makes the body unselectable, callout-free and flash-free on touch only", () => {
    const body = coarse.find((r) => r.selectors.includes("body"));
    expect(body?.decls).toMatchObject({
      "user-select": "none",
      "-webkit-user-select": "none",
      "-webkit-touch-callout": "none",
      "-webkit-tap-highlight-color": "transparent",
    });
  });

  it("lets fields, editable regions, CodeMirror and marked text select again", () => {
    const optIn = coarse.find((r) => r.selectors.includes("[data-selectable]"));
    expect(optIn?.selectors).toEqual(
      expect.arrayContaining([
        "input",
        "textarea",
        '[contenteditable]:not([contenteditable="false"])',
        ".cm-editor",
        "[data-selectable]",
      ]),
    );
    expect(optIn?.decls).toMatchObject({
      "user-select": "text",
      "-webkit-user-select": "text",
      "-webkit-touch-callout": "default",
    });
  });

  it("keeps the PDF text layer and the notes preview selectable", () => {
    const pdf = src("app/files/pdf-text-layer.css");
    expect(pdf).toMatch(/-webkit-user-select:\s*text/);
    expect(src("app/notes/notes-preview.css")).toMatch(
      /@media \(pointer: coarse\)[\s\S]*?\.note-preview[\s\S]*?user-select:\s*text/,
    );
  });
});
