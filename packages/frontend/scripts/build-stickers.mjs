/**
 * Write the board stickers listed in src/app/board/stickers/catalog.ts to
 * public/stickers/trazo/, and their sizes back into the catalogue.
 *
 *   npm pack trazo-stickers@0.8.0   # then unpack it, outside the repo
 *   node scripts/build-stickers.mjs <unpacked package dir>
 *
 * Run it by hand after adding a sticker and commit the result. Boards store
 * these files' URLs, so it never deletes or renames one. Each drawing gets a
 * white die-cut border, and a faint shadow so that border shows on a white
 * board. The package is read
 * as text and none of its code runs. Chromium measures the artwork so each
 * file is trimmed to it; set PLAYWRIGHT_CHANNEL=chrome to use installed Chrome.
 */
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const LONGEST_SIDE = 512;
// Fractions of the drawing's longer side, so every sticker's border matches.
const BORDER = 0.05;
const SHADOW = 0.008;
// Room for antialiasing at the edge, in source units (the art is 256 wide).
const PADDING = 1;

const packageDir = process.argv[2];
if (!packageDir) throw new Error("usage: build-stickers.mjs <unpacked trazo-stickers dir>");

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, "../public/stickers/trazo");
const catalogPath = path.resolve(here, "../src/app/board/stickers/catalog.ts");

/** Sticker id → colour layers, from the package's `export const xDef = {…}`. */
async function readArtwork() {
  const dir = path.join(packageDir, "dist/catalog");
  const artwork = new Map();
  for (const file of (await readdir(dir)).filter((name) => name.endsWith(".js"))) {
    const source = await readFile(path.join(dir, file), "utf8");
    // Some definitions name a shared path constant instead of inlining it.
    const constants = new Map(
      [...source.matchAll(/const (\w+) = "([^"]*)"/g)].map((m) => [m[1], m[2]]),
    );
    for (const block of source.split(/export const \w+Def = /).slice(1)) {
      const id = block.match(/\bid: "([^"]*)"/)?.[1];
      const layers = [...block.slice(block.indexOf("layers:")).matchAll(/\{([^{}]*)\}/g)].map(
        ([, body]) => {
          const d = body.match(/\bd"?: *(?:"([^"]*)"|(\w+))/);
          return { d: d?.[1] ?? constants.get(d?.[2]), fill: body.match(/\bfill"?: *"([^"]*)"/)?.[1] };
        },
      );
      artwork.set(id, layers);
    }
  }
  return artwork;
}

/** The values go into markup unescaped, so accept only path data and hex colours. */
function assertPlain(id, layers) {
  const ok =
    /^[a-z0-9-]+$/.test(id) &&
    layers?.length > 0 &&
    layers.every(
      ({ d, fill }) =>
        /^[MLHVCSQTAZ\d\s.,-]+$/i.test(d ?? "") && /^#[\da-f]{6}$/i.test(fill ?? ""),
    );
  if (!ok) throw new Error(`${id}: missing from the package, or not plain paths`);
}

const artwork = await readArtwork();
let catalog = await readFile(catalogPath, "utf8");
const ids = [...catalog.matchAll(/\{ id: "([^"]+)"/g)].map((m) => m[1]);

await mkdir(outDir, { recursive: true });
await copyFile(path.join(packageDir, "LICENSE"), path.join(outDir, "LICENSE"));

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
try {
  const page = await browser.newPage();
  for (const id of ids) {
    const layers = artwork.get(id);
    assertPlain(id, layers);
    const paths = layers
      .map(({ d, fill }) => `<path fill="${fill}" d="${d}"/>`)
      .join("");
    const group = `<g fill-rule="evenodd">${paths}</g>`;
    await page.setContent(`<svg xmlns="http://www.w3.org/2000/svg">${group}</svg>`);
    const box = await page.evaluate(() => {
      const { x, y, width, height } = document.querySelector("g").getBBox();
      return { x, y, width, height };
    });
    const longer = Math.max(box.width, box.height);
    const border = longer * BORDER;
    const shadow = longer * SHADOW;
    // The shadow is a slightly wider outline, moved down by its own width.
    const edge = border + shadow + PADDING;
    const x = Math.floor(box.x - edge);
    const y = Math.floor(box.y - edge);
    const width = Math.ceil(box.x + box.width + edge) - x;
    const height = Math.ceil(box.y + box.height + edge + shadow) - y;
    const outline = (attrs, reach) =>
      `<use href="#a" ${attrs} stroke-width="${(reach * 2).toFixed(1)}" stroke-linejoin="round"/>`;
    const scale = LONGEST_SIDE / Math.max(width, height);
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);
    await writeFile(
      path.join(outDir, `${id}.svg`),
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${width} ${height}">` +
        outline(`y="${shadow.toFixed(1)}" opacity=".28" stroke="#000"`, border + shadow) +
        outline('stroke="#fff"', border) +
        `${group.replace("<g ", '<g id="a" ')}</svg>\n`,
    );
    const size = new RegExp(`(\\{ id: "${id}",.*) w: \\d+, h: \\d+ \\}`);
    if (!size.test(catalog)) throw new Error(`${id}: end its catalogue entry with "w: 0, h: 0 }"`);
    catalog = catalog.replace(size, `$1 w: ${w}, h: ${h} }`);
  }
} finally {
  await browser.close();
}
await writeFile(catalogPath, catalog);
console.log(`${ids.length} stickers written to ${outDir}`);
