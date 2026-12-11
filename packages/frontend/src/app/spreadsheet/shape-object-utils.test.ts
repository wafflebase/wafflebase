import { describe, expect, it } from "vitest";
import type { SheetShape } from "@wafflebase/sheets";
import type { Element } from "@wafflebase/slides";
import {
  applyShapePatch,
  fitShapeElement,
  parseShapeElement,
  shapeCanvasScale,
  shapeElementJson,
  shapePaintPadding,
  SHAPE_CANVAS_MAX_AREA,
  SHAPE_CANVAS_MAX_SIDE,
  SHAPE_PAINT_BLEED,
} from "./shape-object-utils";

const FRAME = { x: 0, y: 0, w: 100, h: 50, rotation: 0 };

function rect(frame = FRAME): Element {
  return {
    id: "s1",
    type: "shape",
    frame,
    data: { kind: "rect" },
  } as unknown as Element;
}

function shape(overrides: Partial<SheetShape> = {}): SheetShape {
  return {
    id: "shape-1",
    anchor: "B2",
    offsetX: 4,
    offsetY: 6,
    width: 100,
    height: 50,
    element: rect() as unknown as SheetShape["element"],
    ...overrides,
  };
}

describe("fitShapeElement", () => {
  it("returns the element untouched when it already fills the box", () => {
    const element = rect();
    expect(fitShapeElement(element, 100, 50)).toBe(element);
  });

  it("resizes the frame to the box, keeping rotation and flips", () => {
    const element = rect({ ...FRAME, rotation: 0.5, flipH: true } as never);
    const fitted = fitShapeElement(element, 200, 80);
    expect(fitted.frame).toEqual({
      x: 0,
      y: 0,
      w: 200,
      h: 80,
      rotation: 0.5,
      flipH: true,
    });
    // The input is not mutated: it may be a live CRDT value.
    expect(element.frame.w).toBe(100);
  });

  it("pins a group's child space so resizing scales its children", () => {
    const group = {
      id: "g",
      type: "group",
      frame: FRAME,
      data: { children: [] },
    } as unknown as Element;
    const fitted = fitShapeElement(group, 200, 100);
    expect(fitted.frame.w).toBe(200);
    expect((fitted as { data: { refSize: unknown } }).data.refSize).toEqual({
      w: 100,
      h: 50,
    });
  });

  it("keeps a group's existing child space", () => {
    const group = {
      id: "g",
      type: "group",
      frame: FRAME,
      data: { children: [], refSize: { w: 10, h: 5 } },
    } as unknown as Element;
    const fitted = fitShapeElement(group, 200, 100);
    expect((fitted as { data: { refSize: unknown } }).data.refSize).toEqual({
      w: 10,
      h: 5,
    });
  });

  it("scales a connector's free endpoints with the box", () => {
    const connector = {
      id: "c",
      type: "connector",
      frame: FRAME,
      routing: "straight",
      start: { kind: "free", x: 0, y: 50 },
      end: { kind: "free", x: 100, y: 0 },
      arrowheads: {},
    } as unknown as Element;
    const fitted = fitShapeElement(connector, 200, 100) as unknown as {
      start: unknown;
      end: unknown;
      frame: { w: number; h: number };
    };
    expect(fitted.start).toEqual({ kind: "free", x: 0, y: 100 });
    expect(fitted.end).toEqual({ kind: "free", x: 200, y: 0 });
    expect(fitted.frame.w).toBe(200);
  });

  it("does not stretch a flat connector across its zero axis", () => {
    const connector = {
      id: "c",
      type: "connector",
      frame: { ...FRAME, h: 0 },
      routing: "straight",
      start: { kind: "free", x: 0, y: 0 },
      end: { kind: "free", x: 100, y: 0 },
      arrowheads: {},
    } as unknown as Element;
    const fitted = fitShapeElement(connector, 50, 20) as unknown as {
      end: unknown;
    };
    expect(fitted.end).toEqual({ kind: "free", x: 50, y: 0 });
  });
});

describe("shapePaintPadding", () => {
  it("bleeds by a fixed margin for an unrotated shape", () => {
    expect(shapePaintPadding(100, 50, 0)).toEqual({
      x: SHAPE_PAINT_BLEED,
      y: SHAPE_PAINT_BLEED,
    });
  });

  it("grows to fit a rotated shape's bounding box", () => {
    // A quarter turn swaps the axes: 100x50 paints as 50x100.
    const pad = shapePaintPadding(100, 50, Math.PI / 2);
    expect(pad.x).toBeCloseTo(SHAPE_PAINT_BLEED);
    expect(pad.y).toBeCloseTo(SHAPE_PAINT_BLEED + 25);
  });
});

describe("applyShapePatch", () => {
  it("moves the anchor and offsets without touching the element", () => {
    const target = shape();
    const element = target.element;
    applyShapePatch(target, { anchor: "C3", offsetX: 1, offsetY: 2 });
    expect(target).toMatchObject({ anchor: "C3", offsetX: 1, offsetY: 2 });
    expect(target.element).toBe(element);
  });

  it("refits the element frame when the size changes", () => {
    const target = shape();
    applyShapePatch(target, { width: 300, height: 90 });
    expect(target.width).toBe(300);
    expect(target.height).toBe(90);
    expect((target.element as unknown as Element).frame).toMatchObject({
      w: 300,
      h: 90,
    });
  });

  it("detaches a CRDT element through its JSON form before refitting", () => {
    const plain = rect();
    const proxy = { toJSON: () => JSON.stringify(plain) };
    const target = shape({
      element: proxy as unknown as SheetShape["element"],
    });
    applyShapePatch(target, { width: 120 });
    expect(target.element).not.toBe(proxy);
    expect((target.element as unknown as Element).frame).toMatchObject({
      w: 120,
      h: 50,
    });
  });
});

describe("shapeCanvasScale", () => {
  it("uses the device pixel ratio when the backing store fits", () => {
    expect(shapeCanvasScale(400, 300, 2)).toBe(2);
  });

  it("caps the backing store at the canvas area limit", () => {
    // 3000x3000 CSS px at 2x would be 36M pixels.
    const scale = shapeCanvasScale(3000, 3000, 2);
    expect(scale).toBeLessThan(2);
    expect(3000 * scale * 3000 * scale).toBeLessThanOrEqual(SHAPE_CANVAS_MAX_AREA);
  });

  it("caps each side at the canvas side limit", () => {
    const scale = shapeCanvasScale(20000, 10, 1);
    expect(20000 * scale).toBeLessThanOrEqual(SHAPE_CANVAS_MAX_SIDE);
  });

  it("never returns a non-positive scale for an empty box", () => {
    expect(shapeCanvasScale(0, 0, 2)).toBe(2);
  });
});

describe("parseShapeElement", () => {
  it("parses a stored element", () => {
    const json = shapeElementJson({ type: "shape", id: "e1", frame: FRAME });
    expect(parseShapeElement(json)).toMatchObject({ type: "shape", id: "e1" });
  });

  it("returns null for a missing or malformed element", () => {
    expect(parseShapeElement(shapeElementJson(undefined))).toBeNull();
    expect(parseShapeElement(shapeElementJson(null))).toBeNull();
    expect(parseShapeElement(shapeElementJson("shape"))).toBeNull();
    expect(parseShapeElement(shapeElementJson({ id: "no-type" }))).toBeNull();
    expect(parseShapeElement("{not json")).toBeNull();
  });
});
