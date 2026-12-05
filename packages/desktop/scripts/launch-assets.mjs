// Writes the iOS launch screen's assets into the app's asset catalog: the
// `LaunchBackground` colour set, the `LaunchMark` image (a 72pt vector PDF of
// the Facet mark, `src/mark.svg`) and the `LaunchWordmark` image (vector
// "Wafflebase" outlines, `scripts/wordmark.svg`), each per appearance.
// `LaunchScreen.storyboard` draws them as one lockup: the mark 26pt above the
// safe-area centre, the wordmark 16pt below it.
//
// The PDFs are written by hand, not through CoreGraphics, so they carry no
// timestamp: rerunning gives identical bytes, and `test/ios-launch-screen.test.mjs`
// fails when the committed files drift from this script or their sources.
//
//   node scripts/launch-assets.mjs        (also run by `pnpm launch-assets`)

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CATALOG = new URL(
  "../src-tauri/gen/apple/Assets.xcassets/",
  import.meta.url,
);

/** Launch screen colours, `#RRGGBB`, per appearance. */
export const BACKGROUND = { any: "#FFFFFF", dark: "#09090B" };
export const MARK = { any: "#B8651A", dark: "#E08A3A" };
export const WORDMARK = { any: "#2A1E12", dark: "#FBF6EC" };
/** Side of the mark, in points. */
export const MARK_SIZE = 72;
/** Space between the mark and the wordmark's line box, in points. */
export const GAP = 16;

const INFO = { author: "xcode", version: 1 };
const DARK = [{ appearance: "luminosity", value: "dark" }];

/** The wordmark's size in points (its CSS line box) and path data. */
export function readWordmark() {
  const svg = readFileSync(new URL("wordmark.svg", import.meta.url), "utf8");
  const [width, height] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg).slice(1).map(Number);
  const paths = [...svg.matchAll(/<path d="([^"]*)"/g)].map(([, d]) => d);
  return { width, height, d: paths.join("") };
}

/** The mark's rects from `src/mark.svg`, and its viewBox side. */
export function readMark() {
  const svg = readFileSync(new URL("../src/mark.svg", import.meta.url), "utf8");
  const side = Number(/viewBox="0 0 ([\d.]+) [\d.]+"/.exec(svg)[1]);
  const rects = [...svg.matchAll(/<rect ([^>]*)\/>/g)].map(([, attrs]) => {
    const get = (name) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)[1];
    const [angle, cx, cy] = /rotate\(([\d.]+) ([\d.]+) ([\d.]+)\)/
      .exec(get("transform"))
      .slice(1)
      .map(Number);
    return {
      x: Number(get("x")),
      y: Number(get("y")),
      width: Number(get("width")),
      height: Number(get("height")),
      rx: Number(get("rx")),
      angle,
      cx,
      cy,
    };
  });
  return { side, rects };
}

const num = (n) => String(Math.round(n * 10000) / 10000);

/** PDF path operators for a rounded rect (circular corners as Béziers). */
function roundedRect({ x, y, width: w, height: h, rx: r }) {
  const k = r * 0.5522847498; // control-point offset of a quarter circle
  const ops = [
    [x + r, y, "m"],
    [x + w - r, y, "l"],
    [x + w - r + k, y, x + w, y + r - k, x + w, y + r, "c"],
    [x + w, y + h - r, "l"],
    [x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h, "c"],
    [x + r, y + h, "l"],
    [x + r - k, y + h, x, y + h - r + k, x, y + h - r, "c"],
    [x, y + r, "l"],
    [x, y + r - k, x + r - k, y, x + r, y, "c"],
  ];
  return ops
    .map((op) => op.slice(0, -1).map(num).join(" ") + " " + op.at(-1))
    .concat("h")
    .join("\n");
}

/** The PDF fill-colour operator for `#RRGGBB`. */
const fill = (hex) =>
  [1, 3, 5].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(" ") + " rg";

/** A one-page PDF, `width` × `height` pt, drawing `content`. */
function pdf(width, height, content) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(width)} ${num(height)}] /Contents 4 0 R /Resources << >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

/** A PDF of the mark filled with `color`, `MARK_SIZE` pt square. */
export function markPdf(color) {
  const { side, rects } = readMark();
  const s = MARK_SIZE / side;
  // Flip to SVG's y-down space and scale the viewBox onto the page, then
  // rotate each rect about its centre as the SVG transform does.
  const shapes = rects.map((rect) => {
    const a = (rect.angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const e = rect.cx - cos * rect.cx + sin * rect.cy;
    const f = rect.cy - sin * rect.cx - cos * rect.cy;
    return `q\n${[cos, sin, -sin, cos, e, f].map(num).join(" ")} cm\n${roundedRect(rect)}\nf\nQ`;
  });
  const content = [
    `${num(s)} 0 0 ${num(-s)} 0 ${MARK_SIZE} cm`,
    fill(color),
    ...shapes,
  ].join("\n");
  return pdf(MARK_SIZE, MARK_SIZE, content);
}

/**
 * A PDF of the wordmark filled with `color`, the size of its line box.
 * `wordmark.svg` holds absolute M/L/C/Z commands only, which map one to one
 * onto PDF path operators under a y flip.
 */
export function wordmarkPdf(color) {
  const { width, height, d } = readWordmark();
  const ops = { M: "m", L: "l", C: "c", Z: "h" };
  const path = [...d.matchAll(/([MLCZ])([^MLCZ]*)/g)].map(([, cmd, args]) => {
    const values = args.trim() ? args.trim().split(/[\s,]+/) : [];
    return [...values, ops[cmd]].join(" ");
  });
  const content = [`1 0 0 -1 0 ${num(height)} cm`, fill(color), ...path, "f"].join("\n");
  return pdf(width, height, content);
}

/** An asset-catalog colour entry for `#RRGGBB`. */
function colorEntry(hex, appearances) {
  const [red, green, blue] = [1, 3, 5].map((i) => `0x${hex.slice(i, i + 2).toUpperCase()}`);
  return {
    ...(appearances && { appearances }),
    color: {
      "color-space": "srgb",
      components: { alpha: "1.000", blue, green, red },
    },
    idiom: "universal",
  };
}

const json = (value) => JSON.stringify(value, null, 2) + "\n";

/** Every file this script owns, as catalog-relative path → contents. */
export function launchAssets() {
  return {
    "LaunchBackground.colorset/Contents.json": json({
      colors: [colorEntry(BACKGROUND.any), colorEntry(BACKGROUND.dark, DARK)],
      info: INFO,
    }),
    "LaunchMark.imageset/Contents.json": json({
      images: [
        { filename: "launch-mark.pdf", idiom: "universal" },
        { appearances: DARK, filename: "launch-mark-dark.pdf", idiom: "universal" },
      ],
      info: INFO,
      properties: { "preserves-vector-representation": true },
    }),
    "LaunchMark.imageset/launch-mark.pdf": markPdf(MARK.any),
    "LaunchMark.imageset/launch-mark-dark.pdf": markPdf(MARK.dark),
    "LaunchWordmark.imageset/Contents.json": json({
      images: [
        { filename: "launch-wordmark.pdf", idiom: "universal" },
        { appearances: DARK, filename: "launch-wordmark-dark.pdf", idiom: "universal" },
      ],
      info: INFO,
      properties: { "preserves-vector-representation": true },
    }),
    "LaunchWordmark.imageset/launch-wordmark.pdf": wordmarkPdf(WORDMARK.any),
    "LaunchWordmark.imageset/launch-wordmark-dark.pdf": wordmarkPdf(WORDMARK.dark),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [path, contents] of Object.entries(launchAssets())) {
    const url = new URL(path, CATALOG);
    mkdirSync(new URL(".", url), { recursive: true });
    writeFileSync(url, contents);
    console.log(`wrote ${path}`);
  }
}
