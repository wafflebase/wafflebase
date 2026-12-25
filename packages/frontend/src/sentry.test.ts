// @vitest-environment dom-free
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Event } from "@sentry/react";
import * as Sentry from "@sentry/react";
import { initSentry, scrubCapabilityTokens, scrubSpan } from "./sentry";

vi.mock("@sentry/react", () => ({
  init: vi.fn(),
  browserTracingIntegration: vi.fn(),
}));

describe("initSentry", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("installs a scrubber on every send hook", () => {
    // Interaction (INP) spans go out on their own, past the two event hooks.
    vi.stubEnv("VITE_SENTRY_DSN", "https://key@sentry.example/1");
    vi.stubGlobal("__APP_VERSION__", "test");
    initSentry();
    vi.unstubAllGlobals();
    expect(vi.mocked(Sentry.init)).toHaveBeenCalledWith(
      expect.objectContaining({
        beforeSend: scrubCapabilityTokens,
        beforeSendTransaction: scrubCapabilityTokens,
        beforeSendSpan: scrubSpan,
      }),
    );
  });
});

/**
 * The hook, not the helper. `redact-url.test.ts` already covers the string
 * rewriting; what has to be right here is WHICH fields are reached — every one
 * of these carries a capability token out of the browser, and each was a
 * separate way to miss it.
 */
describe("scrubCapabilityTokens", () => {
  it("redacts the request URL", () => {
    const event = {
      request: { url: "https://wafflebase.io/shared/secret-token" },
    } as Event;

    expect(scrubCapabilityTokens(event).request?.url).toBe(
      "https://wafflebase.io/shared/__redacted__",
    );
  });

  it("redacts the Referer header", () => {
    // Filled from `document.referrer`, so navigating away from a share link
    // carries the token into the NEXT page's events.
    const event = {
      request: {
        url: "https://wafflebase.io/documents",
        headers: { Referer: "https://wafflebase.io/shared/secret-token" },
      },
    } as unknown as Event;

    expect(scrubCapabilityTokens(event).request?.headers?.Referer).toBe(
      "https://wafflebase.io/shared/__redacted__",
    );
  });

  it("redacts a lower-cased referer header too", () => {
    const event = {
      request: {
        headers: { referer: "/invite/secret-token" },
      },
    } as unknown as Event;

    expect(scrubCapabilityTokens(event).request?.headers?.referer).toBe(
      "/invite/__redacted__",
    );
  });

  it("redacts the transaction name", () => {
    const event = { transaction: "/shared/secret-token" } as Event;

    expect(scrubCapabilityTokens(event).transaction).toBe(
      "/shared/__redacted__",
    );
  });

  it("redacts navigation and fetch breadcrumbs", () => {
    const event = {
      breadcrumbs: [
        { category: "navigation", data: { from: "/shared/aaa", to: "/w/x" } },
        { category: "fetch", data: { url: "/api/v1/x?token=bbb" } },
      ],
    } as unknown as Event;

    const scrubbed = scrubCapabilityTokens(event);
    expect(scrubbed.breadcrumbs?.[0].data?.from).toBe("/shared/__redacted__");
    expect(scrubbed.breadcrumbs?.[0].data?.to).toBe("/w/x");
    expect(scrubbed.breadcrumbs?.[1].data?.url).toBe(
      "/api/v1/x?token=__redacted__",
    );
  });

  it("redacts a console breadcrumb's raw arguments", () => {
    // Sentry's console instrumentation keeps the argument array beside the
    // joined `message`, so redacting only the message leaves the token in
    // `data.arguments` (#1198).
    const event = {
      breadcrumbs: [
        {
          category: "console",
          level: "error",
          message: "image load failed /documents/x/file?token=secret",
          data: {
            logger: "console",
            arguments: [
              "image load failed",
              "/documents/x/file?token=secret",
              { src: "https://wafflebase.io/documents/x/file?token=secret" },
              404,
            ],
          },
        },
      ],
    } as unknown as Event;

    const scrubbed = scrubCapabilityTokens(event);
    const args = scrubbed.breadcrumbs?.[0].data?.arguments as unknown[];
    expect(args[0]).toBe("image load failed");
    expect(args[1]).toBe("/documents/x/file?token=__redacted__");
    expect(args[2]).toEqual({
      src: "https://wafflebase.io/documents/x/file?token=__redacted__",
    });
    expect(args[3]).toBe(404);
    // The joined form of those same arguments, and the field the Sentry UI
    // displays. Redacting only `data.arguments` leaves the token right here.
    expect(scrubbed.breadcrumbs?.[0].message).toBe(
      "image load failed /documents/x/file?token=__redacted__",
    );
  });

  it("redacts a console breadcrumb's message", () => {
    const event = {
      breadcrumbs: [
        {
          category: "console",
          level: "error",
          message: "could not open https://wafflebase.io/shared/secret-token",
        },
      ],
    } as unknown as Event;

    expect(scrubCapabilityTokens(event).breadcrumbs?.[0].message).toBe(
      "could not open https://wafflebase.io/shared/__redacted__",
    );
  });

  it("redacts the string elements of an array console argument", () => {
    // Sentry's `normalize()` returns primitives before it checks the depth it
    // has reached, so an array's strings arrive here intact.
    const event = {
      breadcrumbs: [
        {
          category: "console",
          data: {
            arguments: ["failed", ["/shared/secret-token", 404]],
          },
        },
      ],
    } as unknown as Event;

    const args = scrubCapabilityTokens(event).breadcrumbs?.[0].data
      ?.arguments as unknown[];
    expect(args[1]).toEqual(["/shared/__redacted__", 404]);
  });

  it("redacts a token embedded in a console argument's prose", () => {
    // The whole argument is not a URL, so it cannot go through
    // `redactCapabilityTokens` directly without percent-encoding the prose.
    const event = {
      breadcrumbs: [
        {
          category: "console",
          data: {
            arguments: ["could not open /shared/secret-token (offline)"],
          },
        },
      ],
    } as unknown as Event;

    const args = scrubCapabilityTokens(event).breadcrumbs?.[0].data
      ?.arguments as unknown[];
    expect(args[0]).toBe("could not open /shared/__redacted__ (offline)");
  });

  it("reaches a nested string and leaves non-strings alone", () => {
    // Strings are rewritten wherever the bounded walk finds them; anything
    // else is returned as it came, since re-serializing application state
    // inside a send hook is not this function's job.
    const nested = { request: { url: "/shared/aaa" } };
    const event = {
      breadcrumbs: [
        { category: "console", data: { arguments: [nested, null, undefined] } },
      ],
    } as unknown as Event;

    const args = scrubCapabilityTokens(event).breadcrumbs?.[0].data
      ?.arguments as unknown[];
    expect(args[0]).toEqual({ request: { url: "/shared/__redacted__" } });
    expect(args[1]).toBeNull();
    expect(args[2]).toBeUndefined();
  });

  it("survives a crumb whose arguments is not an array", () => {
    const event = {
      breadcrumbs: [{ category: "console", data: { arguments: "nope" } }],
    } as unknown as Event;

    expect(() => scrubCapabilityTokens(event)).not.toThrow();
    expect(event.breadcrumbs?.[0].data?.arguments).toBe("nope");
  });

  it("redacts a token inside a ui.click breadcrumb message", () => {
    // The SDK serializes the clicked element, aria-label and title included.
    const event = {
      breadcrumbs: [
        {
          category: "ui.click",
          message:
            'div.card > svg[aria-label="QR for https://wafflebase.io/shared/aaa"] > p[title="/invite/bbb?x=1"]',
        },
      ],
    } as unknown as Event;

    expect(scrubCapabilityTokens(event).breadcrumbs?.[0].message).toBe(
      'div.card > svg[aria-label="QR for https://wafflebase.io/shared/__redacted__"] > p[title="/invite/__redacted__?x=1"]',
    );
  });

  it("redacts a path that starts the breadcrumb message", () => {
    // The root-relative alternative is written with a captured preceding
    // character instead of a lookbehind (Safari 16.0 is in Vite's default
    // target), so the start-of-string case needs its own cover.
    const event = {
      breadcrumbs: [{ category: "ui.click", message: "/shared/aaa clicked" }],
    } as unknown as Event;

    expect(scrubCapabilityTokens(event).breadcrumbs?.[0].message).toBe(
      "/shared/__redacted__ clicked",
    );
  });

  it("redacts child spans of a transaction", () => {
    // Share-scoped images and file downloads put the raw token in `?token=`,
    // and each load becomes a span whose description and attributes repeat the
    // whole URL. `event.transaction` does not cover these.
    const event = {
      type: "transaction",
      spans: [
        {
          op: "http.client",
          description: "GET /api/v1/x?token=aaa",
          data: {
            "http.url": "https://wafflebase.io/images/y?token=aaa",
            "http.query": "?token=aaa",
            "http.response_status_code": 200,
          },
        },
        {
          op: "resource.img",
          description: "https://wafflebase.io/shared/bbb/thumb.png",
          data: { "url.full": "/shared/bbb/thumb.png", "url.query": "" },
        },
      ],
    } as unknown as Event;

    const scrubbed = scrubCapabilityTokens(event);
    expect(scrubbed.spans?.[0].description).toBe(
      "GET /api/v1/x?token=__redacted__",
    );
    expect(scrubbed.spans?.[0].data["http.url"]).toBe(
      "https://wafflebase.io/images/y?token=__redacted__",
    );
    expect(scrubbed.spans?.[0].data["http.query"]).toBe("?token=__redacted__");
    expect(scrubbed.spans?.[0].data["http.response_status_code"]).toBe(200);
    expect(scrubbed.spans?.[1].description).toBe(
      "https://wafflebase.io/shared/__redacted__/thumb.png",
    );
    expect(scrubbed.spans?.[1].data["url.full"]).toBe(
      "/shared/__redacted__/thumb.png",
    );
    expect(scrubbed.spans?.[1].data["url.query"]).toBe("");
  });

  it("redacts the bare `url` attribute the fetch/XHR instrumentation sets", () => {
    // `instrumentFetchRequest` writes BOTH `http.url` and a bare `url` holding
    // the URL as the caller passed it, so an allow-list with only the
    // namespaced spelling still ships the raw `?token=`.
    const event = {
      type: "transaction",
      spans: [
        {
          op: "http.client",
          data: {
            url: "https://wafflebase.io/images/y?token=aaa",
            "http.url": "https://wafflebase.io/images/y?token=aaa",
          },
        },
      ],
    } as unknown as Event;

    const scrubbed = scrubCapabilityTokens(event);
    expect(scrubbed.spans?.[0].data["url"]).toBe(
      "https://wafflebase.io/images/y?token=__redacted__",
    );
    expect(scrubbed.spans?.[0].data["http.url"]).toBe(
      "https://wafflebase.io/images/y?token=__redacted__",
    );
  });

  it("redacts a query attribute written without the leading `?`", () => {
    // The OpenTelemetry spelling of `url.query` omits it, and such a value used
    // to fall through to the free-text pass, which matches URL-shaped runs
    // only — so `token=<secret>` went out verbatim.
    const event = {
      type: "transaction",
      spans: [
        { op: "http.client", data: { "url.query": "a=1&token=aaa&b=2" } },
      ],
    } as unknown as Event;

    expect(scrubCapabilityTokens(event).spans?.[0].data["url.query"]).toBe(
      "a=1&token=__redacted__&b=2",
    );
  });

  it("redacts the root span's attributes in the trace context", () => {
    // A pageload/navigation transaction has no entry in `spans` for itself —
    // the root span's attributes are serialized into `contexts.trace.data`.
    const event = {
      type: "transaction",
      contexts: {
        trace: {
          op: "pageload",
          data: {
            "url.full": "https://wafflebase.io/shared/aaa?token=bbb",
            "http.query": "?token=bbb",
          },
        },
      },
    } as unknown as Event;

    const data = scrubCapabilityTokens(event).contexts?.trace?.data;
    expect(data?.["url.full"]).toBe(
      "https://wafflebase.io/shared/__redacted__?token=__redacted__",
    );
    expect(data?.["http.query"]).toBe("?token=__redacted__");
  });

  it("redacts a URL quoted inside an exception message", () => {
    const event = {
      exception: {
        values: [
          {
            type: "TypeError",
            value: "Failed to fetch /images/y?token=aaa",
          },
        ],
      },
    } as unknown as Event;

    expect(scrubCapabilityTokens(event).exception?.values?.[0].value).toBe(
      "Failed to fetch /images/y?token=__redacted__",
    );
  });

  it("redacts a URL inside event.message", () => {
    const event = {
      message: "could not load https://wafflebase.io/shared/aaa",
    } as Event;

    expect(scrubCapabilityTokens(event).message).toBe(
      "could not load https://wafflebase.io/shared/__redacted__",
    );
  });

  it("redacts a URL under an attribute name nobody listed", () => {
    const event = {
      type: "transaction",
      contexts: {
        trace: {
          data: { "lcp.url": "https://wafflebase.io/images/y?token=aaa" },
        },
      },
      spans: [
        { data: { "cls.source.1": 'body > img[title="/shared/aaa"]' } },
      ],
    } as unknown as Event;

    const scrubbed = scrubCapabilityTokens(event);
    expect(scrubbed.contexts?.trace?.data?.["lcp.url"]).toBe(
      "https://wafflebase.io/images/y?token=__redacted__",
    );
    expect(scrubbed.spans?.[0].data["cls.source.1"]).toBe(
      'body > img[title="/shared/__redacted__"]',
    );
  });

  it("redacts an interaction span", () => {
    const span = scrubSpan({
      description: 'button[title="https://wafflebase.io/shared/aaa"]',
      data: { transaction: "/shared/aaa" },
    } as unknown as Parameters<typeof scrubSpan>[0]);

    expect(span.description).toBe(
      'button[title="https://wafflebase.io/shared/__redacted__"]',
    );
    expect(span.data.transaction).toBe("/shared/__redacted__");
  });

  it("redacts a rejected object serialized into extra", () => {
    const event = {
      extra: { __serialized__: { url: "/invites/aaa/accept", status: 410 } },
    } as unknown as Event;

    expect(scrubCapabilityTokens(event).extra).toEqual({
      __serialized__: { url: "/invites/__redacted__/accept", status: 410 },
    });
  });

  it("redacts the page URL standing in for a stack frame's file", () => {
    const event = {
      exception: {
        values: [
          {
            stacktrace: {
              frames: [
                { filename: "https://wafflebase.io/shared/aaa" },
                {
                  filename: "https://wafflebase.io/assets/index-abc.js",
                  abs_path: "https://wafflebase.io/invite/bbb",
                },
              ],
            },
          },
        ],
      },
    } as unknown as Event;

    expect(
      scrubCapabilityTokens(event).exception?.values?.[0].stacktrace?.frames,
    ).toEqual([
      { filename: "https://wafflebase.io/shared/__redacted__" },
      {
        filename: "https://wafflebase.io/assets/index-abc.js",
        abs_path: "https://wafflebase.io/invite/__redacted__",
      },
    ]);
  });

  it("redacts an invite accept request's breadcrumb and span", () => {
    const url = "https://api.example.com/invites/aaa/accept";
    const event = {
      breadcrumbs: [{ category: "fetch", data: { url } }],
      spans: [{ description: `POST ${url}`, data: { "http.url": url } }],
    } as unknown as Event;

    expect(JSON.stringify(scrubCapabilityTokens(event))).not.toContain("aaa");
  });

  it("survives a span with no data or description", () => {
    const event = {
      type: "transaction",
      spans: [{ op: "ui.render" }],
    } as unknown as Event;

    expect(() => scrubCapabilityTokens(event)).not.toThrow();
  });
  it("scrubs a transaction event the same way", () => {
    // The gap that mattered most: `beforeSend` never sees these, and
    // `browserTracingIntegration` emits one per pageload and navigation.
    const event = {
      type: "transaction",
      transaction: "/shared/secret-token",
      request: { url: "https://wafflebase.io/shared/secret-token" },
    } as unknown as Event;

    const scrubbed = scrubCapabilityTokens(event);
    expect(scrubbed.transaction).toBe("/shared/__redacted__");
    expect(scrubbed.request?.url).toBe(
      "https://wafflebase.io/shared/__redacted__",
    );
  });

  it("leaves an event with nothing to redact untouched", () => {
    const event = {
      transaction: "/w/jiyu",
      request: { url: "https://wafflebase.io/w/jiyu" },
    } as Event;

    const scrubbed = scrubCapabilityTokens(event);
    expect(scrubbed.transaction).toBe("/w/jiyu");
    expect(scrubbed.request?.url).toBe("https://wafflebase.io/w/jiyu");
  });

  it("survives an event with no request, transaction or breadcrumbs", () => {
    expect(() => scrubCapabilityTokens({} as Event)).not.toThrow();
  });

  it("returns the same event object, as the hook contract requires", () => {
    const event = { transaction: "/shared/x" } as Event;
    expect(scrubCapabilityTokens(event)).toBe(event);
  });
});

describe("sentry.ts build baseline", () => {
  it("uses no RegExp lookbehind", () => {
    // Not style, and not something a behavioral test can see: `vite.config.ts`
    // pins no `build.target`, so Vite's default `baseline-widely-available`
    // target includes Safari 16.0. Lookbehind landed in 16.4 and esbuild
    // cannot transform regexp syntax, so such a literal ships verbatim — and a
    // regex literal that does not parse is a SyntaxError at MODULE level.
    // `main.tsx` imports this file before it renders anything, so the cost is
    // a blank app on those browsers, not a missed redaction. Read the source
    // rather than the pattern: the hazard is the literal existing at all.
    // `redactUrlsInText` lives in `lib/redact-url.ts`, imported above it.
    for (const file of ["./sentry.ts", "./lib/redact-url.ts"]) {
      const source = readFileSync(path.resolve(__dirname, file), "utf8");
      // Skip the prose that explains the ban, which names the construct.
      const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
      expect(code, file).not.toMatch(/\(\?<[=!]/);
    }
  });
});
