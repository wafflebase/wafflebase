import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ResolvedShareLink } from "@/api/share-links";
import type { SlidesPhoneMode } from "@/app/slides/slides-phone";

const seen = vi.hoisted(() => ({
  phoneSlides: true,
  view: {} as { mode?: string; phone?: SlidesPhoneMode },
}));

vi.mock("@/app/slides/slides-phone", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePhoneSlides: () => seen.phoneSlides,
}));
vi.mock("@yorkie-js/react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useDocument: () => ({ doc: undefined }),
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useQuery: () => ({ data: undefined }),
}));
// The canvases mount against a live Yorkie document.
vi.mock("@/app/slides/mobile-slides-view", () => ({
  MobileSlidesView: (props: typeof seen.view) => {
    seen.view = props;
    return <div data-testid="phone-deck" />;
  },
}));
vi.mock("@/app/slides/slides-view", () => ({
  SlidesView: () => <div data-testid="desktop-deck" />,
}));
vi.mock("@/app/slides/comments/slides-comments-provider", () => ({
  SlidesCommentsProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/app/slides/comments/slides-comments-panel", () => ({
  SlidesCommentsToggle: () => null,
  SlidesCommentsPanel: () => null,
}));
vi.mock("@/app/shared/shared-header-status", () => ({
  SharedHeaderStatus: () => null,
}));
vi.mock("@/components/user-presence", () => ({ UserPresence: () => null }));

import { SharedSlidesLayout } from "./shared-document";

const mount = (role: "editor" | "viewer") =>
  render(
    <TooltipProvider>
      <SharedSlidesLayout
        resolved={
          { documentId: "d", title: "Deck", type: "slides", role } as unknown as ResolvedShareLink
        }
        token="tok"
      />
    </TooltipProvider>,
  );

const more = () =>
  screen.findByRole("button", { name: "More slide options" }, { timeout: 15_000 });

beforeEach(() => {
  seen.phoneSlides = true;
  seen.view = {};
});
afterEach(cleanup);

describe("SharedSlidesLayout on a phone", () => {
  it("gives a viewer the speaker notes and no way to edit", async () => {
    const user = userEvent.setup();
    mount("viewer");
    await user.click(await more());
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(seen.view.mode).toBe("view");
    await user.click(screen.getByRole("menuitem", { name: /^Speaker notes/ }));
    expect(seen.view.phone?.notesOpen).toBe(true);
  });

  it("opens an editor's deck for reading, with Edit and Done", async () => {
    const user = userEvent.setup();
    mount("editor");
    await more();
    expect(seen.view.phone?.editing).toBe(false);
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(seen.view.phone?.editing).toBe(true);
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(seen.view.phone?.editing).toBe(false);
  });

  it("keeps the desktop deck elsewhere", async () => {
    seen.phoneSlides = false;
    mount("viewer");
    expect(
      await screen.findByTestId("desktop-deck", {}, { timeout: 15_000 }),
    ).toBeInTheDocument();
  });
});
