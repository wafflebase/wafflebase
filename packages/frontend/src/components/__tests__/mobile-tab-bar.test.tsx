import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { Workspace } from "@/api/workspaces";

const state = vi.hoisted(() => ({
  setOpenMobile: vi.fn(),
  open: vi.fn(),
  switcher: true,
  channels: undefined as unknown,
  asked: [] as unknown[],
}));
vi.mock("@/components/ui/sidebar", () => ({
  useSidebar: () => ({ openMobile: false, setOpenMobile: state.setOpenMobile }),
}));
vi.mock("@/components/quick-switcher/use-quick-switcher", () => ({
  useQuickSwitcher: () => (state.switcher ? { open: state.open } : null),
}));
vi.mock("@/components/chat/use-chat", () => ({
  useChannels: (id: unknown) => {
    state.asked.push(id);
    return { data: id ? state.channels : undefined };
  },
}));
vi.mock("@/components/chat/chat-cache", () => ({
  chatBadgeCount: (channels: number) => channels,
}));

import { MobileTabBar } from "../mobile-tab-bar";

const team = { id: "ws-2", slug: "team", name: "Team" } as Workspace;

function renderBar(path: string, workspace: Workspace | undefined, slug = "team") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MobileTabBar workspace={workspace} workspaceSlug={workspace && slug} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  state.switcher = true;
  state.channels = undefined;
  state.asked = [];
});

describe("MobileTabBar", () => {
  it("leaves Chat out of a workspace without it", () => {
    renderBar("/w/team/documents", team);

    expect(screen.getByRole("link", { name: "Documents" })).toHaveAttribute(
      "href",
      "/w/team/documents",
    );
    expect(screen.queryByRole("link", { name: /Chat/ })).toBeNull();
    expect(state.asked).toEqual([undefined]);
  });

  it("marks the current section, on an id URL too", () => {
    state.channels = 3;
    renderBar("/w/ws-2/chat", { ...team, chatEnabled: true });

    expect(
      screen.getByRole("link", { name: /^Chat\b.*3 unread$/ }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByRole("link", { name: "Documents" }),
    ).not.toHaveAttribute("aria-current");
  });

  it("opens the quick switcher and the sidebar drawer", async () => {
    renderBar("/w/team/documents", team);

    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(state.open).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(state.setOpenMobile).toHaveBeenCalledWith(true);
  });

  it("keeps Search's place while the workspace resolves", () => {
    state.switcher = false;
    renderBar("/w/team/documents", undefined);
    expect(screen.getByRole("button", { name: "Search" })).toBeDisabled();
  });

  it("works outside a workspace, without Search", () => {
    state.switcher = false;
    renderBar("/documents", undefined);

    expect(screen.getByRole("link", { name: "Documents" })).toHaveAttribute(
      "href",
      "/documents",
    );
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
    expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
  });

  it("publishes its height only while it is there", () => {
    const { unmount } = renderBar("/w/team/documents", team);
    const height = () =>
      document.documentElement.style.getPropertyValue("--tab-bar-height");
    expect(height()).toBe("56px");
    unmount();
    expect(height()).toBe("");
  });
});
