/**
 * Rasterize scripts/og-image.svg into public/og-image.png, the 1200×630
 * link-preview card that index.html points `og:image` and `twitter:image` at.
 *
 *   pnpm frontend build:og-image
 *
 * Run it by hand after editing the SVG and commit both files; the build only
 * copies the committed PNG. Chromium rasterizes rather than an SVG library
 * because the card sets its text in the brand's web fonts, which this page
 * loads from Google Fonts with the same stylesheet URL src/lib/brand-fonts.ts
 * uses. The run fails if any face did not load, so a network hiccup cannot
 * quietly commit a card set in a fallback serif.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const svgPath = path.join(here, "og-image.svg");
const outPath = path.resolve(here, "../public/og-image.png");

const WIDTH = 1200;
const HEIGHT = 630;
const FONT_CSS =
  "https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,600;0,9..144,700;1,9..144,500&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap";
// Every face the SVG's <style> asks for.
const REQUIRED_FACES = [
  '600 44px "Fraunces"',
  '600 100px "Fraunces"',
  'italic 500 100px "Fraunces"',
  '400 30px "Inter"',
  '500 20px "JetBrains Mono"',
];

const svg = await readFile(svgPath, "utf-8");
const html = `<!doctype html>
<html><head>
<link rel="stylesheet" href="${FONT_CSS}">
<style>html,body{margin:0;padding:0}svg{display:block}</style>
</head><body>${svg}</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });
  await page.setContent(html, { waitUntil: "networkidle" });
  const missing = await page.evaluate(async (faces) => {
    // `load` resolves to the faces it loaded for the descriptor. Empty means
    // the stylesheet declared none, which `document.fonts.check` would
    // misreport as usable.
    const loaded = await Promise.all(
      faces.map((f) => document.fonts.load(f).catch(() => [])),
    );
    await document.fonts.ready;
    return faces.filter((_, i) => loaded[i].length === 0);
  }, REQUIRED_FACES);
  if (missing.length > 0) {
    throw new Error(`fonts did not load: ${missing.join(", ")}`);
  }
  await page.locator("svg").first().screenshot({ path: outPath, type: "png" });
} finally {
  await browser.close();
}

const { size } = await stat(outPath);
console.log(`wrote ${path.relative(process.cwd(), outPath)} (${Math.round(size / 1024)} KB)`);
