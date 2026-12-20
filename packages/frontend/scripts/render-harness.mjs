/**
 * The offline render harness shared by `render:slides` and
 * `render:thumbnails`: a Vite dev server serving the frontend's own
 * renderers on loopback, and a headless Chromium page that loads
 * `render-slides.html`. No backend, no Yorkie, no login — the browser holds
 * no session and is used only as a rasterizer.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "playwright";
import { loadGoogleFontCache } from "./google-font-cache.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

/**
 * Recorded Google Fonts responses the blocked page is served instead of the
 * network (`google-font-cache.mjs`, the visual lane's cache, in a directory
 * of its own because a record pass prunes whatever it did not fetch).
 *
 * The renderers load web fonts the way the editor does — a deck's or board's
 * theme face (Inter, …) through the catalog's `fonts.googleapis.com` link —
 * and with that request blocked every board and deck card painted in the
 * fallback sans. Served from these committed bytes, a card paints in the face
 * the editor shows, and the same bytes every run keep it byte-stable.
 *
 * A request the fixtures do not hold fails the run, by URL. Refresh with
 * `RECORD_RENDER_FONTS=true pnpm frontend render:thumbnails …` (network on),
 * then commit the directory. The `css2` response varies by User-Agent, so
 * record with the Playwright Chromium that replays it.
 */
const RENDER_FONT_DIR = path.resolve(__dirname, "render-fonts");

/**
 * Device-pixel ratio of the render page: a retina publisher's, the one the
 * Share-dialog capture is tuned for. Only DPR-aware sources read it (the
 * sheet grid paints at it and frames to the 1280 px card through it); slides,
 * board, note and form sources draw at fixed sizes.
 */
const RENDER_DPR = 2;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** `data:`/`blob:` and loopback only; everything else is refused. */
export function isLoopbackRequest(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "data:" || parsed.protocol === "blob:") return true;
  return (
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    LOOPBACK.has(parsed.hostname)
  );
}

/**
 * Run `fn(page)` against a page whose `window.__renderSlide` /
 * `window.__renderThumbnail` hooks are installed.
 *
 * `blockExternal` aborts every request that is not loopback, so a rendered
 * artifact can only depend on what this checkout serves (an image URL in a
 * deck) and nothing reaches the network. Google Fonts requests are answered
 * from {@link RENDER_FONT_DIR} instead; one it does not hold fails the run.
 *
 * `fn` also gets `pass.markIncomplete(reason)`: call it when some unit of
 * work (a seed) did not render. A record pass so marked does not save — see
 * {@link settleFontCache}. Replay ignores it.
 */
export async function withRenderPage({ blockExternal = false } = {}, fn) {
  const record = process.env.RECORD_RENDER_FONTS === "true";
  const fontCache = blockExternal
    ? await loadGoogleFontCache({ dir: RENDER_FONT_DIR, record })
    : null;
  const server = await createServer({
    root: frontendRoot,
    configFile: path.resolve(frontendRoot, "vite.config.ts"),
    // No HMR and no file watcher: an edit to any source the page imports
    // (another checkout task, an editor save) would otherwise full-reload
    // the page mid-run and fail every seed after it.
    server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false, watch: null },
    logLevel: "error",
  });
  await server.listen();
  const { port } = server.httpServer.address();
  const browser = await chromium.launch();
  let result;
  const incomplete = [];
  const pass = { markIncomplete: (reason) => incomplete.push(reason) };
  try {
    const context = await browser.newContext({ deviceScaleFactor: RENDER_DPR });
    const page = await context.newPage();
    page.on("pageerror", (e) => console.error(`[page] ${e.message}`));
    if (blockExternal) {
      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (isLoopbackRequest(url)) return route.continue();
        console.error(`[blocked] ${url}`);
        return route.abort("blockedbyclient");
      });
      // Registered last, so it runs first: Playwright tries routes in reverse
      // order of registration, and only the font hosts match this one.
      await fontCache.install(page);
    }
    await page.goto(`http://127.0.0.1:${port}/scripts/render-slides.html`);
    await page.waitForFunction(
      () =>
        typeof window.__renderSlide === "function" &&
        typeof window.__renderThumbnail === "function",
      null,
      { timeout: 60_000 },
    );
    result = await fn(page, pass);
  } finally {
    await browser.close();
    await server.close();
  }
  if (fontCache) await settleFontCache(fontCache, record, incomplete);
  return result;
}

/** Save a record pass, or fail a replay that asked for a font it lacks. */
async function settleFontCache(fontCache, record, incomplete) {
  const rel = path.relative(process.cwd(), RENDER_FONT_DIR);
  if (record) {
    if (fontCache.recordFailures.length > 0) {
      const lines = fontCache.recordFailures.map((f) => `  ${f.url} (${f.reason})`);
      throw new Error(`font record failed; ${rel} left as it was:\n${lines.join("\n")}`);
    }
    // `save()` prunes every entry this pass did not request. A seed that
    // failed partway never asked for all its fonts, so saving would drop
    // them from the committed fixtures and break the next replay. Keep the
    // directory as it was; the caller reports the failures and exits non-zero.
    if (incomplete.length > 0) {
      console.error(
        `font record skipped; ${rel} left as it was — ${incomplete.length} ` +
          `item(s) failed to render (${incomplete.join(", ")}); fix and re-record`,
      );
      return;
    }
    await fontCache.save();
    console.error(`recorded ${fontCache.recorded} font response(s) into ${rel}; commit it`);
    return;
  }
  if (fontCache.misses.length > 0) {
    const lines = fontCache.misses.map((url) => `  ${url}`);
    throw new Error(
      `web font(s) not in ${rel} — cards would paint in a fallback face:\n` +
        `${lines.join("\n")}\n` +
        "re-record with RECORD_RENDER_FONTS=true (network on) and commit it",
    );
  }
}
