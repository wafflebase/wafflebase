// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SlidesEditor, SlidesStore } from "@wafflebase/slides";
import { useSlideTheme } from "@/app/slides/use-slide-theme";

describe("useSlideTheme", () => {
  it("follows the current slide to the master and its theme", () => {
    const doc = {
      meta: { themeId: "a", masterId: "m1" },
      themes: ["a", "b"].map((id) => ({ id, colors: {}, fonts: {} })),
      masters: [{ id: "m1", themeId: "a" }, { id: "m2", themeId: "b" }],
      slides: [{ id: "s1" }, { id: "s2", masterId: "m2" }],
    };
    let current = "s1";
    let moved = () => {};
    const store = { read: () => doc } as unknown as SlidesStore;
    const editor = {
      getCurrentSlideId: () => current,
      onCurrentSlideChange: (cb: () => void) => ((moved = cb), () => {}),
    } as unknown as SlidesEditor;

    const { result } = renderHook(() => useSlideTheme(store, editor));
    expect(result.current.activeTheme?.id).toBe("a");
    expect(result.current.currentMasterId).toBe("m1");
    current = "s2";
    act(() => moved());
    expect(result.current.activeTheme?.id).toBe("b");
    expect(result.current.currentMasterId).toBe("m2");
  });
});
