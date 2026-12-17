import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  DEFAULT_LOCALE,
  findUntranslated,
  setLocale,
} from "@wafflebase/core/i18n";
import {
  BUILT_IN_THEMES,
  defaultLight,
  getBuiltInTheme,
  type ImageElement,
} from "@wafflebase/slides";
import { RecolorSection } from "@/app/slides/format-panel/recolor-section";
import { TransitionSection } from "@/app/slides/motion-panel/transition-section";
import { shapePickerCategories } from "@/app/slides/shape-picker-helpers";
import { linePickerEntries } from "@/app/slides/line-picker-helpers";
import { mapPresenceToPeerView } from "@/app/slides/peer-view";
import { slidesMessages } from "@/app/slides/slides.messages";
import { ThemeThumbnail } from "@/app/slides/theme-thumbnail";
import { themeDisplayName } from "@/app/slides/theme-panel-helpers";
import { shapesMessages } from "@/app/slides/shapes.messages";
import { pickersMessages } from "@/app/slides/pickers.messages";
import { toolbarMessages } from "@/app/slides/toolbar/messages";
import { formatPanelMessages } from "@/app/slides/format-panel/messages";
import { motionPanelMessages } from "@/app/slides/motion-panel/messages";
import { fillPickerMessages } from "@/app/slides/fill-picker/messages";

function img(id: string): ImageElement {
  return {
    id,
    type: "image",
    frame: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
    data: { src: "http://x" },
  };
}

describe("slides UI in Korean", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it("translates every slides message table", () => {
    for (const getter of [
      slidesMessages,
      shapesMessages,
      pickersMessages,
      toolbarMessages,
      formatPanelMessages,
      motionPanelMessages,
      fillPickerMessages,
    ]) {
      const { en, ko } = getter.tables;
      expect(findUntranslated(en, ko)).toEqual([]);
    }
  });

  it("renders a format section in Korean", () => {
    setLocale("ko");
    render(<RecolorSection elements={[img("a")]} onCommit={vi.fn()} />);
    expect(screen.getByText("색 변경")).toBeTruthy();
    expect(screen.getByRole("button", { name: "회색조" })).toBeTruthy();
  });

  it("renders the transition section in Korean", () => {
    setLocale("ko");
    const store = {
      read: () => ({ slides: [{ id: "s1" }] }),
      batch: vi.fn(),
      setSlideTransition: vi.fn(),
    };
    render(
      <TransitionSection
        store={store as unknown as Parameters<typeof TransitionSection>[0]["store"]}
        slideId="s1"
      />,
    );
    expect(screen.getByText("전환")).toBeTruthy();
    expect(screen.getByText("모든 슬라이드에 적용")).toBeTruthy();
  });

  it("resolves picker catalogues in the UI language at call time", () => {
    expect(shapePickerCategories()[0].title).toBe("Shapes");
    setLocale("ko");
    const categories = shapePickerCategories();
    expect(categories[0].title).toBe("도형");
    expect(categories[0].kinds[0]).toEqual({ kind: "rect", label: "직사각형" });
    expect(linePickerEntries().map((e) => e.label)).toContain("자유 곡선");
  });

  it("names built-in themes in the UI language, keeping custom names", () => {
    setLocale("ko");
    render(
      <ThemeThumbnail theme={defaultLight} selected={false} onClick={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: "심플 라이트 테마 적용" })).toBeTruthy();
    expect(screen.getByText("심플 라이트")).toBeTruthy();
    // A renamed built-in and a non-built-in theme show the stored name.
    expect(themeDisplayName({ ...defaultLight, name: "Brand" })).toBe("Brand");
    expect(themeDisplayName({ ...defaultLight, id: "imported-1" })).toBe(
      "Simple Light",
    );
    expect(themeDisplayName(getBuiltInTheme("wafflebase"))).toBe("Wafflebase");
    // Every built-in but the brand theme has a translated name.
    const names: Partial<Record<string, string>> =
      slidesMessages().theme.builtInNames;
    for (const theme of BUILT_IN_THEMES) {
      if (theme.id !== "wafflebase") expect(names[theme.id]).toBeTruthy();
    }
  });

  it("labels a nameless collaborator's cursor in Korean", () => {
    setLocale("ko");
    const [peer] = mapPresenceToPeerView(
      [
        {
          clientID: "c1",
          presence: { username: "", email: "", photo: "", activeSlideId: "s1" },
        },
      ],
      "light",
    );
    expect(peer.label).toBe("익명");
  });
});
