// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import yorkie from "@yorkie-js/sdk";
import type { DeckFont } from "@wafflebase/slides";
import { boardRootToSlidesDocument } from "@/components/history/snapshot-adapters";
import type { BoardPresence, YorkieBoardRoot } from "@/types/board-document";
import { YorkieBoardStore } from "./yorkie-board-store";

const font = (family: string, n: number, weight?: string): DeckFont => ({
  family,
  src: `/fonts/00000000-0000-4000-8000-${String(n).padStart(12, "0")}.ttf`,
  ...(weight && { weight }),
});

function makeStore(meta: object = {}) {
  const doc = new yorkie.Document<YorkieBoardRoot, BoardPresence>(`b-${Math.random()}`);
  doc.update((r) => {
    r.meta = { title: "B", ...meta };
    r.elements = [];
  });
  return new YorkieBoardStore(doc);
}

describe("board fonts", () => {
  it("stores pasted fonts with the pasted elements, in one undo step", () => {
    const store = makeStore();
    store.batch(() => store.addDeckFonts([font("Brand", 1)]));
    store.batch(() => {
      store.addElement("board", {
        type: "shape",
        frame: { x: 0, y: 0, w: 10, h: 10, rotation: 0 },
        data: { kind: "rect" },
      });
      store.addDeckFonts([font("brand", 3), font("Other", 2, "700")]);
    });
    const both = [font("Brand", 1), font("Other", 2, "700")];
    expect(store.read().meta.fonts).toEqual(both);
    expect(store.readMeta().fonts).toEqual(both);
    store.undo();
    expect(store.read().meta.fonts).toEqual([font("Brand", 1)]);
    expect(store.read().slides[0].elements).toHaveLength(0);
  });

  it("neither writes nor reads an entry that is not a stored font", () => {
    const evil = { family: "Evil", src: "https://attacker.example/x.ttf" };
    const store = makeStore();
    store.batch(() => store.addDeckFonts([evil]));
    expect(store.read().meta).not.toHaveProperty("fonts");
    expect(makeStore({ fonts: [evil, font("Ok", 1)] }).read().meta.fonts).toEqual([font("Ok", 1)]);
  });

  it("keeps the fonts in a revision preview", () => {
    const doc = boardRootToSlidesDocument({ meta: { title: "B", fonts: [font("Brand", 1)] }, elements: [] });
    expect(doc.meta.fonts).toEqual([font("Brand", 1)]);
  });
});
