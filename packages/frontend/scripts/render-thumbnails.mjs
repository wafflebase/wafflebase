/**
 * Render template gallery thumbnails offline, from the seed catalogue
 * (docs/design/template-catalog-scaling.md §3).
 *
 *   pnpm backend template:dump --out catalog.json
 *   pnpm frontend render:thumbnails catalog.json --out thumbs/
 *   pnpm backend sync:templates --author <userId> --thumbnails thumbs/
 *
 * Each seed is painted by the same model-driven renderer its editor registers
 * as a thumbnail source and encoded by `encodeThumbnail`, so the output is the
 * 1280 px WebP the Share dialog would have uploaded. Writes `<slug>.webp` and
 * `manifest.json` (sha256 per file plus the `contentHash` it was rendered
 * from, which `sync:templates` checks).
 *
 * Every non-loopback request is blocked: the browser is a rasterizer holding
 * no session, and a thumbnail must not depend on the network.
 *
 * Covered: every seed kind — doc, slides, note, form, sheet and board. A kind
 * with no renderer would be listed under `skipped`, and `sync:templates` does
 * not publish it rather than publish an icon-only card. A seed that fails to
 * render is listed under `failed` and fails the run.
 *
 * Fonts: web fonts (a deck's or board's theme faces, the catalog's Google
 * families) are served from the committed `scripts/render-fonts/` recording
 * (see `render-harness.mjs`), so they paint as in the editor and never touch
 * the network; a face missing from it fails the run. System faces (the text
 * engine's default Arial, the grid's own font) still come from this machine,
 * so render in the same image every time if thumbnail bytes are to stay
 * stable. The page runs at device-pixel ratio 2, a retina publisher's.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { withRenderPage } from "./render-harness.mjs";

const cwd = process.env.INIT_CWD ?? process.cwd();

function parseArgs(argv) {
  const args = { file: undefined, out: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") args.out = argv[++i];
    else if (!a.startsWith("--")) args.file = a;
    else throw new Error(`unknown option ${a}`);
  }
  if (!args.file || !args.out) {
    throw new Error("usage: render-thumbnails.mjs <catalog.json> --out <dir>");
  }
  return { file: path.resolve(cwd, args.file), out: path.resolve(cwd, args.out) };
}

const EXT = { "image/webp": "webp", "image/png": "png" };

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dump = JSON.parse(await readFile(args.file, "utf8"));
  if (dump?.version !== 1 || !Array.isArray(dump.seeds)) {
    throw new Error(`${args.file} is not a \`template:dump\` catalogue`);
  }
  await mkdir(args.out, { recursive: true });

  const manifest = { version: 1, items: {}, skipped: {}, failed: {} };
  await withRenderPage({ blockExternal: true }, async (page, pass) => {
    for (const seed of dump.seeds) {
      let result;
      try {
        result = await page.evaluate((c) => window.__renderThumbnail(c), seed.content);
      } catch (e) {
        result = { ok: false, unsupported: false, reason: String(e?.message ?? e) };
      }
      if (!result.ok) {
        (result.unsupported ? manifest.skipped : manifest.failed)[seed.slug] =
          result.reason;
        console.error(`${seed.slug}: ${result.unsupported ? "skipped" : "FAILED"} — ${result.reason}`);
        continue;
      }
      const ext = EXT[result.mimeType];
      if (!ext) {
        manifest.failed[seed.slug] = `unexpected encoding ${result.mimeType}`;
        continue;
      }
      const bytes = Buffer.from(result.dataUrl.split(",")[1], "base64");
      const file = `${seed.slug}.${ext}`;
      await writeFile(path.join(args.out, file), bytes);
      manifest.items[seed.slug] = {
        file,
        mimeType: result.mimeType,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        contentHash: seed.contentHash,
      };
      console.log(path.join(args.out, file));
    }
    // A failed seed may not have requested all its fonts; a record pass must
    // not save (and prune) the font fixtures from a partial run.
    for (const slug of Object.keys(manifest.failed)) pass.markIncomplete(slug);
  });

  await writeFile(
    path.join(args.out, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  const n = (o) => Object.keys(o).length;
  console.log(
    `${n(manifest.items)} rendered, ${n(manifest.skipped)} skipped, ${n(manifest.failed)} failed`,
  );
  if (n(manifest.failed) > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
