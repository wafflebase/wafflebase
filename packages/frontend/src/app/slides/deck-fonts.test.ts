import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meta, SlidesDocument } from "@wafflebase/slides";
import { fontUrl } from "@/api/fonts";
import {
  embeddedFontReady,
  holdEmbeddedFonts,
} from "@/components/text-formatting/embedded-fonts";
import { ensureFontLink } from "@/components/text-formatting/font-catalog";
import { ensureDeckFonts, loadDeckFonts, onFontsLoaded, trackDeckFonts } from "./deck-fonts";

const ID = (n: number) => `/fonts/0b9f3f0e-1111-4222-8333-44445555666${n}.ttf`;

class FakeFace {
  status = "unloaded";
  constructor(
    readonly family: string,
    readonly source: string,
    readonly descriptors: { weight?: string; style?: string },
  ) {}
  load = vi.fn(async () => {
    if (this.source.includes("broken")) {
      this.status = "error";
      throw new Error("bad font");
    }
    this.status = "loaded";
    return this;
  });
}

class FakeFontSet extends EventTarget {
  faces = new Set<FakeFace>();
  load = vi.fn<(font: string, text?: string) => Promise<unknown[]>>(async () => []);
  add(f: FakeFace) { this.faces.add(f); }
  delete(f: FakeFace) { return this.faces.delete(f); }
}

let fonts: FakeFontSet;
const families = () => [...fonts.faces].map((f) => f.family);
const links = () => [...document.head.querySelectorAll("link")];

beforeEach(() => {
  fonts = new FakeFontSet();
  Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
  vi.stubGlobal("FontFace", FakeFace);
  // jsdom never loads stylesheets: settle links at once.
  vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
    HTMLHeadElement.prototype.append.call(document.head, node);
    queueMicrotask(() => node.dispatchEvent(new Event("load")));
    return node;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head.innerHTML = "";
  delete (document as unknown as { fonts?: unknown }).fonts;
});

const deck = (over: Partial<Meta>, inlines: unknown[] = []) =>
  ({
    meta: { title: "t", themeId: "x", masterId: "x", ...over },
    themes: [], masters: [], layouts: [], guides: [],
    slides: [{
      id: "s", layoutId: "blank", background: {}, notes: [],
      elements: [{ id: "e", type: "text", data: { blocks: [{ id: "b", type: "paragraph", inlines }] } }],
    }],
  }) as unknown as SlidesDocument;

describe("fontUrl", () => {
  it("resolves our own font route and nothing else", () => {
    expect(fontUrl(ID(1))).toMatch(new RegExp(`${ID(1)}$`));
    for (const src of [
      "https://evil.example" + ID(1), "//evil.example" + ID(1), "blob:x", "/images/a.png",
      `${ID(1)}"),url("https://evil.example`,
    ]) {
      expect(fontUrl(src)).toBeNull();
    }
  });
});

describe("ensureDeckFonts", () => {
  it("registers each face once and removes it with the last holder", async () => {
    const meta = { fonts: [{ family: "Brand Bold", src: ID(1), weight: "1 1000" }] };
    const a = ensureDeckFonts(meta);
    const b = ensureDeckFonts(meta);
    await Promise.all([a.ready, b.ready]);
    expect(fonts.faces.size).toBe(1);
    const [face] = fonts.faces;
    expect(face.descriptors).toEqual({ weight: "1 1000" });
    expect(face.load).toHaveBeenCalledTimes(1);
    a.release();
    a.release();
    expect(fonts.faces.size).toBe(1);
    b.release();
    expect(fonts.faces.size).toBe(0);
  });

  it("keeps two decks' files for one family apart, the newest last", () => {
    const a = ensureDeckFonts({ fonts: [{ family: "Brand", src: ID(1) }] });
    const b = ensureDeckFonts({ fonts: [{ family: "Brand", src: ID(2) }] });
    expect([...fonts.faces].map((f) => f.source.includes(ID(2)))).toEqual([false, true]);
    b.release();
    expect(fonts.faces.size).toBe(1);
    a.release();
  });

  it("skips a family the browser refuses and keeps the rest", () => {
    vi.stubGlobal("FontFace", class extends FakeFace {
      constructor(family: string, source: string, descriptors: object) {
        if (family.includes(";")) throw new SyntaxError("bad family");
        super(family, source, descriptors);
      }
    });
    const hold = ensureDeckFonts({
      fonts: [{ family: "a;b}", src: ID(1) }, { family: "Brand", src: ID(2) }],
    });
    expect(families()).toEqual(["Brand"]);
    hold.release();
    expect(fonts.faces.size).toBe(0);
  });

  it("never fetches a src a collaborator pointed elsewhere", () => {
    const hold = ensureDeckFonts({ fonts: [{ family: "X", src: "https://evil.example/x.ttf" }] });
    expect(fonts.faces.size).toBe(0);
    hold.release();
  });

  it("drops a face that fails to load, without rejecting", async () => {
    const hold = holdEmbeddedFonts([{ family: "Bad", src: "broken" }], (s) => s);
    await hold.ready;
    expect(fonts.faces.size).toBe(0);
    expect(embeddedFontReady("Bad")).toBeNull();
    hold.release();
  });

  it("puts an embedded family above the web catalog", async () => {
    const hold = ensureDeckFonts({ fonts: [{ family: "Montserrat", src: ID(1) }] });
    await ensureFontLink("Montserrat");
    expect(links()).toHaveLength(0);
    hold.release();
    await ensureFontLink("Montserrat");
    expect(links()).toHaveLength(1);
  });
});

describe("trackDeckFonts", () => {
  it("follows meta.fonts until torn down", () => {
    const meta = { title: "", themeId: "", masterId: "" } as Meta;
    let notify = () => {};
    const off = vi.fn();
    const stop = trackDeckFonts({
      readMeta: () => meta,
      onChange: (cb) => { notify = cb; return off; },
    });
    expect(families()).toEqual([]);
    meta.fonts = [{ family: "A", src: ID(1) }];
    notify();
    meta.fonts = [{ family: "B", src: ID(2) }];
    notify();
    expect(families()).toEqual(["B"]);
    stop();
    expect(families()).toEqual([]);
    expect(off).toHaveBeenCalled();
  });
});

describe("loadDeckFonts", () => {
  it("loads the resolved fallback stack with the deck's characters, weight and style", async () => {
    await loadDeckFonts(deck({}, [
      { text: "안녕 a", style: { fontFamily: "Brand", bold: true, italic: true } },
      { text: "z", style: {} },
    ]));
    const calls = fonts.load.mock.calls;
    expect(calls).toContainEqual([
      expect.stringMatching(/^italic bold 16px 'Brand', 'Noto Sans KR'/), "안녕 a",
    ]);
    expect(calls).toContainEqual([expect.stringMatching(/^16px 'Arial', 'Noto Sans KR'/), "z"]);
    // The fallback's stylesheet is requested even though no run names it.
    expect(links().some((l) => l.href.includes("Noto%20Sans%20KR"))).toBe(true);
  });

  it("survives a font that fails and one that never settles", async () => {
    vi.useFakeTimers();
    try {
      fonts.load
        .mockRejectedValueOnce(new Error("no"))
        .mockImplementation(() => new Promise(() => {}));
      const done = vi.fn();
      const run = loadDeckFonts(deck({}, [
        { text: "a", style: { fontFamily: "A" } }, { text: "b", style: { fontFamily: "B" } },
      ])).then(done);
      await vi.advanceTimersByTimeAsync(30_000);
      await run;
      expect(done).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the deck's embedded fonts until released", async () => {
    const release = await loadDeckFonts(deck({ fonts: [{ family: "Brand", src: ID(1) }] }));
    expect(families()).toEqual(["Brand"]);
    release();
    expect(families()).toEqual([]);
  });
});

describe("onFontsLoaded", () => {
  it("repaints on loadingdone until removed", () => {
    const repaint = vi.fn();
    const off = onFontsLoaded(repaint);
    fonts.dispatchEvent(new Event("loadingdone"));
    off();
    fonts.dispatchEvent(new Event("loadingdone"));
    expect(repaint).toHaveBeenCalledTimes(1);
  });
});
