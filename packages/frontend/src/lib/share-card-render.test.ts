import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/brand-fonts", () => ({
  brandFontsReady: vi.fn(async () => undefined),
}));

import {
  SHARE_CARD_HEIGHT,
  SHARE_CARD_MAX_BYTES,
  SHARE_CARD_TYPES,
  SHARE_CARD_WIDTH,
  renderShareCard,
} from "./share-card";

/**
 * jsdom has no 2D context, so `renderShareCard` draws into this recording
 * fake. `measureText` is deterministic: chars × font size × 0.55.
 */
class FakeContext {
  font = "10px sans-serif";
  fillStyle: unknown = "#000";
  strokeStyle: unknown = "#000";
  letterSpacing = "0px";
  lineWidth = 1;
  lineCap = "butt";
  lineJoin = "miter";
  globalAlpha = 1;
  shadowColor = "";
  shadowBlur = 0;
  shadowOffsetX = 0;
  shadowOffsetY = 0;
  textBaseline = "alphabetic";
  imageSmoothingEnabled = false;
  imageSmoothingQuality = "low";

  texts: Array<{ text: string; x: number; y: number; font: string; fill: unknown }> =
    [];
  images: unknown[][] = [];
  strokedPaths: string[] = [];
  fills = 0;

  fontSize(): number {
    const match = /(\d+(?:\.\d+)?)px/.exec(this.font);
    return match ? Number(match[1]) : 10;
  }
  measureText(text: string) {
    const size = this.fontSize();
    return {
      width: Array.from(text).length * size * 0.55,
      fontBoundingBoxAscent: size * 0.9,
      fontBoundingBoxDescent: size * 0.25,
    };
  }
  fillText(text: string, x: number, y: number) {
    this.texts.push({ text, x, y, font: this.font, fill: this.fillStyle });
  }
  drawImage(...args: unknown[]) {
    this.images.push(args);
  }
  fill() {
    this.fills++;
  }
  stroke(path?: FakePath2D) {
    if (path) this.strokedPaths.push(path.d);
  }
  fillRect() {}
  rect() {}
  clip() {}
  save() {}
  restore() {}
  translate() {}
  rotate() {}
  scale() {}
  beginPath() {}
  closePath() {}
  moveTo() {}
  lineTo() {}
  arc() {}
  arcTo() {}
  setLineDash() {}
}

class FakePath2D {
  constructor(public d: string) {}
}

/** Blob size `toBlob` returns for a quality; set per test. */
let blobSize: (quality: number) => number;
let canvases: Array<{
  width: number;
  height: number;
  ctx: FakeContext;
  calls: Array<{ type: string; quality: number }>;
}>;

beforeEach(() => {
  canvases = [];
  blobSize = () => 1000;
  vi.stubGlobal("Path2D", FakePath2D);
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: vi.fn(async () => []) },
  });
  const realCreate = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((
    tag: string,
    options?: ElementCreationOptions,
  ) => {
    if (tag !== "canvas") return realCreate(tag, options);
    const ctx = new FakeContext();
    const canvas = {
      width: 300,
      height: 150,
      ctx,
      calls: [] as Array<{ type: string; quality: number }>,
      getContext: (kind: string) => (kind === "2d" ? ctx : null),
      toBlob(cb: (blob: Blob | null) => void, type: string, quality: number) {
        canvas.calls.push({ type, quality });
        cb(new Blob([new Uint8Array(blobSize(quality))], { type }));
      },
    };
    canvases.push(canvas);
    return canvas as unknown as HTMLElement;
  }) as typeof document.createElement);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (document as { fonts?: unknown }).fonts;
});

const thumbnail = { width: 800, height: 600 } as unknown as CanvasImageSource & {
  width: number;
  height: number;
};

function drawn(): FakeContext {
  expect(canvases).toHaveLength(1);
  return canvases[0].ctx;
}

const texts = (ctx: FakeContext) => ctx.texts.map((t) => t.text);

describe("renderShareCard", () => {
  it("encodes a 1200×630 JPEG", async () => {
    const blob = await renderShareCard({ title: "Plan", type: "doc" });
    expect(blob.type).toBe("image/jpeg");
    expect(blob.size).toBe(1000);
    expect(canvases[0].width).toBe(SHARE_CARD_WIDTH);
    expect(canvases[0].height).toBe(SHARE_CARD_HEIGHT);
    expect(canvases[0].calls).toEqual([{ type: "image/jpeg", quality: 0.9 }]);
  });

  it("draws layout A with the thumbnail, chip, title and footer", async () => {
    await renderShareCard({
      title: "  Q3   roadmap  ",
      type: "slides",
      thumbnail,
    });
    const ctx = drawn();

    expect(ctx.images).toHaveLength(1);
    const [image, x, y, w, h] = ctx.images[0] as [unknown, number, number, number, number];
    expect(image).toBe(thumbnail);
    // Window frame body starts right of the text column; cover keeps 4:3.
    expect(x).toBeGreaterThan(600);
    expect(y).toBeGreaterThan(80);
    expect(w / h).toBeCloseTo(800 / 600);

    const all = texts(ctx);
    expect(all).toContain("Wafflebase");
    expect(all).toContain("PRESENTATION");
    expect(all).not.toContain("SHARED PRESENTATION");
    expect(all).toContain("Q3 roadmap");
    expect(all).toContain("Shared on Wafflebase · Open without signing in");
    // Chip label in the type's color; the chip icon is stroked.
    const chip = ctx.texts.find((t) => t.text === "PRESENTATION")!;
    expect(chip.fill).toBe(SHARE_CARD_TYPES.slides.fg);
    expect(ctx.strokedPaths).toEqual([...SHARE_CARD_TYPES.slides.icon]);
  });

  it("wraps a long title over several lines in layout A", async () => {
    const title = "Team offsite agenda and notes";
    await renderShareCard({ title, type: "doc", thumbnail });
    const ctx = drawn();
    const titleLines = ctx.texts.filter((t) => t.font.startsWith("700 "));
    expect(titleLines.length).toBeGreaterThan(1);
    expect(titleLines.length).toBeLessThanOrEqual(3);
    expect(titleLines.map((t) => t.text).join(" ")).toBe(title);
    expect(titleLines[0].font).toMatch(/^700 68px /);
    // Lines go top-down at the same x.
    for (let i = 1; i < titleLines.length; i++) {
      expect(titleLines[i].y).toBeGreaterThan(titleLines[i - 1].y);
      expect(titleLines[i].x).toBe(titleLines[0].x);
    }
  });

  it("ellipsizes a title that overflows three lines at the smallest size", async () => {
    const title = "A considerably longer document title that cannot fit on one line";
    await renderShareCard({ title, type: "doc", thumbnail });
    const titleLines = drawn().texts.filter((t) => t.font.startsWith("700 "));
    expect(titleLines).toHaveLength(3);
    expect(titleLines[0].font).toMatch(/^700 48px /);
    expect(titleLines[2].text.endsWith("…")).toBe(true);
  });

  it("draws layout D without a thumbnail: icon panel and the page host", async () => {
    await renderShareCard({ title: "Budget", type: "sheet" });
    const ctx = drawn();

    expect(ctx.images).toHaveLength(0);
    expect(ctx.strokedPaths).toEqual([...SHARE_CARD_TYPES.sheet.icon]);
    const all = texts(ctx);
    expect(all).toContain("Wafflebase");
    expect(all).toContain("SHARED SPREADSHEET");
    expect(all).toContain("Budget");
    expect(all).toContain("Open it in your browser, no account needed.");
    expect(window.location.host).not.toBe("");
    expect(all).toContain(window.location.host);
    expect(all).not.toContain("Shared on Wafflebase · Open without signing in");
  });

  it("prints the passed host on layout D", async () => {
    await renderShareCard({ title: "Budget", type: "sheet", host: "docs.example.com" });
    expect(texts(drawn())).toContain("docs.example.com");
  });

  it("treats a zero-sized thumbnail as none", async () => {
    await renderShareCard({
      title: "Budget",
      type: "doc",
      thumbnail: { width: 0, height: 0 } as unknown as typeof thumbnail,
    });
    const ctx = drawn();
    expect(ctx.images).toHaveLength(0);
    expect(texts(ctx)).toContain("SHARED DOCUMENT");
  });

  it("draws Untitled for a blank title", async () => {
    await renderShareCard({ title: "   ", type: "note" });
    expect(texts(drawn())).toContain("Untitled");
  });

  it.each([
    ["sheet", "SPREADSHEET"],
    ["doc", "DOCUMENT"],
    ["slides", "PRESENTATION"],
    ["note", "NOTE"],
    ["board", "BOARD"],
    ["pdf", "PDF"],
    ["image", "IMAGE"],
    ["file", "FILE"],
    ["spreadsheet-v9", "FILE"],
    ["toString", "FILE"],
  ])("labels type %s as %s", async (type, label) => {
    await renderShareCard({ title: "T", type });
    expect(texts(drawn())).toContain(`SHARED ${label}`);
    canvases = [];
    await renderShareCard({ title: "T", type, thumbnail });
    expect(texts(drawn())).toContain(label);
  });

  it("steps JPEG quality down until the card fits the byte limit", async () => {
    blobSize = (q) => (q > 0.75 ? SHARE_CARD_MAX_BYTES + 1 : SHARE_CARD_MAX_BYTES);
    const blob = await renderShareCard({ title: "Big", type: "doc", thumbnail });
    expect(canvases[0].calls.map((c) => c.quality)).toEqual([0.9, 0.82, 0.72]);
    expect(canvases[0].calls.every((c) => c.type === "image/jpeg")).toBe(true);
    expect(blob.size).toBe(SHARE_CARD_MAX_BYTES);
  });

  it("throws when no quality fits the byte limit", async () => {
    blobSize = () => SHARE_CARD_MAX_BYTES + 1;
    await expect(renderShareCard({ title: "Huge", type: "doc" })).rejects.toThrow(
      "Share card does not fit its byte limit",
    );
    expect(canvases[0].calls.map((c) => c.quality)).toEqual([
      0.9, 0.82, 0.72, 0.6, 0.45,
    ]);
  });
});
