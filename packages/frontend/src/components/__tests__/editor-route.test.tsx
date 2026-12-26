import { lazy } from "react";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SidebarProvider } from "@/components/ui/sidebar";
import { EditorRoute } from "../editor-route";
import { Loader } from "../loader";

beforeEach(() => {
  window.matchMedia ??= vi.fn(() => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

const frame = () =>
  document.querySelector('[data-slot="editor-header-skeleton"]');

const renderAt = (element: React.ReactNode) =>
  render(
    <MemoryRouter initialEntries={["/d/1"]}>
      <Routes>
        <Route element={<EditorRoute />}>
          <Route path="/d/:id" element={element} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

describe("EditorRoute", () => {
  it("holds the header's place while the chunk and then the document load", async () => {
    let arrive!: (m: { default: () => React.ReactElement }) => void;
    const Editor = lazy(
      () => new Promise<{ default: () => React.ReactElement }>((r) => (arrive = r)),
    );
    renderAt(<Editor />);
    expect(frame()).not.toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeInTheDocument();

    // The editor's own query: a bare `Loader`, as every detail page returns.
    await act(async () => arrive({ default: () => <Loader /> }));
    expect(frame()).not.toBeNull();
  });

  it("leaves a loader inside the editor's own shell bare", () => {
    renderAt(
      <SidebarProvider>
        <Loader />
      </SidebarProvider>,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(frame()).toBeNull();
  });
});
