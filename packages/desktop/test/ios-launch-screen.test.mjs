// The iOS launch screen draws the logo lockup: the Facet mark (72pt) with the
// "Wafflebase" wordmark 16pt below it, the pair centred on the safe area, on
// the app's own background. It is the only logo a cold start shows (the web
// pages over it are transparent), so a drift here shows on every launch. The
// assets come from `scripts/launch-assets.mjs`; this catches a storyboard
// edited in Xcode or a catalog left stale after the mark or wordmark changed.

import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BACKGROUND,
  CATALOG,
  GAP,
  MARK,
  MARK_SIZE,
  WORDMARK,
  launchAssets,
  readMark,
  readWordmark,
} from "../scripts/launch-assets.mjs";

const STORYBOARD = readFileSync(
  new URL("../src-tauri/gen/apple/LaunchScreen.storyboard", import.meta.url),
  "utf8",
);

/** Attributes of a tag's attribute string. */
const attributes = (attrs) =>
  Object.fromEntries([...attrs.matchAll(/([\w.]+)="([^"]*)"/g)].map((m) => m.slice(1)));

/** Attributes of every `<tag …>` in `xml`. */
function elements(tag, xml = STORYBOARD) {
  return [...xml.matchAll(new RegExp(`<${tag}\\s([^>]*?)/?>`, "g"))].map(([, a]) =>
    attributes(a),
  );
}

/** Each image view by image name, with its own width/height constraints. */
function imageViews() {
  const views = {};
  for (const [, attrs, body] of STORYBOARD.matchAll(
    /<imageView\s([^>]*)>([\s\S]*?)<\/imageView>/g,
  )) {
    const view = attributes(attrs);
    const size = Object.fromEntries(
      elements("constraint", body).map((c) => [c.firstAttribute, Number(c.constant)]),
    );
    views[view.image] = { ...view, size };
  }
  return views;
}

/** The constraint tying `first.firstAttribute` to `second.secondAttribute`. */
function constraint(first, firstAttribute, second, secondAttribute) {
  const found = elements("constraint").filter(
    (c) =>
      c.firstItem === first &&
      c.firstAttribute === firstAttribute &&
      c.secondItem === second &&
      c.secondAttribute === secondAttribute,
  );
  assert.equal(found.length, 1, `${first}.${firstAttribute} → ${secondAttribute}`);
  assert.ok(!found[0].relation, "constraints are equalities");
  return Number(found[0].constant ?? 0);
}

const catalogJson = (path) => JSON.parse(readFileSync(new URL(path, CATALOG), "utf8"));

/** `{ any, dark }` hex colours of an asset-catalog colour set. */
function colorSet(name) {
  const colors = {};
  for (const { appearances, color } of catalogJson(`${name}.colorset/Contents.json`).colors) {
    const key = appearances?.find((a) => a.appearance === "luminosity")?.value ?? "any";
    const { red, green, blue, alpha } = color.components;
    assert.equal(Number(alpha), 1, `${name} ${key} alpha`);
    colors[key] = `#${[red, green, blue].map((c) => c.slice(2)).join("")}`.toUpperCase();
  }
  return colors;
}

/** Checks a vector image set's any/dark PDFs and returns their contents. */
function vectorImageSet(name, files) {
  const { images, properties } = catalogJson(`${name}.imageset/Contents.json`);
  const byAppearance = Object.fromEntries(
    images.map((i) => [i.appearances?.[0]?.value ?? "any", i.filename]),
  );
  assert.deepEqual(byAppearance, files);
  assert.equal(properties["preserves-vector-representation"], true);
  return Object.fromEntries(
    Object.entries(files).map(([key, file]) => [
      key,
      readFileSync(new URL(`${name}.imageset/${file}`, CATALOG), "latin1"),
    ]),
  );
}

/** Asserts a PDF's page size and its one opaque fill colour. */
function assertPdf(pdf, width, height, hex, label) {
  assert.match(pdf, new RegExp(`/MediaBox \\[0 0 ${width} ${height}\\]`), label);
  const fills = [...pdf.matchAll(/\n([\d.]+) ([\d.]+) ([\d.]+) rg\n/g)];
  assert.equal(fills.length, 1, `${label}: one fill colour`);
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  fills[0].slice(1).forEach((c, i) => assert.ok(Math.abs(Number(c) - rgb[i]) < 1e-3, label));
  assert.doesNotMatch(pdf, /\/(Font|Image|XObject|ExtGState|SMask)\b|\bBT\b/, label);
}

test("the contract colours are the app's own", () => {
  assert.deepEqual(BACKGROUND, { any: "#FFFFFF", dark: "#09090B" });
  assert.deepEqual(MARK, { any: "#B8651A", dark: "#E08A3A" });
  assert.deepEqual(WORDMARK, { any: "#2A1E12", dark: "#FBF6EC" });
  assert.equal(MARK_SIZE, 72);
  assert.equal(GAP, 16);
  assert.deepEqual(colorSet("LaunchBackground"), BACKGROUND);
});

test("the committed launch assets match the generator", () => {
  for (const [path, contents] of Object.entries(launchAssets())) {
    const committed = readFileSync(new URL(path, CATALOG), "utf8");
    assert.equal(committed, contents, `${path} is stale: run pnpm launch-assets`);
  }
});

test("the mark is a vector PDF per appearance, all nine pockets opaque", () => {
  assert.equal(readMark().rects.length, 9);
  const pdfs = vectorImageSet("LaunchMark", {
    any: "launch-mark.pdf",
    dark: "launch-mark-dark.pdf",
  });
  for (const [key, pdf] of Object.entries(pdfs)) {
    assertPdf(pdf, MARK_SIZE, MARK_SIZE, MARK[key], `LaunchMark ${key}`);
    assert.equal(pdf.match(/\nf\n/g).length, 9, `LaunchMark ${key}`);
  }
});

test("the wordmark is vector outlines per appearance, no font", () => {
  const { width, height, d } = readWordmark();
  // Absolute M/L/C/Z path data only: what `wordmarkPdf` maps onto PDF.
  assert.match(d, /^M[-\d. MLCZ]+Z$/);
  const pdfs = vectorImageSet("LaunchWordmark", {
    any: "launch-wordmark.pdf",
    dark: "launch-wordmark-dark.pdf",
  });
  for (const [key, pdf] of Object.entries(pdfs)) {
    assertPdf(pdf, width, height, WORDMARK[key], `LaunchWordmark ${key}`);
  }
});

test("the launch screen draws the lockup on the launch background", () => {
  const background = elements("color").find((c) => c.key === "backgroundColor");
  assert.equal(background.name, "LaunchBackground");
  const views = imageViews();
  assert.deepEqual(Object.keys(views).sort(), ["LaunchMark", "LaunchWordmark"]);
  for (const view of Object.values(views)) assert.equal(view.contentMode, "scaleAspectFit");
  // No live text: the wordmark is an image, and no font exists at launch.
  assert.equal(elements("label").length, 0);
});

test("the lockup is sized to its assets and centred on the safe area", () => {
  const { LaunchMark: mark, LaunchWordmark: word } = imageViews();
  const wordmark = readWordmark();
  assert.deepEqual(mark.size, { width: MARK_SIZE, height: MARK_SIZE });
  assert.deepEqual(word.size, { width: wordmark.width, height: wordmark.height });
  const safeArea = elements("viewLayoutGuide").find((g) => g.key === "safeArea").id;

  assert.equal(constraint(mark.id, "centerX", safeArea, "centerX"), 0);
  assert.equal(constraint(word.id, "centerX", safeArea, "centerX"), 0);
  assert.equal(constraint(word.id, "top", mark.id, "bottom"), GAP);
  const markCentreY = constraint(mark.id, "centerY", safeArea, "centerY");
  // Relative to the safe-area centre: the group's top and bottom balance.
  const top = markCentreY - MARK_SIZE / 2;
  const bottom = markCentreY + MARK_SIZE / 2 + GAP + wordmark.height;
  assert.equal(top + bottom, 0, `group off centre by ${(top + bottom) / 2}pt`);
  assert.equal(markCentreY, -26);
});
