// @vitest-environment dom-free
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import path from "path";
import { runInNewContext } from "vm";
import { build, type Rollup } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sameOrigin } from "../../same-origin/plugin";

describe("sameOrigin", () => {
  let root: string;

  beforeEach(() => {
    // Resolved: macOS's tmpdir is a symlink, which Vite refuses as a root.
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "same-origin-")));
    writeFileSync(
      path.join(root, "index.html"),
      '<html><head></head><body><script type="module" src="/main.js"></script></body></html>',
    );
    writeFileSync(
      path.join(root, "main.js"),
      "console.log(`${import.meta.env.VITE_BACKEND_API_URL}/auth`, import.meta.env.VITE_YORKIE_RPC_ADDR);",
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  async function output() {
    const result = (await build({
      root,
      configFile: false,
      logLevel: "silent",
      build: { write: false },
      plugins: [sameOrigin()],
    })) as Rollup.RollupOutput;
    const files = new Map(result.output.map((file) => [file.fileName, file]));
    const entry = result.output.find((file) => file.type === "chunk");
    const html = files.get("index.html") as Rollup.OutputAsset;
    return {
      files,
      code: (entry as Rollup.OutputChunk).code,
      html: String(html.source),
    };
  }

  it("reads the addresses from /config.js, loaded before the app", async () => {
    vi.stubEnv("VITE_SAME_ORIGIN", "true");
    vi.stubEnv("VITE_BACKEND_API_URL", "https://compiled-in.example");
    const { files, code, html } = await output();

    expect(code).toContain("__WAFFLEBASE_CONFIG__.backendUrl");
    expect(code).toContain("__WAFFLEBASE_CONFIG__.yorkieRpcAddr");
    expect(code).not.toContain("compiled-in.example");
    expect(files.has("config.js")).toBe(true);
    expect(html.indexOf("/config.js")).toBeGreaterThan(-1);
    expect(html.indexOf("/config.js")).toBeLessThan(
      html.indexOf('type="module"'),
    );
  });

  it("leaves an ordinary build alone", async () => {
    vi.stubEnv("VITE_BACKEND_API_URL", "https://api.example.com");
    const { files, code, html } = await output();
    expect(code).toContain("https://api.example.com");
    expect(code).not.toContain("__WAFFLEBASE_CONFIG__");
    expect(files.has("config.js")).toBe(false);
    expect(html).not.toContain("config.js");
  });

  it("derives every address from the page's origin", () => {
    const window: Record<string, unknown> = {};
    runInNewContext(
      readFileSync(
        path.join(__dirname, "../../same-origin/config.js"),
        "utf-8",
      ),
      { window, location: { origin: "https://office.example.com" } },
    );
    expect(window.__WAFFLEBASE_CONFIG__).toEqual({
      backendUrl: "https://office.example.com/backend",
      yorkieRpcAddr: "https://office.example.com",
      yorkiePublicKey: "",
    });
  });
});
