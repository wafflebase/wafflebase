import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "fs";
import { createRequire } from "module";
import path from "path";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { loadEnv, type Plugin, type Connect } from "vite";
import { defineConfig } from "vitest/config";
import { serviceWorker } from "./service-worker/plugin";
import { sameOrigin } from "./same-origin/plugin";
import { socialCard } from "./social-card/plugin";
import { comparePages } from "./compare-pages/plugin";
import { templatePages } from "./template-pages/plugin";

/** The pinned `emojibase-data` version; see `emojibaseAssets`. */
const emojibaseVersion = (
  JSON.parse(
    readFileSync(
      createRequire(path.join(__dirname, "vite.config.ts")).resolve(
        "emojibase-data/package.json",
      ),
      "utf-8",
    ),
  ) as { version: string }
).version;

const utilShimPath = path.resolve(__dirname, "./src/lib/util-shim.js");
const assertShimPath = path.resolve(__dirname, "./src/lib/assert-shim.cjs");

// Root package.json is the single source of truth for the version
// surfaced on the homepage. Read at config-eval time and inject as a
// build-time constant so the hero eyebrow and demo footer always
// match the shipped package.
const rootPkg = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../package.json"), "utf-8"),
) as { version: string };

/**
 * Whether this build should generate source maps and push them to Sentry.
 *
 * Keyed on `SENTRY_AUTH_TOKEN` alone — NOT on the DSN. The token is the only
 * one of the three values that is a real secret, it exists only where a
 * release is actually being published (CI), and a contributor who has none
 * must get today's build exactly: no `.map` files emitted, no upload
 * attempted, no failure. `SENTRY_ORG`/`SENTRY_PROJECT` default to this repo's
 * own, so CI needs to set only the token.
 *
 * Plain `process.env` reads rather than `loadEnv`: these configure the
 * uploader at build time, they are not `VITE_`-prefixed values destined for
 * the bundle.
 */
const sentryUpload = {
  authToken: process.env.SENTRY_AUTH_TOKEN,
  enabled: Boolean(process.env.SENTRY_AUTH_TOKEN),
  // `||`, not `??`. GitHub Actions passes an unset `vars.*` through as the
  // EMPTY STRING rather than leaving the variable absent, and `??` would let
  // that empty string past and hand the uploader `org: ""`.
  org: process.env.SENTRY_ORG || "wafflebase",
  project: process.env.SENTRY_PROJECT || "wafflebase",
};

/**
 * Replaces the `<!--GA_SNIPPET-->` marker in index.html with the GA4
 * gtag.js bootstrap when `VITE_GA_ID` is set for the current mode.
 * When unset (dev, preview without a configured ID), the marker is
 * stripped so no script tag is emitted and no requests are made.
 */
function gaSnippet(): Plugin {
  let snippet = "";
  return {
    name: "ga-snippet",
    config(_config, { mode }) {
      const env = loadEnv(mode, process.cwd(), "VITE_");
      const id = env.VITE_GA_ID;
      if (!id) return;
      snippet =
        `<script async src="https://www.googletagmanager.com/gtag/js?id=${id}"></script>\n` +
        `    <script>\n` +
        `      window.dataLayer = window.dataLayer || [];\n` +
        `      function gtag(){dataLayer.push(arguments);}\n` +
        `      gtag('js', new Date());\n` +
        `      gtag('config', '${id}', { send_page_view: false });\n` +
        `    </script>`;
    },
    transformIndexHtml(html) {
      return html.replace("<!--GA_SNIPPET-->", snippet);
    },
  };
}

/**
 * Vite plugin that resolves `require("assert")` in antlr4ts to our
 * lightweight ESM shim during dev mode. Without this, antlr4ts loads
 * the CJS assert@2.x polyfill whose CJS-to-ESM interop breaks, making
 * `assert` a non-callable namespace object instead of a function.
 */
function antlr4tsAssertShim(): Plugin {
  return {
    name: "antlr4ts-assert-shim",
    enforce: "pre",
    resolveId(source, importer) {
      // When antlr4ts (or its submodules) tries to resolve "assert",
      // redirect to our shim instead of the assert@2.x CJS polyfill.
      if (source === "assert" && importer && importer.includes("antlr4ts")) {
        return assertShimPath;
      }
    },
  };
}

/**
 * Serves pdf.js's `cmaps/` and `standard_fonts/` assets at stable URLs
 * (`/pdfjs/cmaps/…`, `/pdfjs/standard_fonts/…`) in dev, and copies them into
 * the build output. The PDF viewer passes these as `cMapUrl` /
 * `standardFontDataUrl` to `getDocument()`; without them, CID-keyed fonts
 * (e.g. CJK PDFs) render blank and non-embedded standard fonts fall back
 * incorrectly. Resolved from the installed `pdfjs-dist` so the assets always
 * match the pinned version (no committed binaries).
 */
function pdfjsAssets(): Plugin {
  const require = createRequire(path.join(__dirname, "vite.config.ts"));
  const pdfjsDir = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const mounts: Array<{ prefix: string; dir: string; out: string }> = [
    { prefix: "/pdfjs/cmaps/", dir: path.join(pdfjsDir, "cmaps"), out: "pdfjs/cmaps" },
    {
      prefix: "/pdfjs/standard_fonts/",
      dir: path.join(pdfjsDir, "standard_fonts"),
      out: "pdfjs/standard_fonts",
    },
  ];
  let outDir = path.resolve(__dirname, "dist");
  return {
    name: "pdfjs-assets",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use(((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        const mount = mounts.find((m) => url.startsWith(m.prefix));
        if (!mount) return next();
        const file = path.join(mount.dir, url.slice(mount.prefix.length));
        // Require a regular file strictly inside the mount directory. The
        // trailing path.sep blocks `..` traversal and sibling dirs sharing the
        // prefix (…/cmaps_evil); isFile() rejects directory reads such as the
        // mount root itself, which would otherwise EISDIR the stream and hang
        // the request (an unhandled stream error can also take down the dev
        // server).
        const stat =
          file.startsWith(mount.dir + path.sep) && existsSync(file)
            ? statSync(file)
            : null;
        if (!stat || !stat.isFile()) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Length", String(stat.size));
        const stream = createReadStream(file);
        stream.on("error", () => {
          res.statusCode = 500;
          res.end();
        });
        stream.pipe(res);
      }) as Connect.NextHandleFunction);
    },
    writeBundle() {
      for (const m of mounts) {
        cpSync(m.dir, path.join(outDir, m.out), { recursive: true });
      }
    },
  };
}

/**
 * Self-hosts the emoji picker's dataset (docs/design/chat-reactions.md §
 * The picker): `emojibase-data`'s English `data.json` and `messages.json`
 * at `/emoji/<version>/en/`, the layout the picker library's
 * `emojibaseUrl` expects. Served from the installed package in dev and
 * copied into the build, so the picker makes no third-party request and the
 * files are not JavaScript (outside the chunk gate). The version in the path
 * busts caches on an upgrade, and matches the backend's allowlist pin.
 */
function emojibaseAssets(): Plugin {
  const require = createRequire(path.join(__dirname, "vite.config.ts"));
  const dir = path.join(
    path.dirname(require.resolve("emojibase-data/package.json")),
    "en",
  );
  const files = ["data.json", "messages.json", "shortcodes/iamcal.json"];
  const prefix = `/emoji/${emojibaseVersion}/en/`;
  // `data.json` carries each emoji's iamcal (Slack) names among its tags,
  // so the picker's search finds `tada` and `+1` (chat-reactions.md R3).
  let tagged: string | null = null;
  const contents = (name: string): string | Buffer => {
    if (name !== "data.json") return readFileSync(path.join(dir, name));
    tagged ??= withShortcodeTags(
      readFileSync(path.join(dir, "data.json"), "utf-8"),
      readFileSync(path.join(dir, "shortcodes/iamcal.json"), "utf-8"),
    );
    return tagged;
  };
  let outDir = path.resolve(__dirname, "dist");
  return {
    name: "emojibase-assets",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use(((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        const name = url.startsWith(prefix) ? url.slice(prefix.length) : "";
        if (!files.includes(name)) return next();
        res.setHeader("Content-Type", "application/json");
        res.end(contents(name));
      }) as Connect.NextHandleFunction);
    },
    writeBundle() {
      const out = path.join(outDir, "emoji", emojibaseVersion, "en");
      for (const name of files) {
        mkdirSync(path.dirname(path.join(out, name)), { recursive: true });
        writeFileSync(path.join(out, name), contents(name));
      }
    },
  };
}

/**
 * `emojibase-data`'s `data.json` with each emoji's iamcal names appended to
 * its `tags`, the field the picker searches.
 */
function withShortcodeTags(data: string, iamcal: string): string {
  const names = JSON.parse(iamcal) as Record<string, string | string[]>;
  const entries = JSON.parse(data) as { hexcode: string; tags?: string[] }[];
  for (const entry of entries) {
    const extra = names[entry.hexcode];
    if (extra === undefined) continue;
    const tags = entry.tags ?? [];
    entry.tags = [
      ...tags,
      ...(Array.isArray(extra) ? extra : [extra]).filter((n) => !tags.includes(n)),
    ];
  }
  return JSON.stringify(entries);
}

function manualChunks(id: string): string | undefined {
  const normalizedId = id.replace(/\\/g, "/");

  if (
    normalizedId.includes("node_modules/react") ||
    normalizedId.includes("node_modules/react-dom") ||
    normalizedId.includes("node_modules/scheduler")
  ) {
    return "vendor-react";
  }

  // Split BEFORE the `vendor-ui` catch-all below. `alert-dialog` and
  // `scroll-area` have exactly one consumer in the app — the version-history
  // panel (`ui/alert-dialog.tsx` / `ui/scroll-area.tsx` are imported nowhere
  // else) — which is code-split via `LazyHistoryPanel` (see
  // `history-panel-lazy.tsx`). Left in `vendor-ui` they ship on every route
  // regardless, because `vendor-ui` also holds the Radix primitives the
  // shell uses eagerly (sidebar, dialog, tooltip, toggle), so making the
  // panel lazy moved only the panel's own ~7 kB and none of these bytes.
  // Measured: with the panel lazy but this split absent, `vendor-ui` was
  // byte-identical to the statically-imported build.
  if (
    normalizedId.includes("node_modules/@radix-ui/react-alert-dialog") ||
    normalizedId.includes("node_modules/@radix-ui/react-scroll-area")
  ) {
    return "vendor-ui-history";
  }

  if (
    normalizedId.includes("node_modules/@radix-ui") ||
    normalizedId.includes("node_modules/lucide-react") ||
    normalizedId.includes("node_modules/sonner") ||
    normalizedId.includes("node_modules/vaul")
  ) {
    return "vendor-ui";
  }

  // `@wafflebase/core` (resolved through the workspace symlink to
  // `packages/core/dist/`) and Vite's own `__vitePreload` helper are tiny
  // modules that the entry imports AND every engine imports. With no rule
  // here Rollup parks each one inside whichever engine chunk claims it first,
  // and the entry then has to statically import that engine to reach it:
  // `__vitePreload` landed in `slides-editor-engine`, `seg` (core/url) in
  // `sheet-core`, and `dist/index.html` modulepreloaded the slides, sheet
  // and formula bundles (~1 MB gzip) on every route, the homepage included.
  // Giving them a home in the eager `vendor-app` chunk keeps the entry's
  // static graph free of engines. `verify:frontend:chunks` guards the result
  // with its eager-bytes budget. The core rule takes all of
  // `@wafflebase/core`, which is fine while core is small; an engine-only
  // subpath added later (e.g. `/ooxml`) belongs in its engine's chunk, not
  // here, or it becomes eager on every route.
  //
  // `chat-markdown` is such a subpath: only the lazily loaded chat UI (and,
  // for its mention-token grammar, the lazy comment surfaces) reach it, so
  // it is left to Rollup to place with them (docs/design/chat-markdown.md
  // § Parser).
  if (normalizedId.includes("/packages/core/dist/chat-markdown/")) {
    return undefined;
  }
  if (
    normalizedId.includes("node_modules/@tanstack") ||
    normalizedId.includes("node_modules/react-router") ||
    normalizedId.includes("/packages/core/") ||
    normalizedId.includes("vite/preload-helper")
  ) {
    return "vendor-app";
  }

  if (normalizedId.includes("node_modules/@yorkie-js")) {
    return "vendor-yorkie";
  }

  // JSZip resolves to its self-contained browser build. The editor engines
  // (OOXML import/export) and the documents list's multi-file download both
  // load it lazily; with no rule Rollup parks it in `slides-editor-engine`,
  // so zipping two PDFs would fetch the whole slides editor (~750 kB gzip).
  if (normalizedId.includes("node_modules/jszip/")) {
    return "vendor-jszip";
  }

  // PDF export, which `@wafflebase/docs` and `@wafflebase/slides` import
  // dynamically. Two chunks, because only docs needs fontkit, which is most of
  // `pdf-painter` (named for its override in harness.config.json).
  if (/\/node_modules\/@pdf-lib\/fontkit\/|\/packages\/docs\/src\/export\/pdf-exporter\.ts$/.test(normalizedId)) {
    return "pdf-painter";
  }
  if (
    /\/node_modules\/(pdf-lib|@pdf-lib\/(standard-fonts|upng)|pako)\//.test(normalizedId) ||
    /\/packages\/docs\/src\/export\/pdf-(image-|table-)?painter\.ts$/.test(normalizedId)
  ) {
    return "pdf-engine";
  }

  // Parquet decoding is only reachable from the lazy sheet import surface.
  // Keep its reader and codecs in the existing sheet core chunk instead of
  // emitting one chunk per dynamic import.
  if (
    normalizedId.includes("node_modules/hyparquet") ||
    normalizedId.includes("node_modules/fzstd") ||
    normalizedId.includes("node_modules/hysnappy")
  ) {
    return "sheet-core";
  }

  if (
    normalizedId.includes("node_modules/antlr4ts") ||
    normalizedId.includes("/packages/sheets/antlr/")
  ) {
    return "sheet-formula-parser";
  }

  if (normalizedId.includes("/packages/sheets/src/formula/")) {
    return "sheet-formula-eval";
  }

  if (
    normalizedId.includes("/packages/sheets/src/view/") ||
    normalizedId.includes("/packages/sheets/src/model/") ||
    normalizedId.includes("/packages/sheets/src/store/")
  ) {
    return "sheet-core";
  }

  // The revision-history preview surface (`revision-preview.tsx`) mounts
  // whichever engine a previewed revision needs, so it is a new
  // separately-lazy-loaded importer of two previously more-narrowly-
  // reached engine bundles. An actual before/after build diff (git
  // 76187ca32, before this feature, vs. the commit that added
  // `revision-preview.tsx`; see harness.config.json's
  // `maxChunkCountRevisionPreviewReason` for the numbers) confirms both
  // chunks below appear only after that change — Rollup's exact hoist
  // heuristic is not asserted here beyond that measured fact, since
  // `slides-view.tsx`/`board-view.tsx` and `notes-view.tsx` were already
  // each reachable from more than one lazy route (including
  // `shared-document.tsx`'s share-link mounts) without triggering it:
  //
  // - The slides canvas editor (`@wafflebase/slides` `view/editor/editor.ts`,
  //   which itself pulls in the `@wafflebase/docs` layout engine for
  //   in-slide text rendering) previously shipped duplicated inline inside
  //   the `slides-detail-`/`board-view-` route chunks (both already
  //   1500 kB-overridden). It now hoists into an anonymous shared chunk
  //   named only `editor-<hash>.js` — indistinguishable, by that generated
  //   name, from the notes editor bundle below (which collides on the same
  //   `editor.ts` basename and hoists for the same reason) or a small
  //   same-named `editor.ts` elsewhere in the app. Naming it explicitly
  //   gives the chunk-size budget in harness.config.json a stable, narrow
  //   pattern to target. Matched on the full path, not a directory prefix:
  //   `view/editor/` also holds `hit-test-elements.ts`,
  //   `snap-candidates.ts`, `text-box-editor.ts` and more, all
  //   barrel-exported alongside it.
  //
  // `export/pdf.ts` is 5 kB without pdf-lib, which it loads itself, and every
  // route that has it has the engine: not worth a chunk of its own.
  // So are the small files below: measured, no route loads one without the
  // engine.
  // - The chart engine of slides, which sheets paint their charts with
  //   (docs/design/sheets/charts.md), and all it imports. One of those in
  //   `slides-editor-engine` would make a sheet with a chart load the whole
  //   slides editor (300 kB gzip).
  if (
    /\/packages\/slides\/src\/view\/canvas\/(chart-[\w-]+|messages|render-context|picture-renderer|effects-renderer|image-cache|paint-layer)\.ts$/.test(
      normalizedId,
    ) ||
    /\/packages\/slides\/src\/model\/(chart[\w-]*|deck-fonts|effects|image-(crop|fit)|paint|picture[\w-]*|presentation|stroke-dash|theme|three-d)\.ts$/.test(
      normalizedId,
    )
  ) {
    return "slides-chart-engine";
  }
  // The leaves of docs that the chart engine needs (font names, run defaults).
  // Not in its chunk, or a document would load the charts.
  if (
    /\/packages\/docs\/src\/(view\/fonts|model\/(color|font-face|run-extras|symbol-font|types|underline))\.ts$/.test(
      normalizedId,
    )
  ) {
    return "docs-text-base";
  }

  if (
    /\/packages\/slides\/src\/(view\/editor\/editor|export\/pdf|model\/(motion|sections|master|layout|migrate|frame-fraction|band-numerics)|themes\/default-light)\.ts$/.test(
      normalizedId,
    ) ||
    normalizedId.endsWith("/src/components/comments/use-comment-threads.ts")
  ) {
    return "slides-editor-engine";
  }

  // - The notes editor (`@wafflebase/notes` `view/editor.ts`: CodeMirror +
  //   the markdown-it preview engine + the optional Vim keymap) previously
  //   shipped fully inlined inside the `notes-view-` route chunk (already
  //   1400 kB-overridden). It now hoists into its own shared chunk the
  //   same way — `notes-view-*.js` itself shrank from ~1.3 MB to ~8 kB as
  //   a result. Named for the same reason as the slides editor above.
  if (normalizedId.endsWith("/packages/notes/src/view/editor.ts")) {
    return "notes-editor-engine";
  }

  // NOTE: the landing page's chrome (`nav-bar` / `footer` / `marketing-page` /
  // `section-head`) is deliberately NOT grouped here, though it looks like an
  // obvious candidate now that `/templates` and `/t/:id` mount it too. It was
  // tried and measured: naming those four as one chunk pulled `waffle-logo`
  // in with them, and since `components/app-sidebar` imports the logo, the
  // result was `Layout`, `sheet-view`, `docs-detail` and ~80 other chunks
  // importing `marketing-chrome` — the whole app downloading the marketing
  // nav and footer to get one 1 kB SVG. Rollup's own per-module hoist is the
  // better outcome here; the six small chunks it emits are accounted for in
  // harness.config.json's `maxChunkCountTemplatesMarketingSkinReason`.

  return undefined;
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    gaSnippet(),
    socialCard(),
    // Addresses from /config.js, for the self-hosted image.
    sameOrigin(),
    // A 200 HTML entry per comparison page (compare-pages/plugin.ts).
    comparePages(),
    templatePages(),
    antlr4tsAssertShim(),
    pdfjsAssets(),
    emojibaseAssets(),
    // The offline app shell (docs/design/frontend.md § Offline app shell).
    serviceWorker(),
    react(),
    tailwindcss(),
    {
      name: "docs-trailing-slash",
      configureServer(server) {
        server.middlewares.use(((req, res, next) => {
          if (req.url === "/docs") {
            res.writeHead(302, { Location: "/docs/" });
            res.end();
            return;
          }
          next();
        }) as Connect.NextHandleFunction);
      },
    },
    // Last, as @sentry/vite-plugin requires. Present only when the build
    // environment carries a token — see `sentryUpload` above.
    //
    // An upload failure is NOT fatal to the build (verified: a bad token logs
    // a 401 and the build still succeeds). That is the right trade for a
    // deploy pipeline — Sentry being unreachable must not stop a release —
    // but it does mean an expired token degrades silently to minified stack
    // traces. If traces come back unreadable, read the deploy log rather than
    // assuming the config here is wrong.
    ...(sentryUpload.enabled
      ? [
          sentryVitePlugin({
            org: sentryUpload.org,
            project: sentryUpload.project,
            authToken: sentryUpload.authToken,
            release: { name: rootPkg.version },
            // We already send this org our errors; we did not agree to also
            // send it timings for our builds.
            telemetry: false,
            sourcemaps: {
              // Upload the maps, then remove them from `dist`. Without this
              // the GitHub Pages deploy would publish this app's un-minified
              // source next to the bundle it belongs to. Verified to run even
              // when the upload itself fails, so a bad token leaks no source.
              filesToDeleteAfterUpload: ["./dist/**/*.map"],
            },
          }),
        ]
      : []),
  ],
  server: {
    proxy: {
      "/docs": {
        target: "http://localhost:5174",
        changeOrigin: true,
        ws: true,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@wafflebase/sheets": path.resolve(__dirname, "../sheets/src/index.ts"),
      // Listed before `@wafflebase/docs`: an alias key matches its own
      // subpaths, so the bare key would rewrite `@wafflebase/docs/hwp` to
      // `src/index.ts/hwp`.
      "@wafflebase/docs/hwp": path.resolve(__dirname, "../docs/src/hwp.ts"),
      "@wafflebase/docs": path.resolve(__dirname, "../docs/src/index.ts"),
      "@wafflebase/notes": path.resolve(__dirname, "../notes/src/index.ts"),
      "@wafflebase/slides": path.resolve(__dirname, "../slides/src/index.ts"),
      "@wafflebase/board": path.resolve(__dirname, "../board/src/index.ts"),
      util: utilShimPath,
      assert: assertShimPath,
    },
  },
  define: {
    "process.env": {},
    __APP_VERSION__: JSON.stringify(rootPkg.version),
    __EMOJIBASE_VERSION__: JSON.stringify(emojibaseVersion),
  },
  optimizeDeps: {
    esbuildOptions: {
      plugins: [
        {
          name: "node-shims",
          setup(build) {
            // Intercept Node.js built-in imports during dep
            // pre-bundling so antlr4ts gets our lightweight shims.
            build.onResolve({ filter: /^util(\/)?$/ }, () => ({
              path: utilShimPath,
            }));
            build.onResolve({ filter: /^assert$/ }, () => ({
              path: assertShimPath,
            }));
          },
        },
      ],
    },
  },
  build: {
    // Generated only for the upload, and deleted from `dist` right after it.
    // Off otherwise, so an ordinary `pnpm frontend build` produces exactly
    // what it always has.
    //
    // `"hidden"`, not `true`: both emit the maps, but `true` also appends a
    // `//# sourceMappingURL=` comment to every chunk — and the maps are gone
    // by the time the bundle ships, so that comment points at a 404. It is
    // cosmetic (Sentry resolves frames by the injected `debugId`, not by the
    // comment), but it is a lie in the artifact, and `"hidden"` is the setting
    // that exists for exactly this upload-then-delete shape.
    sourcemap: sentryUpload.enabled ? "hidden" : false,
    rollupOptions: {
      treeshake: {
        // Modules of docs and slides do nothing on import but fill their own
        // tables. Unless told, Rollup keeps every module behind the barrel a
        // chunk imports from, so a sheet's charts loaded the slides editor.
        moduleSideEffects: (id) =>
          !/\/packages\/(docs|slides)\/src\//.test(id.replace(/\\/g, "/")),
      },
      output: {
        manualChunks,
      },
    },
  },
  test: {
    // jsdom stays the default so a new test always has a DOM. Files that
    // never touch it opt out with `// @vitest-environment dom-free` (see
    // tests/environments/dom-free.ts), which skips the per-file jsdom setup.
    environment: "jsdom",
    alias: {
      "vitest-environment-dom-free": path.resolve(
        __dirname,
        "./tests/environments/dom-free.ts",
      ),
    },
    include: [
      "tests/**/*.test.ts",
      "tests/**/*.test.tsx",
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
    ],
    setupFiles: ["tests/setup.ts"],
    globals: false,
  },
});
