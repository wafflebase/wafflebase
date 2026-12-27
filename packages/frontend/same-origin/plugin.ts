import { readFileSync } from "fs";
import path from "path";
import { loadEnv, type Plugin } from "vite";

const CONFIG_FILE = "config.js";
const CONFIG = "globalThis.__WAFFLEBASE_CONFIG__";

/**
 * Which field of `/config.js` stands in for each build-time address. The
 * replacements must stay plain member expressions: that is all `define` can
 * put in place of an `import.meta.env` read.
 */
export const SAME_ORIGIN_DEFINE = {
  "import.meta.env.VITE_BACKEND_API_URL": `${CONFIG}.backendUrl`,
  "import.meta.env.VITE_YORKIE_RPC_ADDR": `${CONFIG}.yorkieRpcAddr`,
  "import.meta.env.VITE_YORKIE_PUBLIC_KEY": `${CONFIG}.yorkiePublicKey`,
};

/**
 * `VITE_SAME_ORIGIN=true` builds an app that reads its server addresses from
 * `/config.js` when the page loads instead of having them compiled in, so one
 * image serves any domain (docs/design/self-hosting.md). Without the flag the
 * plugin does nothing.
 */
export function sameOrigin(): Plugin {
  let enabled = false;
  return {
    name: "same-origin",
    apply: "build",
    config(_config, { mode }) {
      enabled =
        loadEnv(mode, process.cwd(), "VITE_").VITE_SAME_ORIGIN === "true";
      return enabled ? { define: SAME_ORIGIN_DEFINE } : undefined;
    },
    transformIndexHtml() {
      if (!enabled) return;
      // A classic script in <head>: it runs before every module.
      return [
        {
          tag: "script",
          attrs: { src: `/${CONFIG_FILE}` },
          injectTo: "head-prepend",
        },
      ];
    },
    generateBundle() {
      if (!enabled) return;
      this.emitFile({
        type: "asset",
        fileName: CONFIG_FILE,
        source: readFileSync(path.join(__dirname, CONFIG_FILE), "utf-8"),
      });
    },
  };
}
