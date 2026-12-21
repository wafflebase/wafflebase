import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  SwitcherContext,
  SwitcherSection,
} from "@/components/quick-switcher/types";
import { QuickSwitcherProvider } from "@/components/quick-switcher/quick-switcher-provider";
import {
  useQuickSwitcher,
  type QuickSwitcherApi,
} from "@/components/quick-switcher/use-quick-switcher";

/*
 * docs/design/quick-switcher.md: the shell's provider — Mod+K toggles, stays
 * shut over another dialog or a chat edit, orders sections by route, and is
 * inert without a workspace. The sources are stood in for; their own tests
 * cover what they return.
 */

const seen: Record<string, SwitcherContext[]> = {
  chat: [],
  documents: [],
  actions: [],
};
const stub =
  (id: string, heading: string | undefined, label: string) =>
  (ctx: SwitcherContext): SwitcherSection => {
    seen[id].push(ctx);
    return {
      id,
      heading,
      rows: [{ key: id, label, render: () => label, onPick: () => {} }],
    };
  };

vi.mock("@/components/quick-switcher/sources/chat-source", () => ({
  useChatSource: (ctx: SwitcherContext) =>
    stub("chat", "Channels & people", "general")(ctx),
}));
vi.mock("@/components/quick-switcher/sources/documents-source", () => ({
  useDocumentsSource: (ctx: SwitcherContext) =>
    stub("documents", "Documents", "Roadmap")(ctx),
}));
vi.mock("@/components/quick-switcher/sources/actions-source", () => ({
  useActionsSource: (ctx: SwitcherContext): SwitcherSection => {
    seen.actions.push(ctx);
    return { id: "actions", rows: [] };
  },
}));

let api: QuickSwitcherApi | null = null;
function Probe() {
  const value = useQuickSwitcher();
  useEffect(() => {
    api = value;
  });
  return null;
}

function renderAt(
  url: string,
  opts: { workspaceId?: string; chatEnabled?: boolean } = {},
) {
  // An explicit `workspaceId: undefined` means no workspace.
  const workspaceId = "workspaceId" in opts ? opts.workspaceId : "w1";
  const chatEnabled = opts.chatEnabled ?? true;
  return render(
    <MemoryRouter initialEntries={[url]}>
      <QuickSwitcherProvider
        workspaceId={workspaceId}
        workspaceRef="team"
        chatEnabled={chatEnabled}
      >
        <Probe />
      </QuickSwitcherProvider>
    </MemoryRouter>,
  );
}

const modK = (init: KeyboardEventInit = {}) =>
  act(() => {
    fireEvent.keyDown(window, {
      key: "k",
      code: "KeyK",
      ctrlKey: true,
      ...init,
    });
  });
const switcher = () => screen.queryByRole("combobox");

beforeEach(() => {
  api = null;
  for (const k of Object.keys(seen)) seen[k] = [];
  document.body.innerHTML = "";
});

describe("QuickSwitcherProvider", () => {
  it("opens on Mod+K and closes on a second", () => {
    renderAt("/w/team/documents");
    expect(switcher()).toBeNull();
    modK();
    expect(switcher()).toBeTruthy();
    expect(api?.isOpen).toBe(true);
    modK();
    expect(switcher()).toBeNull();
    expect(api?.isOpen).toBe(false);
  });

  it("opens on a non-Latin layout, where K types another letter", () => {
    renderAt("/w/team/documents");
    modK({ key: "ㅏ" });
    expect(switcher()).toBeTruthy();
  });

  it("claims the key so the browser's own Ctrl+K does not run", () => {
    renderAt("/w/team/documents");
    const event = new KeyboardEvent("keydown", {
      key: "k",
      code: "KeyK",
      ctrlKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("stays shut while another dialog is open", () => {
    renderAt("/w/team/documents");
    const other = document.createElement("div");
    other.setAttribute("role", "dialog");
    document.body.append(other);
    modK();
    expect(switcher()).toBeNull();
    other.remove();
    modK();
    expect(switcher()).toBeTruthy();
  });

  it("stays shut while a chat message edit is open", () => {
    renderAt("/w/team/chat/c1");
    const edit = document.createElement("div");
    edit.setAttribute("data-chat-edit", "");
    document.body.append(edit);
    const event = new KeyboardEvent("keydown", {
      key: "k",
      code: "KeyK",
      ctrlKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(switcher()).toBeNull();
    expect(event.defaultPrevented).toBe(false);
  });

  it("closes on Mod+K when opened another way while a chat edit is open", () => {
    renderAt("/w/team/chat/c1");
    const edit = document.createElement("div");
    edit.setAttribute("data-chat-edit", "");
    document.body.append(edit);
    act(() => api?.open());
    expect(switcher()).toBeTruthy();
    const event = new KeyboardEvent("keydown", {
      key: "k",
      code: "KeyK",
      ctrlKey: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(switcher()).toBeNull();
    expect(event.defaultPrevented).toBe(true);
  });

  it("does not reopen by itself after the workspace goes and comes back", () => {
    const tree = (workspaceId?: string) => (
      <MemoryRouter initialEntries={["/w/team/documents"]}>
        <QuickSwitcherProvider workspaceId={workspaceId} workspaceRef="team">
          <Probe />
        </QuickSwitcherProvider>
      </MemoryRouter>
    );
    const { rerender } = render(tree("w1"));
    modK();
    expect(switcher()).toBeTruthy();
    rerender(tree(undefined));
    expect(switcher()).toBeNull();
    rerender(tree("w1"));
    expect(switcher()).toBeNull();
    expect(api?.isOpen).toBe(false);
  });

  it("ignores Mod+K mid-composition and Mod+Shift+K", () => {
    renderAt("/w/team/documents");
    modK({ isComposing: true });
    modK({ shiftKey: true });
    expect(switcher()).toBeNull();
  });

  it("opens and closes through the context, emptying the query each time", () => {
    renderAt("/w/team/documents");
    act(() => api?.open());
    const input = switcher() as HTMLInputElement;
    fireEvent.change(input, { target: { value: "road" } });
    expect(seen.documents.at(-1)?.query).toBe("road");
    act(() => api?.close());
    expect(switcher()).toBeNull();
    act(() => api?.toggle());
    expect((switcher() as HTMLInputElement).value).toBe("");
  });

  it("puts documents first away from chat", () => {
    renderAt("/w/team/documents");
    modK();
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Roadmap",
      "general",
    ]);
    expect(screen.getAllByRole("group").map((g) => g.textContent)).toEqual([
      "DocumentsRoadmap",
      "Channels & peoplegeneral",
    ]);
  });

  it("puts chat first on a chat route and passes the open channel", () => {
    renderAt("/w/team/chat/c1");
    modK();
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "general",
      "Roadmap",
    ]);
    expect(seen.chat.at(-1)).toEqual({
      workspaceId: "w1",
      workspaceRef: "team",
      query: "",
      open: true,
      activeChannelId: "c1",
      chatEnabled: true,
    });
  });

  it("tells the sources when the workspace has chat off", () => {
    renderAt("/w/team/documents", { chatEnabled: false });
    modK();
    expect(seen.chat.at(-1)?.chatEnabled).toBe(false);
  });

  it("puts chat first on the chat landing, with no open channel", () => {
    renderAt("/w/team/chat");
    modK();
    expect(screen.getAllByRole("option")[0].textContent).toBe("general");
    expect(seen.chat.at(-1)?.activeChannelId).toBeNull();
  });

  it("runs every source while closed, telling them it is closed", () => {
    renderAt("/w/team/documents");
    expect(seen.chat.at(-1)?.open).toBe(false);
    expect(seen.documents.at(-1)?.open).toBe(false);
    expect(seen.actions.at(-1)?.open).toBe(false);
  });

  it("hands a pick's focus to the registered fallback", async () => {
    renderAt("/w/team/documents");
    const fallback = vi.fn();
    let unregister = () => {};
    act(() => {
      unregister = api!.registerRestoreFocus(fallback);
    });
    modK();
    act(() => {
      fireEvent.keyDown(switcher()!, { key: "Enter" });
    });
    // Radix reports the close's focus move on the next tick.
    await waitFor(() => expect(fallback).toHaveBeenCalledTimes(1));
    unregister();
  });

  it("is inert without a workspace", () => {
    renderAt("/documents", { workspaceId: undefined });
    expect(api).toBeNull();
    modK();
    expect(switcher()).toBeNull();
    expect(seen.documents).toEqual([]);
  });
});
