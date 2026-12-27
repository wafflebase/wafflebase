/**
 * Compare imported PPTX decks with reference page images, slide by slide.
 *
 *   pnpm frontend compare:pptx <corpus-dir> --out <dir> [--deck id,id] [--slide N] [--jobs N]
 *
 * The corpus holds `decks/<id>/deck.pptx` plus `decks/<id>/powerpoint/*.png`
 * (one page image per slide, e.g. a PowerPoint PDF export rasterized with
 * `pdftoppm -png -scale-to-x 1920`). Each deck goes through the product's own
 * `importPptx` and slide renderer in headless Chromium. The run writes, per
 * slide, `<id>/slide-N.png` (reference | ours | difference) and one
 * `scores.json`; a score is the percentage of the slide that differs.
 *
 * A deck without a `powerpoint/` directory is only painted: its slides go to
 * contact sheets, `<id>/sheet-N.png`, for a look by eye.
 *
 * Corpora are usually third-party decks: keep them out of the repository and
 * port what they reveal to small synthetic fixtures.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { withRenderPage } from "./render-harness.mjs";

/** Slides on one contact sheet: three columns stay readable. */
const SHEET_SLIDES = 12;

function parseArgs(argv) {
  const args = { corpus: undefined, out: undefined, decks: undefined, slide: undefined, jobs: 4 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") args.out = argv[++i];
    else if (a === "--deck") args.decks = argv[++i].split(",");
    else if (a === "--slide") args.slide = Number(argv[++i]);
    else if (a === "--jobs") args.jobs = Number(argv[++i]);
    else if (!a.startsWith("--")) args.corpus = a;
  }
  if (!args.corpus || !args.out) {
    throw new Error(
      "usage: compare-pptx.mjs <corpus-dir> --out <dir> [--deck id,id] [--slide N] [--jobs N]",
    );
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const corpus = path.resolve(args.corpus);
  const out = path.resolve(args.out);
  const decks = args.decks ?? (await readdir(path.join(corpus, "decks"))).sort();
  const scores = {};
  const painted = {};

  await withRenderPage({}, async (first) => {
    const url = first.url();
    const queue = [...decks];
    const worker = async (page) => {
      await page.route("**/__corpus/**", async (route) => {
        const rel = decodeURIComponent(new URL(route.request().url()).pathname);
        const root = path.join(corpus, "decks") + path.sep;
        const file = path.join(root, rel.slice("/__corpus/".length));
        if (!file.startsWith(root)) return route.abort();
        await route.fulfill({ body: await readFile(file) });
      });
      for (let id = queue.shift(); id; id = queue.shift()) {
        const refDir = path.join(corpus, "decks", id, "powerpoint");
        const refs = existsSync(refDir)
          ? (await readdir(refDir)).filter((f) => f.endsWith(".png")).sort()
          : null;
        await mkdir(path.join(out, id), { recursive: true });
        try {
          const info = await page.evaluate((d) => window.__openPptx(`/__corpus/${d}/deck.pptx`), id);
          if (!refs) {
            const failed = [];
            for (let from = 0; from < info.slides; from += SHEET_SLIDES) {
              const sheet = await page.evaluate(
                ([a, b]) => window.__paintPptxSheet(a, b),
                [from, Math.min(info.slides, from + SHEET_SLIDES)],
              );
              failed.push(...sheet.failed);
              await writeFile(
                path.join(out, id, `sheet-${from / SHEET_SLIDES + 1}.png`),
                Buffer.from(sheet.dataUrl.split(",")[1], "base64"),
              );
            }
            painted[id] = { slides: info.slides, failed, notices: info.notices };
            console.log(`${id.padEnd(22)} painted ${info.slides}, failed ${failed.length}`);
            if (failed.length > 0) process.exitCode = 1;
            continue;
          }
          const slides = {};
          for (let i = 0; i < info.slides; i++) {
            if (args.slide !== undefined && args.slide !== i + 1) continue;
            const r = await page.evaluate(
              ([d, idx, ref]) => window.__comparePptxSlide(idx, `/__corpus/${d}/powerpoint/${ref}`),
              [id, i, refs[i]],
            );
            slides[i + 1] = r.score;
            await writeFile(
              path.join(out, id, `slide-${i + 1}.png`),
              Buffer.from(r.dataUrl.split(",")[1], "base64"),
            );
          }
          const v = Object.values(slides);
          const mean = v.reduce((a, b) => a + b, 0) / v.length;
          scores[id] = { mean: Number(mean.toFixed(2)), slides, notices: info.notices };
          console.log(`${id.padEnd(22)} mean ${mean.toFixed(2)}%  worst ${Math.max(...v)}%`);
        } catch (e) {
          if (!refs) painted[id] = { error: e.message };
          console.error(`${id}: ${e.message}`);
          process.exitCode = 1;
        }
      }
    };
    const pages = [first];
    for (let i = 1; i < Math.min(args.jobs, decks.length); i++) {
      const p = await first.context().newPage();
      await p.goto(url);
      await p.waitForFunction(() => typeof window.__openPptx === "function");
      pages.push(p);
    }
    await Promise.all(pages.map(worker));
  });
  await writeFile(path.join(out, "scores.json"), JSON.stringify(scores, null, 1));
  if (Object.keys(painted).length > 0) {
    await writeFile(path.join(out, "painted.json"), JSON.stringify(painted, null, 1));
  }
  const all = Object.values(scores).flatMap((d) => Object.values(d.slides));
  if (all.length === 0) return;
  console.log(`TOTAL ${all.length} slides, mean ${(all.reduce((a, b) => a + b, 0) / all.length).toFixed(2)}%`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
