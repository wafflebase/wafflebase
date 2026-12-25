// @vitest-environment dom-free
import { afterEach, describe, expect, it, vi } from "vitest";
import { redactCapabilityTokens, redactUrlsInText } from "./redact-url";

describe("redactCapabilityTokens", () => {
  it.each([
    [
      "a share link",
      "https://wafflebase.io/shared/3f8a9c2b1d",
      "https://wafflebase.io/shared/__redacted__",
    ],
    [
      "an invite link",
      "https://wafflebase.io/invite/abc123",
      "https://wafflebase.io/invite/__redacted__",
    ],
    [
      "a template listing id",
      "https://wafflebase.io/t/9d1e",
      "https://wafflebase.io/t/__redacted__",
    ],
    [
      "a token query parameter",
      "https://wafflebase.io/f/42?token=secret",
      "https://wafflebase.io/f/42?token=__redacted__",
    ],
  ])("redacts %s", (_name, input, expected) => {
    expect(redactCapabilityTokens(input)).toBe(expected);
  });

  it.each([
    ["an invite accept", "/invites/tok-1/accept", "/invites/__redacted__/accept"],
    ["a template read", "/templates/tok-1", "/templates/__redacted__"],
    ["a template use", "/templates/tok-1/use", "/templates/__redacted__/use"],
    ["a form respond page", "/r/tok-1", "/r/__redacted__"],
    [
      "a public form",
      "/api/v1/public/forms/tok-1/responses",
      "/api/v1/public/forms/__redacted__/responses",
    ],
    ["a push device", "/push/devices/tok-1", "/push/devices/__redacted__"],
  ])("redacts %s route, relative and absolute", (_name, input, expected) => {
    expect(redactCapabilityTokens(input)).toBe(expected);
    expect(redactCapabilityTokens(`https://api.example.com${input}`)).toBe(
      `https://api.example.com${expected}`,
    );
    // The text path has a gate of its own in front of the parser.
    expect(redactUrlsInText(`POST ${input} failed`)).toBe(
      `POST ${expected} failed`,
    );
  });

  it.each([
    "/w/jiyu/templates?tab=public",
    "/templates",
    "/documents/d1/template",
    "/workspaces/w1/forms/f1",
    "/workspaces/w1/invites",
  ])("leaves %s alone", (url) => {
    expect(redactCapabilityTokens(url)).toBe(url);
  });

  it.each(["/t/shared/tok-1", "/shared/shared/tok-1", "/invite/t/tok-1/x"])(
    "redacts the token behind two prefixes in %s",
    (url) => {
      // Redacting the first segment used to hide the second prefix, leaving
      // the token in an output that already looked redacted (#1203).
      expect(redactCapabilityTokens(url)).not.toContain("tok-1");
      expect(redactUrlsInText(`at ${url}`)).not.toContain("tok-1");
    },
  );

  it("redacts a token behind a doubled slash", () => {
    expect(redactCapabilityTokens("/shared//tok-1")).toBe(
      "/shared//__redacted__",
    );
  });

  describe("share links that do not go through /shared", () => {
    const token = "00000000-0000-4000-8000-000000000000";
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    });

    it("redacts a token at the root of the share host", () => {
      expect(redactCapabilityTokens(`https://share.example/${token}`)).toBe(
        "https://share.example/__redacted__",
      );
      expect(redactUrlsInText(`see https://share.example/${token}.`)).toBe(
        "see https://share.example/__redacted__",
      );
    });

    it("redacts the backend's /s/ link", () => {
      vi.stubGlobal("location", { host: "app.example" });
      expect(redactCapabilityTokens(`https://api.example/s/${token}`)).toBe(
        "https://api.example/s/__redacted__",
      );
      expect(redactUrlsInText(`a[title="https://app.example/api/s/${token}"]`)).toBe(
        'a[title="https://app.example/api/s/__redacted__"]',
      );
    });

    it("redacts a /s/ link whose scheme is missing or escaped", () => {
      vi.stubGlobal("location", { host: "app.example" });
      for (const text of [
        `//api.example/s/${token}`,
        `https:\\/\\/api.example\\/s\\/${token}`,
      ]) {
        expect(redactUrlsInText(`at ${text} ok`)).not.toContain(token);
      }
    });

    it("redacts a /s/ link written without its scheme in prose", () => {
      vi.stubGlobal("location", { host: "app.example" });
      expect(redactUrlsInText(`open api.example/s/${token} failed`)).toBe(
        "open api.example/s/__redacted__ failed",
      );
      expect(redactUrlsInText(`open localhost:3000/s/${token}`)).toBe(
        "open localhost:3000/s/__redacted__",
      );
    });

    it("keeps an /s/ segment that is not followed by a token", () => {
      const font = "https://fonts.gstatic.com/s/inter/v13/abc.woff2";
      expect(redactCapabilityTokens(font)).toBe(font);
    });

    it("keeps the sheet id behind the router's basename", () => {
      vi.stubGlobal("location", { host: "app.example" });
      vi.stubEnv("VITE_FRONTEND_BASENAME", "/wb/");
      const sheet = `https://app.example/wb/s/${token}`;
      expect(redactCapabilityTokens(sheet)).toBe(sheet);
      // `useLocation()` gives the path without the basename.
      expect(redactCapabilityTokens(`/s/${token}`)).toBe(`/s/${token}`);
      expect(redactCapabilityTokens(`/api/s/${token}`)).toBe(
        "/api/s/__redacted__",
      );
    });

    it("keeps the sheet editor's /s/ id and other document ids", () => {
      vi.stubGlobal("location", { host: "app.example" });
      vi.stubEnv("VITE_FRONTEND_BASENAME", "/");
      for (const url of [
        `/s/${token}`,
        `https://app.example/s/${token}`,
        `/d/${token}`,
      ]) {
        expect(redactCapabilityTokens(url)).toBe(url);
        expect(redactUrlsInText(`at ${url} ok`)).toBe(`at ${url} ok`);
      }
    });
  });

  it("redacts a whole link carried as a query value", () => {
    // What removing a chat link preview sends.
    const url = `/messages/m1/unfurls?url=${encodeURIComponent("https://wafflebase.io/shared/tok-1")}`;
    expect(redactCapabilityTokens(url)).not.toContain("tok-1");
    expect(redactUrlsInText(`DELETE ${url}`)).not.toContain("tok-1");
    expect(redactUrlsInText("GET /x?url=https://share.example/shared/tok-1")).not.toContain("tok-1");
  });

  it("redacts a protocol-relative link carried as a query value", () => {
    const out = redactCapabilityTokens("/x?url=//share.example/shared/tok-1&a=b");
    expect(new URLSearchParams(out.slice(out.indexOf("?"))).get("url")).toBe(
      "//share.example/shared/__redacted__",
    );
    expect(out).toContain("a=b");
  });

  it.each(["/INVITES/tok-1/accept", "/%69nvites/tok-1/accept"])(
    "matches the prefix in %s however it is spelled",
    (url) => {
      expect(redactCapabilityTokens(url)).toBe(
        url.replace("tok-1", "__redacted__"),
      );
    },
  );

  it("replaces URLs nested too deep instead of overflowing the stack", () => {
    const out = redactUrlsInText(`${"https://a?u=".repeat(20000)}/shared/tok-1`);
    expect(out).not.toContain("tok-1");
    expect(out).toContain("__redacted__");
  });

  it("redacts a capability path carried in returnTo", () => {
    const out = redactCapabilityTokens(
      `https://wafflebase.io/login?returnTo=${encodeURIComponent("/invite/abc123?x=1")}`,
    );
    expect(out).not.toContain("abc123");
    expect(new URL(out).searchParams.get("returnTo")).toBe(
      "/invite/__redacted__?x=1",
    );
  });

  it("leaves an ordinary returnTo alone", () => {
    const url = `https://wafflebase.io/login?returnTo=${encodeURIComponent("/w/jiyu")}`;
    expect(redactCapabilityTokens(url)).toBe(url);
  });

  it("redacts a returnTo inside free text", () => {
    const text = `failed at /login?returnTo=${encodeURIComponent("/invite/abc123")}`;
    expect(redactUrlsInText(text)).not.toContain("abc123");
  });

  it("redacts typed search text but keeps the rest of the query", () => {
    expect(
      redactCapabilityTokens(
        "https://wafflebase.io/w/jiyu/chat/c1?search=salary%20review&thread=t9",
      ),
    ).toBe(
      "https://wafflebase.io/w/jiyu/chat/c1?search=__redacted__&thread=t9",
    );
    expect(redactCapabilityTokens("/w/jiyu/documents?q=layoffs&in=folder")).toBe(
      "/w/jiyu/documents?q=__redacted__&in=folder",
    );
  });

  it("redacts typed search text inside free text", () => {
    expect(
      redactUrlsInText("navigated to /w/jiyu/chat?search=offer letter"),
    ).not.toContain("offer");
  });

  it("leaves an ordinary workspace URL alone", () => {
    // The URL from Sentry WAFFLEBASE-2. A workspace id is not a capability,
    // and over-redacting would cost the one field that says where the failure
    // happened.
    const url = "https://wafflebase.io/w/jiyu";
    expect(redactCapabilityTokens(url)).toBe(url);
  });

  it("redacts a relative URL without inventing an origin", () => {
    // Sentry navigation breadcrumbs carry paths, not absolute URLs.
    expect(redactCapabilityTokens("/shared/3f8a9c2b1d")).toBe(
      "/shared/__redacted__",
    );
  });

  it("keeps the query and hash of a relative URL", () => {
    expect(redactCapabilityTokens("/shared/tok?tab=2#cell")).toBe(
      "/shared/__redacted__?tab=2#cell",
    );
  });

  it("does not redact a bare /shared with no token after it", () => {
    expect(redactCapabilityTokens("/shared")).toBe("/shared");
    expect(redactCapabilityTokens("/shared/")).toBe("/shared/");
  });

  it("redacts every capability segment in one URL", () => {
    expect(redactCapabilityTokens("/shared/aaa?token=bbb")).toBe(
      "/shared/__redacted__?token=__redacted__",
    );
  });

  it("leaves an unparseable value unchanged rather than dropping it", () => {
    // A malformed URL is not evidence of a token, and an empty field costs
    // more debugging than it buys.
    expect(redactCapabilityTokens("http://[::bad")).toBe("http://[::bad");
  });

  it("passes an empty string straight through", () => {
    expect(redactCapabilityTokens("")).toBe("");
  });

  it("does not treat a path that merely contains the word shared as one", () => {
    const url = "/documents/shared-notes";
    expect(redactCapabilityTokens(url)).toBe(url);
  });
});

describe("redactUrlsInText", () => {
  it("redacts a URL embedded in a sentence", () => {
    expect(
      redactUrlsInText("could not load /documents/x/file?token=secret twice"),
    ).toBe("could not load /documents/x/file?token=__redacted__ twice");
  });

  it("redacts an absolute URL in prose", () => {
    expect(
      redactUrlsInText("GET https://wafflebase.io/shared/abc failed"),
    ).toBe("GET https://wafflebase.io/shared/__redacted__ failed");
  });

  it("redacts more than one span", () => {
    expect(redactUrlsInText("/shared/a -> /invite/b")).toBe(
      "/shared/__redacted__ -> /invite/__redacted__",
    );
  });

  it("stops a span at a closing bracket or quote", () => {
    expect(redactUrlsInText('src="/shared/abc" (bad)')).toBe(
      'src="/shared/__redacted__" (bad)',
    );
  });

  it("leaves text with nothing to redact byte-for-byte identical", () => {
    // Important: a span is substituted only when something was actually
    // redacted, so an ordinary path is not rewritten by URL normalization.
    const text = "navigated to /w/jiyu/documents?folderId=4 ok";
    expect(redactUrlsInText(text)).toBe(text);
  });

  it("leaves text with no slash at all alone", () => {
    expect(redactUrlsInText("something went wrong")).toBe(
      "something went wrong",
    );
  });

  it("passes an empty string straight through", () => {
    expect(redactUrlsInText("")).toBe("");
  });

  it("still redacts a token in very long text", () => {
    // There is no length cap: one that returned long text verbatim failed
    // open, and a megabyte of accidentally-stringified state is exactly where
    // a token hides.
    const long = `${"x".repeat(9000)} /shared/abc`;
    expect(redactUrlsInText(long)).toBe(
      `${"x".repeat(9000)} /shared/__redacted__`,
    );
  });

  it("redacts a URL whose slashes are backslash-escaped", () => {
    // What a serializer that escapes forward slashes writes (PHP's
    // `json_encode` by default). Treating `\` as the end of a span cut this
    // into `\/shared` and `\/secret-token`, and nothing was redacted.
    expect(redactUrlsInText("open failed: \\/shared\\/secret-token")).toBe(
      "open failed: \\/shared\\/__redacted__",
    );
  });

  it("does not spend the span budget on ordinary slashes", () => {
    // Dates, fractions and source paths are all `/`-bearing spans. They used
    // to consume the budget, so a line with enough of them ahead of the URL
    // reached it with nothing left.
    const noise = Array.from({ length: 400 }, (_, i) => `2026/11/${i}`).join(
      " ",
    );
    expect(redactUrlsInText(`${noise} /shared/abc`)).toBe(
      `${noise} /shared/__redacted__`,
    );
  });

  it("replaces a span in full once the budget is exhausted", () => {
    // Fails closed: past the bound a capability-shaped span is dropped rather
    // than passed through.
    const many = Array.from({ length: 300 }, () => "/shared/abc").join(" ");
    const out = redactUrlsInText(many);
    expect(out).not.toContain("abc");
    expect(out).toContain("__redacted__");
  });

  it("keeps the host of a protocol-relative URL", () => {
    expect(redactUrlsInText("fetch //cdn.example/shared/abc failed")).toBe(
      "fetch //cdn.example/shared/__redacted__ failed",
    );
  });
});
