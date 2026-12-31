#!/usr/bin/env node
/**
 * Review kit for the template-author skill: everything between "the seed
 * passes its gates" and "the reviewer subagent gets its inputs", plus the PR
 * contact sheets. No backend, Yorkie or login — it drives the offline
 * commands the catalogue already has.
 *
 *   node .claude/skills/template-author/scripts/review-kit.mjs prepare <slug...>
 *   node .claude/skills/template-author/scripts/review-kit.mjs pairs   <slug...>
 *   node .claude/skills/template-author/scripts/review-kit.mjs contact <slug...>
 *
 * All three take `--dir <dir>` (default `out/template-review`, gitignored).
 *
 * prepare  Dumps the WHOLE catalogue (`pnpm backend template:dump`), renders
 *          every cover (`pnpm frontend render:thumbnails`), then per named
 *          slug writes `<dir>/<slug>/`: `cover.webp`, `slide-N.png` for a
 *          slides deck (`pnpm frontend render:slides`), `listing.json` (the
 *          seed minus its content) and `brief.json` (slides only). Those files
 *          — never the TS source — are the reviewer's inputs.
 * pairs    64-bit dHash of each named slug's cover against every other cover
 *          of the same kind in `<dir>/thumbs/`; a Hamming distance <= 6 is a
 *          pair. For two slides decks that both have pages in `<dir>`, a mean
 *          page distance <= 10 is also a pair. Writes `<dir>/<slug>/pairs.json`
 *          and prints them; pairs go to the reviewer for the near-duplicate
 *          (R10) judgement — a pair is not itself a rejection.
 * contact  One PNG per slug in `<dir>/contact/`: title, category, tags and
 *          description over the cover and up to eight pages, for the PR body.
 *          Publish them with
 *          `node packages/frontend/scripts/capture-before-after.mjs publish
 *          --pr <n> --dir <dir>/contact`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const frontendRequire = createRequire(path.join(repoRoot, "packages/frontend/package.json"));

const COVER_MAX = 6;
const PAGE_MEAN_MAX = 10;

function parseArgs(argv) {
  const args = { dir: path.join(repoRoot, "out/template-review"), slugs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dir") args.dir = path.resolve(argv[++i]);
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else args.slugs.push(a);
  }
  if (args.slugs.length === 0) throw new Error("name at least one slug");
  return args;
}

function run(cmd, cmdArgs, cwd = repoRoot) {
  execFileSync(cmd, cmdArgs, { cwd, stdio: ["ignore", "inherit", "inherit"] });
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function pagesOf(dir, slug) {
  const d = path.join(dir, slug);
  if (!fs.existsSync(d)) return [];
  return fs
    .readdirSync(d)
    .filter((f) => /^slide-\d+\.png$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
    .map((f) => path.join(d, f));
}

function prepare({ dir, slugs }) {
  fs.mkdirSync(dir, { recursive: true });
  const catalog = path.join(dir, "catalog.json");
  const thumbs = path.join(dir, "thumbs");
  run("pnpm", ["backend", "template:dump", "--no-forms", "--out", catalog]);
  const dump = readJson(catalog);
  const bySlug = new Map(dump.seeds.map((s) => [s.slug, s]));
  const unknown = slugs.filter((s) => !bySlug.has(s));
  if (unknown.length) throw new Error(`not in the catalogue: ${unknown.join(", ")}`);
  run("pnpm", ["frontend", "render:thumbnails", catalog, "--out", thumbs]);

  // Listing metadata and brief straight from the catalogue modules, so the
  // reviewer reads exactly what ships rather than the author's paraphrase.
  // Everything but `content` is listing metadata, whatever fields it grows.
  const meta = path.join(dir, "meta.json");
  const code = `
    const { TEMPLATE_CATALOG } = require('./src/template/seed/catalog');
    const { getTemplateBrief } = require('./src/template/seed/catalog/briefs');
    const slugs = ${JSON.stringify(slugs)};
    const out = {};
    for (const slug of slugs) {
      const { content, ...listing } = TEMPLATE_CATALOG.find((s) => s.slug === slug);
      const locale = listing.locale ?? (slug.endsWith('.ko') ? 'ko' : 'en');
      out[slug] = { listing: { ...listing, locale, kind: content.kind }, brief: getTemplateBrief(slug) ?? null };
    }
    require('node:fs').writeFileSync(${JSON.stringify(meta)}, JSON.stringify(out));
  `;
  run("pnpm", ["exec", "tsx", "-e", code], path.join(repoRoot, "packages/backend"));
  const metaBySlug = readJson(meta);

  const manifest = readJson(path.join(thumbs, "manifest.json"));
  for (const slug of slugs) {
    const out = path.join(dir, slug);
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    const item = manifest.items[slug];
    if (!item) throw new Error(`${slug}: no cover rendered (see ${thumbs}/manifest.json)`);
    fs.copyFileSync(path.join(thumbs, item.file), path.join(out, `cover${path.extname(item.file)}`));
    const { listing, brief } = metaBySlug[slug];
    fs.writeFileSync(path.join(out, "listing.json"), `${JSON.stringify(listing, null, 2)}\n`);
    if (brief) fs.writeFileSync(path.join(out, "brief.json"), `${JSON.stringify(brief, null, 2)}\n`);
    const seed = bySlug.get(slug);
    if (seed.type === "slides") {
      const deck = path.join(dir, `${slug}.deck.json`);
      fs.writeFileSync(deck, JSON.stringify(seed.content.document));
      // render:slides resolves paths against packages/frontend: pass absolutes.
      run("pnpm", ["frontend", "render:slides", deck, "--out", out]);
    }
    console.log(`ready: ${out}`);
  }
}

async function withPage(fn) {
  const { chromium } = frontendRequire("playwright");
  const browser = await chromium.launch();
  try {
    return await fn(await browser.newPage({ deviceScaleFactor: 1 }));
  } finally {
    await browser.close();
  }
}

const dataUrl = (file) => {
  const mime = file.endsWith(".webp") ? "image/webp" : "image/png";
  return `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;
};

/** 64-bit difference hash per image, as 16 hex chars, computed in Chromium. */
async function dhashAll(page, files) {
  const urls = files.map(dataUrl);
  return page.evaluate(async (list) => {
    const out = [];
    for (const src of list) {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = 9;
      c.height = 8;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, 9, 8);
      const px = ctx.getImageData(0, 0, 9, 8).data;
      const lum = (x, y) => {
        const i = (y * 9 + x) * 4;
        return 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      };
      let bits = "";
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += lum(x, y) > lum(x + 1, y) ? "1" : "0";
      out.push(BigInt(`0b${bits}`).toString(16).padStart(16, "0"));
    }
    return out;
  }, urls);
}

function hamming(a, b) {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

async function pairs({ dir, slugs }) {
  const dump = readJson(path.join(dir, "catalog.json"));
  const manifest = readJson(path.join(dir, "thumbs/manifest.json"));
  const type = new Map(dump.seeds.map((s) => [s.slug, s.type]));
  const covered = Object.keys(manifest.items);
  const withPages = covered.filter((s) => pagesOf(dir, s).length > 0);

  await withPage(async (page) => {
    const coverHash = new Map();
    const hashes = await dhashAll(
      page,
      covered.map((s) => path.join(dir, "thumbs", manifest.items[s].file)),
    );
    covered.forEach((s, i) => coverHash.set(s, hashes[i]));
    const pageHash = new Map();
    for (const s of withPages) pageHash.set(s, await dhashAll(page, pagesOf(dir, s)));

    for (const slug of slugs) {
      if (!coverHash.has(slug)) throw new Error(`${slug}: no cover; run prepare first`);
      const found = [];
      let nearest = null;
      for (const other of covered) {
        if (other === slug || type.get(other) !== type.get(slug)) continue;
        const cover = hamming(coverHash.get(slug), coverHash.get(other));
        if (!nearest || cover < nearest.cover) nearest = { other, cover };
        let pageMean = null;
        if (pageHash.has(slug) && pageHash.has(other)) {
          const a = pageHash.get(slug);
          const b = pageHash.get(other);
          const n = Math.min(a.length, b.length);
          let sum = 0;
          for (let i = 0; i < n; i++) sum += hamming(a[i], b[i]);
          pageMean = sum / n;
        }
        if (cover <= COVER_MAX || (pageMean !== null && pageMean <= PAGE_MEAN_MAX)) {
          found.push({ other, cover, pageMean });
        }
      }
      found.sort((x, y) => x.cover - y.cover);
      fs.mkdirSync(path.join(dir, slug), { recursive: true });
      fs.writeFileSync(path.join(dir, slug, "pairs.json"), `${JSON.stringify(found, null, 2)}\n`);
      const near = nearest ? ` (nearest cover: ${nearest.other} at ${nearest.cover})` : "";
      console.log(`${slug}: ${found.length ? JSON.stringify(found) : `no perceptual pairs${near}`}`);
    }
  });
}

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

async function contact({ dir, slugs }) {
  const outDir = path.join(dir, "contact");
  fs.mkdirSync(outDir, { recursive: true });
  await withPage(async (page) => {
    await page.setViewportSize({ width: 1240, height: 100 });
    for (const [index, slug] of slugs.entries()) {
      const d = path.join(dir, slug);
      const listingFile = path.join(d, "listing.json");
      if (!fs.existsSync(listingFile)) throw new Error(`${slug}: run prepare first`);
      const listing = readJson(listingFile);
      const cover = fs.readdirSync(d).find((f) => f.startsWith("cover."));
      if (!cover) throw new Error(`${slug}: no cover in ${d}; run prepare first`);
      const pages = pagesOf(dir, slug).slice(0, 8);
      const tile = (file, label) => `
        <figure style="margin:0">
          <img src="${dataUrl(file)}" style="width:100%;display:block;border:1px solid #d4d4d8;background:#fff">
          <figcaption style="font:500 12px system-ui;color:#71717a;padding-top:4px">${esc(label)}</figcaption>
        </figure>`;
      await page.setContent(`
        <body style="margin:0;background:#f4f4f5;font:14px system-ui;color:#18181b">
          <div style="padding:16px">
            <div style="font:700 20px system-ui">${esc(listing.title)}</div>
            <div style="color:#52525b;margin:4px 0">${esc(listing.kind)} · ${esc(listing.category)} · ${esc((listing.tags ?? []).join(", "))}${listing.locale ? ` · ${esc(listing.locale)}` : ""}</div>
            <div style="margin:0 0 12px;max-width:1100px">${esc(listing.description)}</div>
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px">
              ${tile(path.join(d, cover), "Gallery card")}
              ${pages.map((p, i) => tile(p, `Slide ${i + 1}`)).join("")}
            </div>
          </div>
        </body>`);
      const out = path.join(outDir, `${String(index + 1).padStart(2, "0")}-${slug.replace(/\./g, "-")}.png`);
      await page.screenshot({ path: out, fullPage: true });
      fs.writeFileSync(`${out}.title`, listing.title);
      console.log(out);
    }
  });
}

const [command, ...rest] = process.argv.slice(2);
const commands = { prepare, pairs, contact };
if (!commands[command]) {
  console.error("usage: review-kit.mjs <prepare|pairs|contact> [--dir <dir>] <slug...>");
  process.exit(2);
}
Promise.resolve()
  .then(() => commands[command](parseArgs(rest)))
  .catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
