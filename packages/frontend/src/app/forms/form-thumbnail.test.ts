import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFormDefinition, type FormDefinition } from "@wafflebase/core/forms";
import { loadFormThumbnailFonts, renderFormThumbnail } from "./form-thumbnail";

const fonts = vi.hoisted(() => ({ loadFormFonts: vi.fn<(pairing: string, text?: string) => Promise<void>>(() => Promise.resolve()) }));
vi.mock("./fonts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./fonts")>()),
  loadFormFonts: fonts.loadFormFonts,
}));

/**
 * jsdom has no 2D context, so a recording stub stands in: the drawing itself
 * is checked by eye (`render:thumbnails`), what is tested here is which text
 * reaches the card and in which colors.
 */
let drawn: Array<{ text: string; fill: string }>;
let fills: string[];

beforeEach(() => {
  drawn = [];
  fills = [];
  const ctx: Record<string, unknown> = {
    measureText: (text: string) => ({ width: text.length * 10 }),
    fillText(text: string) {
      drawn.push({ text, fill: String(ctx.fillStyle) });
    },
    fill() {
      fills.push(String(ctx.fillStyle));
    },
  };
  const stub = new Proxy(ctx, {
    get: (target, prop: string) => (prop in target ? target[prop] : () => {}),
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => stub as unknown as CanvasRenderingContext2D,
  );
});

afterEach(() => vi.restoreAllMocks());

const FORM: FormDefinition = {
  ...createFormDefinition("Event registration"),
  description: "Save your spot.",
  theme: { preset: "berry" },
  items: [
    { id: "q1", kind: "question", type: "short", title: "Full name", required: true },
    {
      id: "q2",
      kind: "question",
      type: "choice",
      title: "Will you attend?",
      required: false,
      options: [
        { id: "o1", label: "Yes" },
        { id: "o2", label: "No" },
      ],
    },
    { id: "s1", kind: "section", title: "Later page" },
    { id: "q3", kind: "question", type: "short", title: "Second page question", required: false },
  ],
};

describe("renderFormThumbnail", () => {
  it("draws a 16:10 card at the encoder's ceiling", () => {
    const canvas = renderFormThumbnail(FORM);
    expect(canvas?.width).toBe(1280);
    expect(canvas?.height).toBe(800);
  });

  it("draws square boxes where the canvas has no roundRect", () => {
    const rect = vi.fn();
    const stub = HTMLCanvasElement.prototype.getContext.call(
      document.createElement("canvas"),
      "2d",
    ) as unknown as Record<string, unknown>;
    stub.roundRect = undefined;
    stub.rect = rect;
    expect(renderFormThumbnail(FORM)).not.toBeNull();
    expect(rect).toHaveBeenCalled();
  });

  it("draws the title on the theme's header band, then the first page only", () => {
    renderFormThumbnail(FORM);
    const texts = drawn.map((d) => d.text);
    expect(drawn.find((d) => d.text === "Event registration")?.fill).toBe("#FFFFFF");
    expect(fills).toContain("#A63B40"); // berry's header
    expect(texts).toEqual(
      expect.arrayContaining(["Save your spot.", "Full name", " *", "Will you attend?", "Yes", "No"]),
    );
    expect(texts).not.toContain("Later page");
    expect(texts).not.toContain("Second page question");
  });

  it("draws nothing for a blank form", () => {
    expect(renderFormThumbnail(createFormDefinition())).toBeNull();
  });

  it("loads the theme's faces for the text it draws before drawing", async () => {
    await loadFormThumbnailFonts({ ...FORM, theme: { preset: "berry", fonts: "serif-title" } });
    const [pairing, text] = fonts.loadFormFonts.mock.calls[0];
    expect(pairing).toBe("serif-title");
    expect(text).toContain("Event registration");
    expect(text).toContain("Will you attend?");
    expect(text).toContain("Yes");
    expect(text).not.toContain("Second page question");
  });
});
