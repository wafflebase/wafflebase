import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  fetchRecordViews,
  getVisitorId,
  newSessionId,
  sendMemberViewEvents,
  sendViewEvents,
  setRecordViews,
} from "./analytics";

describe("analytics id helpers", () => {
  beforeEach(() => {
    const store: Record<string, string> = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    });
  });
  it("persists a stable visitor id across calls", () => {
    const a = getVisitorId();
    const b = getVisitorId();
    expect(a).toBe(b);
    expect(a).toMatch(/[0-9a-f-]{36}/);
  });
  it("mints a fresh session id each call", () => {
    expect(newSessionId()).not.toBe(newSessionId());
  });
});

describe("event senders", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubTransports(beaconQueued = true) {
    const store: Record<string, string> = { wb_visitor_id: "v-local" };
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    });
    const sendBeacon = vi.fn<(url: string, body: Blob) => boolean>(
      () => beaconQueued,
    );
    Object.defineProperty(navigator, "sendBeacon", {
      configurable: true,
      value: sendBeacon,
    });
    const fetchMock = vi.fn<
      (url: string, init?: RequestInit) => Promise<Response>
    >(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal("fetch", fetchMock);
    return { sendBeacon, fetchMock };
  }

  it("posts a member event by keepalive fetch with the session cookie", () => {
    const { sendBeacon, fetchMock } = stubTransports();
    sendMemberViewEvents({
      documentId: "doc-1",
      sessionId: "s-1",
      eventType: "open",
      target: "tab-2",
    });
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/internal\/analytics\/member-view-events$/);
    expect(init).toMatchObject({
      method: "POST",
      credentials: "include",
      keepalive: true,
      headers: { "Content-Type": "text/plain" },
    });
    expect(JSON.parse(init!.body as string)).toEqual({
      documentId: "doc-1",
      events: [
        {
          sessionId: "s-1",
          eventType: "open",
          target: "tab-2",
        },
      ],
    });
  });

  it("closes a member session by beacon, as text/plain", async () => {
    const { sendBeacon, fetchMock } = stubTransports();
    sendMemberViewEvents({
      documentId: "doc-1",
      sessionId: "s-1",
      eventType: "close",
      beacon: true,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    const [url, blob] = sendBeacon.mock.calls[0];
    expect(url).toMatch(/\/internal\/analytics\/member-view-events$/);
    expect(blob.type).toBe("text/plain");
    // jsdom's Blob has no text(); FileReader reads it.
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsText(blob);
    });
    expect(JSON.parse(text)).toEqual({
      documentId: "doc-1",
      events: [{ sessionId: "s-1", eventType: "close" }],
    });
  });

  it("falls back to fetch when the beacon is refused", () => {
    const { sendBeacon, fetchMock } = stubTransports(false);
    sendMemberViewEvents({
      documentId: "doc-1",
      sessionId: "s-1",
      eventType: "close",
      beacon: true,
    });
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps share events on the share ingest", () => {
    const { fetchMock } = stubTransports();
    sendViewEvents({
      shareToken: "tok",
      sessionId: "s-1",
      visitorId: "v-1",
      eventType: "heartbeat",
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/internal\/analytics\/view-events$/);
    expect(JSON.parse(init!.body as string)).toEqual({
      shareToken: "tok",
      events: [{ sessionId: "s-1", visitorId: "v-1", eventType: "heartbeat" }],
    });
  });

  it("never throws when the transport does", () => {
    stubTransports();
    vi.stubGlobal("fetch", () => {
      throw new Error("offline");
    });
    expect(() =>
      sendMemberViewEvents({
        documentId: "d",
        sessionId: "s",
        eventType: "open",
      }),
    ).not.toThrow();
  });
});

describe("record-views setting", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the setting", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json({ recordViews: false }))),
    );
    await expect(fetchRecordViews()).resolves.toBe(false);
  });

  it("is null against a backend without it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(null, { status: 404 }))),
    );
    await expect(fetchRecordViews()).resolves.toBeNull();
  });

  it("puts the new value", async () => {
    const fetchMock = vi.fn<
      (url: string, init?: RequestInit) => Promise<Response>
    >(() => Promise.resolve(Response.json({ recordViews: true })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(setRecordViews(true)).resolves.toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/analytics\/record-views$/);
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(init!.body as string)).toEqual({ recordViews: true });
  });
});
