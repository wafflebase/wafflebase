// @vitest-environment dom-free
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SOCIAL_CARD_MARKER,
  socialCard,
  socialCardTags,
} from "../../social-card/plugin";

const SUMMARY = `<meta name="twitter:card" content="summary" />`;

/** Every `content` value of the tag whose property/name is `key`. */
function contents(tags: string, key: string): string[] {
  const re = new RegExp(`(?:property|name)="${key}" content="([^"]*)"`, "g");
  return [...tags.matchAll(re)].map((m) => m[1]);
}

describe("socialCardTags", () => {
  it("falls back to a plain summary card when unset or empty", () => {
    expect(socialCardTags(undefined)).toBe(SUMMARY);
    expect(socialCardTags("")).toBe(SUMMARY);
  });

  it("builds absolute og:url and og:image from an https origin", () => {
    const tags = socialCardTags("https://x");
    expect(contents(tags, "og:url")).toEqual(["https://x/"]);
    expect(contents(tags, "og:image")).toEqual(["https://x/og-image.png"]);
    expect(contents(tags, "twitter:image")).toEqual(["https://x/og-image.png"]);
    expect(contents(tags, "twitter:card")).toEqual(["summary_large_image"]);
  });

  it("keeps a sub-path and trims its trailing slashes", () => {
    for (const raw of ["https://x/app", "https://x/app/", "https://x/app//"]) {
      const tags = socialCardTags(raw);
      expect(contents(tags, "og:url")).toEqual(["https://x/app/"]);
      expect(contents(tags, "og:image")).toEqual(["https://x/app/og-image.png"]);
    }
  });

  it("drops the query and hash", () => {
    const tags = socialCardTags("https://x/app/?ref=1#top");
    expect(contents(tags, "og:url")).toEqual(["https://x/app/"]);
    expect(contents(tags, "og:image")).toEqual(["https://x/app/og-image.png"]);
  });

  it("escapes & and \" for the attribute", () => {
    const tags = socialCardTags('https://x/a&b"c');
    // `&` reaches the attribute escaped; URL parsing has already turned a
    // path `"` into %22, so no raw quote can close the attribute early.
    expect(contents(tags, "og:url")).toEqual(["https://x/a&amp;b%22c/"]);
    expect(contents(tags, "og:image")).toEqual([
      "https://x/a&amp;b%22c/og-image.png",
    ]);
    expect(tags).not.toMatch(/&(?!amp;)/);
    for (const line of tags.split("\n")) {
      expect(line.split('"').length - 1).toBe(4);
    }
  });

  it("throws on a value that is not a URL", () => {
    expect(() => socialCardTags("wafflebase.io")).toThrow(
      "VITE_FRONTEND_URL is not a URL: wafflebase.io",
    );
  });

  it("throws on a non-http(s) URL", () => {
    expect(() => socialCardTags("ftp://x/")).toThrow(
      "VITE_FRONTEND_URL must be http(s): ftp://x/",
    );
    expect(() => socialCardTags("javascript:alert(1)")).toThrow(
      "must be http(s)",
    );
  });
});

describe("socialCard plugin", () => {
  const html = readFileSync(resolve(__dirname, "../../index.html"), "utf-8");

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  type Hook = (...args: unknown[]) => unknown;
  // An empty string, not undefined: loadEnv lets process.env override a
  // local .env file, so "" pins the unset case even on a configured machine.
  function run(env: string): string {
    vi.stubEnv("VITE_FRONTEND_URL", env);
    const plugin = socialCard();
    (plugin.config as Hook)({}, { mode: "test", command: "build" });
    return (plugin.transformIndexHtml as Hook)(html) as string;
  }

  it("finds the marker in index.html exactly once", () => {
    expect(html.split(SOCIAL_CARD_MARKER).length - 1).toBe(1);
  });

  it("replaces the marker with the large card when the URL is set", () => {
    const out = run("https://wafflebase.io");
    expect(out).not.toContain(SOCIAL_CARD_MARKER);
    expect(out).toContain(
      `<meta property="og:image" content="https://wafflebase.io/og-image.png" />`,
    );
  });

  it("replaces the marker with the summary card when the URL is unset", () => {
    const out = run("");
    expect(out).not.toContain(SOCIAL_CARD_MARKER);
    expect(out).toContain(SUMMARY);
    expect(out).not.toContain(`property="og:image"`);
  });
});
