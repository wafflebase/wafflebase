// @vitest-environment dom-free
import { expect, it } from "vitest";
import { revealAbove } from "@/app/docs/comments/docs-comments-controller";

it("scrolls a covered line above the sheet, once, however often it is told", () => {
  const scroller = { scrollTop: 100 } as HTMLElement;
  const reveal = revealAbove(scroller, 500);
  reveal(600);
  expect(scroller.scrollTop).toBe(100);
  reveal(400);
  expect(scroller.scrollTop).toBe(240);
  reveal(400);
  expect(scroller.scrollTop).toBe(240);
  // The keyboard lifts the sheet further.
  reveal(200);
  expect(scroller.scrollTop).toBe(440);
});
