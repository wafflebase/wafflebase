/**
 * Compare imported DOCX files with the PDFs Word makes of them, page by page.
 *
 *   pnpm frontend compare:docx <corpus-dir> --out <dir> [--doc id,id] [--page N] [--jobs N]
 *
 * The corpus holds `docx/<id>.docx` plus `word/<id>.pdf` (Word's own PDF
 * export of that file); a document without a PDF is skipped and counted. Each
 * document goes through the product's own importer, layout and page renderer
 * in headless Chromium. Needs `pdftoppm` (poppler). The run writes, per page,
 * `<id>/page-N.png` (Word | ours, difference below) and one `scores.json`:
 *
 * - `score`: percentage of the page that differs. Pages are mostly blank, so
 *   it stays low even when every line is misplaced.
 * - `inkScore`: differing cells as a percentage of the cells either side
 *   painted. This is the one to read for text. Antialiasing alone reaches
 *   about 9% on text up to 1 pt off; wrong line heights give 50% and more.
 * - `pages`: page counts. After a page break in another place, every later
 *   page differs; look at the first bad page.
 * - `missingFonts`: fonts this machine lacks. We paint a substitute, so part
 *   of that document's difference is the font.
 *
 * Corpora are usually third-party files: keep them out of the repository and
 * port what they reveal to small synthetic fixtures.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { withRenderPage } from "./render-harness.mjs";

const run = promisify(execFile);
const USAGE =
  "usage: compare-docx.mjs <corpus-dir> --out <dir> [--doc id,id] [--page N] [--jobs N]";

function positive(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(USAGE);
  return n;
}

function parseArgs(argv) {
  const args = { corpus: undefined, out: undefined, docs: undefined, page: undefined, jobs: 4 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") args.out = argv[++i];
    else if (a === "--doc") args.docs = argv[++i].split(",");
    else if (a === "--page") args.page = positive(argv[++i]);
    else if (a === "--jobs") args.jobs = positive(argv[++i]);
    else if (!a.startsWith("--") && !args.corpus) args.corpus = a;
    else throw new Error(USAGE);
  }
  if (!args.corpus || !args.out) throw new Error(USAGE);
  return args;
}

/** Ids of the files in `dir` with extension `ext`. */
async function idsIn(dir, ext) {
  const names = await readdir(dir);
  return names
    .filter((f) => f.endsWith(ext) && !f.startsWith("~$") && !f.startsWith("."))
    .map((f) => f.slice(0, -ext.length))
    .sort();
}

/** Rasterize `pdf` at 144 dpi into `dir`; page images in page order. */
async function rasterize(pdf, dir) {
  await mkdir(dir, { recursive: true });
  try {
    await run("pdftoppm", ["-png", "-r", "144", pdf, path.join(dir, "p")]);
  } catch (e) {
    if (e.code === "ENOENT") throw new Error("pdftoppm not found; install poppler", { cause: e });
    throw e;
  }
  const number = (f) => Number(/(\d+)\.png$/.exec(f)[1]);
  return (await readdir(dir)).sort((a, b) => number(a) - number(b));
}

const mean = (v) => Number((v.reduce((a, b) => a + b, 0) / v.length).toFixed(2));

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const corpus = path.resolve(args.corpus);
  const out = path.resolve(args.out);
  const withPdf = new Set(await idsIn(path.join(corpus, "word"), ".pdf"));
  const wanted = args.docs ?? (await idsIn(path.join(corpus, "docx"), ".docx"));
  const docs = wanted.filter((id) => withPdf.has(id));
  if (docs.length < wanted.length) {
    console.log(`skipped ${wanted.length - docs.length} document(s) without word/<id>.pdf`);
  }
  if (docs.length === 0) throw new Error("nothing to compare");

  const scores = Object.create(null); // keyed by file name
  const refs = await mkdtemp(path.join(tmpdir(), "compare-docx-"));
  try {
    await withRenderPage({}, async (first) => {
      const queue = [...docs];

      const compare = async (page, id) => {
        const images = await rasterize(path.join(corpus, "word", `${id}.pdf`), path.join(refs, id));
        const info = await page.evaluate((d) => window.__openDocx(`/__docx/${encodeURIComponent(d)}`), id);
        await mkdir(path.join(out, id), { recursive: true });
        const pages = {};
        for (let i = 0; i < Math.max(info.pages, images.length); i++) {
          if (args.page !== undefined && args.page !== i + 1) continue;
          const { score, inkScore, dataUrl } = await page.evaluate(
            ([index, ref]) => window.__compareDocxPage(index, ref),
            [i, images[i] ? `/__word/${encodeURIComponent(id)}/${images[i]}` : null],
          );
          pages[i + 1] = { score, inkScore };
          await writeFile(
            path.join(out, id, `page-${i + 1}.png`),
            Buffer.from(dataUrl.split(",")[1], "base64"),
          );
        }
        const all = Object.values(pages);
        if (all.length === 0) throw new Error(`has no page ${args.page}`);
        scores[id] = {
          pages: { ours: info.pages, word: images.length },
          score: mean(all.map((p) => p.score)),
          inkScore: mean(all.map((p) => p.inkScore)),
          missingFonts: info.missingFonts,
          imagesSkipped: info.imagesSkipped,
          byPage: pages,
        };
        console.log(
          `${id.padEnd(18)} pages ${info.pages}/${images.length}  ` +
            `score ${scores[id].score}%  ink ${scores[id].inkScore}%`,
        );
      };

      const worker = async (page) => {
        const serve = (prefix, dir, ext) =>
          page.route(`**${prefix}**`, async (route) => {
            const { pathname } = new URL(route.request().url());
            const file = path.join(dir, decodeURIComponent(pathname.slice(prefix.length)) + ext);
            if (!file.startsWith(dir + path.sep)) return route.abort();
            await route.fulfill({ body: await readFile(file) });
          });
        await serve("/__docx/", path.join(corpus, "docx"), ".docx");
        await serve("/__word/", refs, "");
        for (let id = queue.shift(); id; id = queue.shift()) {
          try {
            await compare(page, id);
          } catch (e) {
            console.error(`${id}: ${e.message}`);
            process.exitCode = 1;
          }
          await rm(path.join(refs, id), { recursive: true, force: true });
        }
      };

      const pages = [first];
      while (pages.length < Math.min(args.jobs, docs.length)) {
        const p = await first.context().newPage();
        await p.goto(first.url());
        pages.push(p);
      }
      await Promise.all(
        pages.map(async (p) => {
          await p.waitForFunction(() => typeof window.__openDocx === "function");
          await worker(p);
        }),
      );
    });
  } finally {
    await rm(refs, { recursive: true, force: true });
  }

  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "scores.json"), JSON.stringify(scores, null, 1));
  const done = Object.values(scores);
  if (done.length === 0) throw new Error("no document could be compared");
  const samePages = done.filter((d) => d.pages.ours === d.pages.word).length;
  console.log(
    `TOTAL ${done.length} documents, mean score ${mean(done.map((d) => d.score))}%, ` +
      `mean ink ${mean(done.map((d) => d.inkScore))}%, same page count ${samePages}`,
  );
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
