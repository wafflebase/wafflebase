import { resolveFontFamily, SYMBOL_FONT, SYMBOL_FONTS } from "@wafflebase/docs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deckFontAliases,
  onFontsLoaded,
  type DeckFont,
  type Meta,
  type SlidesDocument,
} from "@wafflebase/slides";
import { fontUrl } from "@/api/fonts";
import { ensureFontLink } from "@/components/text-formatting/font-catalog";
import { ensureDeckFonts, loadDeckFonts, trackDeckFonts } from "./deck-fonts";

const ID = (n: number) => `/fonts/0b9f3f0e-1111-4222-8333-44445555666${n}.ttf`;

class FakeFace {
  status = "unloaded";
  settle!: () => void;
  loaded: Promise<unknown>;
  constructor(
    readonly family: string,
    readonly source: string,
    readonly descriptors: { weight?: string; style?: string },
  ) {
    if (descriptors.weight === "9999") throw new SyntaxError("bad weight");
    this.loaded = new Promise((resolve, reject) => {
      this.settle = () => {
        const ok = !this.source.includes(ID(9));
        this.status = ok ? "loaded" : "error";
        if (ok) resolve(this);
        else reject(new Error("bad font"));
      };
    });
  }
}

/** Loads like the browser: a face downloads when `load` matches its family. */
class FakeFontSet extends EventTarget {
  faces = new Set<FakeFace>();
  /** Requested font files, in order. */
  fetched: string[] = [];
  auto = true;
  load = vi.fn<(font: string, text?: string) => Promise<unknown[]>>(async (font) => {
    const hit = [...this.faces].filter((f) => font.includes(`'${f.family}'`));
    for (const f of hit) {
      if (f.status !== "unloaded") continue;
      f.status = "loading";
      this.fetched.push(f.source.match(/\/fonts\/[^"]+/)![0]);
      if (this.auto) f.settle();
    }
    return Promise.all(hit.map((f) => f.loaded));
  });
  add(f: FakeFace) { this.faces.add(f); }
  delete(f: FakeFace) { return this.faces.delete(f); }
}

let fonts: FakeFontSet;
const sources = () => [...fonts.faces].map((f) => f.source.match(/\/fonts\/[^"]+/)![0]);
const links = () => [...document.head.querySelectorAll("link")];
const tick = () => new Promise((r) => setTimeout(r, 0));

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
  it("registers each face once and removes it with the last holder", () => {
    const meta = { fonts: [{ family: "Brand Bold", src: ID(1), weight: "1 1000" }] };
    const a = ensureDeckFonts(meta);
    const b = ensureDeckFonts(meta);
    expect(fonts.faces.size).toBe(1);
    expect([...fonts.faces][0].descriptors).toEqual({ weight: "1 1000" });
    a.release();
    a.release();
    expect(fonts.faces.size).toBe(1);
    b.release();
    expect(fonts.faces.size).toBe(0);
  });

  it("registers no face under a name the page or another document could use", () => {
    const list = (n: number): DeckFont[] => [{ family: "Inter", src: ID(n) }];
    const a = ensureDeckFonts({ fonts: list(1) });
    const b = ensureDeckFonts({ fonts: list(2) });
    const names = [...fonts.faces].map((f) => f.family);
    expect(names).toEqual([
      deckFontAliases(list(1)).get("inter"), deckFontAliases(list(2)).get("inter"),
    ]);
    expect(new Set(names).size).toBe(2);
    expect(names).not.toContain("Inter");
    a.release();
    b.release();
  });

  it("leaves the web catalog alone", async () => {
    const hold = ensureDeckFonts({ fonts: [{ family: "Montserrat", src: ID(1) }] });
    await ensureFontLink("Montserrat");
    expect(links()).toHaveLength(1);
    hold.release();
  });

  it("links the symbol fonts on first use and repaints once they are there", async () => {
    const repaint = vi.fn();
    const off = onFontsLoaded(repaint);
    resolveFontFamily("Arial");
    expect(links()).toHaveLength(0);
    resolveFontFamily(SYMBOL_FONT);
    expect(links()).toHaveLength(SYMBOL_FONTS.length);
    expect(repaint).not.toHaveBeenCalled();
    for (const link of links()) link.dispatchEvent(new Event("load"));
    await tick();
    expect(repaint).toHaveBeenCalledTimes(1);
    off();
  });

  it("links a catalog font when text first names it, and nothing for other families", () => {
    resolveFontFamily("Poppins");
    resolveFontFamily("Verdana");
    resolveFontFamily("Some Private Face");
    resolveFontFamily("Roboto");
    expect(links().map((l) => l.dataset.wafflebaseFont)).toEqual(["Poppins"]);
  });

  it("skips descriptors the browser refuses and keeps the rest", () => {
    const hold = ensureDeckFonts({
      fonts: [{ family: "A", src: ID(1), weight: "9999" }, { family: "B", src: ID(2) }],
    });
    expect(sources()).toEqual([ID(2)]);
    hold.release();
  });

  it("never fetches a src a collaborator pointed elsewhere", () => {
    const hold = ensureDeckFonts({ fonts: [{ family: "X", src: "https://evil.example/x.ttf" }] });
    expect(fonts.faces.size).toBe(0);
    hold.release();
  });

  it("announces each face as it arrives, and drops one that fails", async () => {
    const hold = ensureDeckFonts({ fonts: [{ family: "A", src: ID(1) }, { family: "B", src: ID(9) }] });
    const repaint = vi.fn();
    const off = onFontsLoaded(repaint);
    const [a, b] = fonts.faces;
    a.settle();
    await tick();
    expect(repaint).toHaveBeenCalledTimes(1);
    b.settle();
    await tick();
    expect(sources()).toEqual([ID(1)]);
    off();
    hold.release();
  });
});

describe("trackDeckFonts", () => {
  /** One slide per family. */
  const slidesOf = (families: string[], list: DeckFont[]) => {
    const doc = deck({ fonts: list });
    doc.slides = families.map((family, i) => ({
      ...doc.slides[0], id: `s${i}`,
      elements: [{ id: "e", type: "text", data: { blocks: [{
        id: "b", type: "paragraph", inlines: [{ text: "x", style: { fontFamily: family } }],
      }] } }],
    })) as never;
    return doc;
  };
  const track = (doc: SlidesDocument, currentId?: string) => {
    const state = { currentId, change: () => {}, move: () => {} };
    const stop = trackDeckFonts(
      {
        read: () => doc, readMeta: () => doc.meta,
        onChange: (cb) => { state.change = cb; return () => {}; },
      },
      {
        getCurrentSlideId: () => state.currentId,
        onCurrentSlideChange: (cb) => { state.move = cb; return () => {}; },
      },
    );
    return { state, stop };
  };
  const list = ["A", "B", "C", "D", "E", "Unused"].map((family, i) => ({ family, src: ID(i) }));

  it("loads the current slide and its neighbours, then outwards, never the unused", async () => {
    fonts.auto = false;
    const { stop } = track(slidesOf(["A", "B", "C", "D", "E"], list), "s3");
    expect(fonts.fetched).toEqual([ID(2), ID(3), ID(4)]);
    // Not even connected: thumbnails painting them would request them.
    expect(sources()).toEqual([ID(2), ID(3), ID(4)]);
    fonts.auto = true;
    fonts.faces.forEach((f) => f.settle());
    await tick();
    expect(fonts.fetched).toEqual([ID(2), ID(3), ID(4), ID(1), ID(0)]);
    // Connected all the same: typed text may start using it.
    expect(sources()).toContain(ID(5));
    stop();
    expect(fonts.faces.size).toBe(0);
  });

  it("fetches for the slide the user moves to without waiting its turn", () => {
    fonts.auto = false;
    const { state, stop } = track(slidesOf(["A", "B", "C", "D", "E"], list), "s0");
    expect(fonts.fetched).toEqual([ID(0), ID(1)]);
    state.currentId = "s4";
    state.move();
    expect(fonts.fetched).toEqual([ID(0), ID(1), ID(3), ID(4)]);
    stop();
  });

  it("follows meta.fonts until torn down", () => {
    const doc = slidesOf(["A", "B"], []);
    const { state, stop } = track(doc);
    expect(sources()).toEqual([]);
    doc.meta.fonts = [{ family: "A", src: ID(1) }];
    state.change();
    doc.meta.fonts = [{ family: "B", src: ID(2) }];
    state.change();
    expect(sources()).toEqual([ID(2)]);
    stop();
    expect(sources()).toEqual([]);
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

  it("waits for the embedded faces the deck paints with, and holds them until released", async () => {
    fonts.auto = false;
    const done = vi.fn();
    const run = loadDeckFonts(deck(
      { fonts: [{ family: "Montserrat", src: ID(1) }, { family: "Unused", src: ID(2) }] },
      [{ text: "a", style: { fontFamily: "Montserrat" } }],
    )).then((release) => { done(); return release; });
    await tick();
    expect(done).not.toHaveBeenCalled();
    expect(fonts.fetched).toEqual([ID(1)]);
    // The deck has the font, so the catalog's is not requested.
    expect(links().some((l) => l.href.includes("Montserrat"))).toBe(false);
    fonts.faces.forEach((f) => f.settle());
    (await run)();
    expect(fonts.faces.size).toBe(0);
  });
});
