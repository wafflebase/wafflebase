import { builtinEnvironments, type Environment } from "vitest/environments";

// `// @vitest-environment dom-free` — for test files that never touch the
// DOM. They get plain Node globals (no `window`, `document`, ...) and skip
// the per-file jsdom setup, which is most of what a small test file costs.
//
// Why not the built-in `node` environment: it transforms modules through
// Vite's `ssr` environment while every jsdom file uses `client`. Mixing the
// two makes Vite transform and evaluate the shared source graph (frontend
// plus the aliased workspace packages) twice, and the suite got ~35% slower
// than all-jsdom. Reusing `client` keeps one module graph for every file.
//
// Resolved through the `vitest-environment-dom-free` alias in vite.config.ts.
export default {
  ...builtinEnvironments.node,
  name: "dom-free",
  viteEnvironment: "client",
} satisfies Environment;
