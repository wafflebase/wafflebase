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

// The checks above hold for any generator, right or wrong. The oracles below
// read what the PDFs actually draw, through a small interpreter of their
// content stream, and compare it with geometry worked out here from the SVG
// sources, independently of `launch-assets.mjs`.

/**
 * Runs a PDF content stream: `q`/`Q`/`cm` graphics state, `m`/`l`/`c`/`h`
 * paths and `f` fills (the only operators the generator may write). Returns
 * each fill as its path segments in page space (points, y up).
 */
function interpret(pdf) {
  const stream = /\nstream\n([\s\S]*?)\nendstream/.exec(pdf)[1];
  const fills = [];
  const stack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  let path = [];
  let operands = [];
  const page = ([x, y]) => [
    ctm[0] * x + ctm[2] * y + ctm[4],
    ctm[1] * x + ctm[3] * y + ctm[5],
  ];
  const points = (n) => {
    assert.equal(operands.length, 2 * n, `operand count ${operands}`);
    return Array.from({ length: n }, (_, i) => page(operands.slice(2 * i, 2 * i + 2)));
  };
  for (const token of stream.split(/\s+/)) {
    if (/^-?[\d.]+$/.test(token)) {
      operands.push(Number(token));
      continue;
    }
    switch (token) {
      case "q": stack.push(ctm); break;
      case "Q": ctm = stack.pop(); break;
      case "cm": {
        // New CTM = operand matrix × current CTM.
        const [a, b, c, d, e, f] = operands;
        const [A, B, C, D, E, F] = ctm;
        ctm = [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D,
          e * A + f * C + E, e * B + f * D + F];
        break;
      }
      case "rg": break;
      case "m": path.push({ op: "m", points: points(1) }); break;
      case "l": path.push({ op: "l", points: points(1) }); break;
      case "c": path.push({ op: "c", points: points(3) }); break;
      case "h": assert.equal(operands.length, 0); path.push({ op: "h", points: [] }); break;
      case "f": fills.push(path); path = []; break;
      default: assert.fail(`unexpected PDF operator ${token}`);
    }
    operands = [];
  }
  assert.equal(stack.length, 0, "unbalanced q/Q");
  return fills;
}

/** A fill's outline as a closed polyline, Béziers sampled finely. */
function polyline(segments) {
  const out = [];
  for (const { op, points } of segments) {
    if (op !== "c") { out.push(...points); continue; }
    const [p0] = out.slice(-1);
    for (let i = 1; i <= 64; i++) {
      const t = i / 64, u = 1 - t;
      const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      const at = (k) => w[0] * p0[k] + w[1] * points[0][k] + w[2] * points[1][k] + w[3] * points[2][k];
      out.push([at(0), at(1)]);
    }
  }
  return out;
}

/** Distance from `p` to the closed polyline `poly`. */
function distance(p, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return best;
}

/** The furthest either outline strays from the other (Hausdorff distance). */
const hausdorff = (a, b) =>
  Math.max(...a.map((p) => distance(p, b)), ...b.map((p) => distance(p, a)));

/**
 * The true outline of each pocket in `src/mark.svg`, in page points: a
 * rounded rect with circular corners, each point turned about the rect's
 * rotation centre the way SVG's `rotate(a cx cy)` does (clockwise on screen,
 * y down), then the 32-unit viewBox scaled onto the 72pt page with y up.
 */
function markOutlines() {
  const svg = readFileSync(new URL("../src/mark.svg", import.meta.url), "utf8");
  const side = Number(svg.match(/viewBox="([^"]*)"/)[1].split(" ")[2]);
  const scale = MARK_SIZE / side;
  return svg.split("<rect").slice(1).map((chunk) => {
    const n = (name) => Number(chunk.match(new RegExp(` ${name}="([^"]*)"`))[1]);
    const [deg, cx, cy] = chunk.match(/rotate\(([^)]*)\)/)[1].split(" ").map(Number);
    const [x, y, w, h, r] = [n("x"), n("y"), n("width"), n("height"), n("rx")];
    const corners = [
      [x + w - r, y + r, -90], // top right, sweeping from straight up
      [x + w - r, y + h - r, 0],
      [x + r, y + h - r, 90],
      [x + r, y + r, 180],
    ];
    const local = corners.flatMap(([ccx, ccy, start]) =>
      Array.from({ length: 65 }, (_, i) => {
        const t = ((start + (90 * i) / 64) * Math.PI) / 180;
        return [ccx + r * Math.cos(t), ccy + r * Math.sin(t)];
      }),
    );
    const turn = (deg * Math.PI) / 180;
    return local.map(([px, py]) => {
      const [rx, ry] = [px - cx, py - cy];
      const sx = cx + rx * Math.cos(turn) - ry * Math.sin(turn);
      const sy = cy + rx * Math.sin(turn) + ry * Math.cos(turn);
      return [sx * scale, MARK_SIZE - sy * scale];
    });
  });
}

test("the mark PDFs draw mark.svg's nine pockets where the SVG does", () => {
  const expected = markOutlines();
  assert.equal(expected.length, 9);
  for (const file of ["launch-mark.pdf", "launch-mark-dark.pdf"]) {
    const pdf = readFileSync(new URL(`LaunchMark.imageset/${file}`, CATALOG), "latin1");
    const drawn = interpret(pdf).map(polyline);
    assert.equal(drawn.length, 9, file);
    drawn.forEach((outline, i) => {
      // Budget: the PDF's 4-decimal matrix (cos 45° as 0.7071) and the cubic
      // stand-in for a quarter circle (2.7e-4 × r) each cost under 1e-3pt.
      const error = hausdorff(outline, expected[i]);
      assert.ok(error < 2e-3, `${file} pocket ${i} off by ${error.toFixed(4)}pt`);
    });
    // y is flipped: the SVG's top pocket (smallest y) is highest on the page,
    // in its top tenth.
    const top = Math.max(...drawn.flat().map(([, y]) => y));
    assert.equal(top, Math.max(...drawn[0].map(([, y]) => y)), `${file}: first pocket on top`);
    assert.ok(top > MARK_SIZE * 0.9 && top <= MARK_SIZE, `${file}: top at ${top}`);
  }
});

test("the wordmark PDFs trace wordmark.svg's path, y flipped", () => {
  const svg = readFileSync(new URL("../scripts/wordmark.svg", import.meta.url), "utf8");
  const height = Number(svg.match(/viewBox="([^"]*)"/)[1].split(" ")[3]);
  const d = svg.match(/ d="([^"]*)"/)[1];
  // The SVG path as commands with their points, y up on the page.
  const expected = [];
  for (const token of d.match(/[A-Za-z]|-?[\d.]+/g)) {
    if (/[A-Za-z]/.test(token)) expected.push({ op: token, values: [] });
    else expected.at(-1).values.push(Number(token));
  }
  const ops = { M: ["m", 1], L: ["l", 1], C: ["c", 3], Z: ["h", 0] };
  for (const file of ["launch-wordmark.pdf", "launch-wordmark-dark.pdf"]) {
    const pdf = readFileSync(new URL(`LaunchWordmark.imageset/${file}`, CATALOG), "latin1");
    const fills = interpret(pdf);
    assert.equal(fills.length, 1, `${file}: one fill`);
    const drawn = fills[0];
    assert.equal(drawn.length, expected.length, `${file}: segment count`);
    expected.forEach(({ op, values }, i) => {
      const [pdfOp, count] = ops[op];
      assert.equal(drawn[i].op, pdfOp, `${file} segment ${i}: ${op}`);
      assert.equal(values.length, 2 * count, `${file} segment ${i}: ${op} operands`);
      drawn[i].points.forEach(([x, y], k) => {
        const [sx, sy] = values.slice(2 * k, 2 * k + 2);
        assert.ok(
          Math.abs(x - sx) < 1e-9 && Math.abs(y - (height - sy)) < 1e-9,
          `${file} segment ${i}: (${x}, ${y}) for SVG (${sx}, ${sy})`,
        );
      });
    });
    // Sanity on the flip: the letters' ink sits in the box's upper part on
    // the page, its baseline (SVG y ≈ 28) about 8pt above the bottom edge.
    const ys = drawn.flatMap((s) => s.points.map(([, y]) => y));
    assert.ok(Math.min(...ys) > 6 && Math.max(...ys) < height - 4, `${file}: ink rows`);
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
