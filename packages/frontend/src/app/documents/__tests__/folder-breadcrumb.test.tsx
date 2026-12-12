import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FolderBreadcrumb } from "@/app/documents/folder-breadcrumb";
import type { Folder } from "@/types/documents";

const folder = (id: string, name: string, parentId: string | null) =>
  ({ id, name, parentId, authorID: null, createdAt: "" }) as Folder;

const folders = [
  folder("f-1", "Design reviews", null),
  folder("f-2", "2026 Q4", "f-1"),
];

describe("FolderBreadcrumb", () => {
  it("lists ancestors as buttons and the current folder as aria-current text", () => {
    const onNavigate = vi.fn();
    render(
      <FolderBreadcrumb folders={folders} folderId="f-2" onNavigate={onNavigate} />,
    );
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.textContent?.replace("/", ""))).toEqual([
      "Home",
      "Design reviews",
      "2026 Q4",
    ]);

    const current = screen.getByText("2026 Q4");
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("button", { name: "2026 Q4" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Design reviews" }));
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(onNavigate.mock.calls).toEqual([["f-1"], [null]]);
  });

  it("marks Home current at the root", () => {
    render(
      <FolderBreadcrumb folders={folders} folderId={null} onNavigate={vi.fn()} />,
    );
    expect(screen.getByText("Home").getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps Home a way back while the current folder can't be resolved", () => {
    // Folders not loaded yet, or the folder was deleted under the URL.
    const onNavigate = vi.fn();
    render(
      <FolderBreadcrumb folders={[]} folderId="f-9" onNavigate={onNavigate} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(onNavigate).toHaveBeenCalledWith(null);
    expect(document.querySelector("[aria-current]")).toBeNull();
  });

  it("takes dropped documents on ancestors only", () => {
    const onDropDocs = vi.fn();
    render(
      <FolderBreadcrumb
        folders={folders}
        folderId="f-2"
        onNavigate={vi.fn()}
        onDropDocs={onDropDocs}
      />,
    );
    fireEvent.drop(screen.getByRole("button", { name: "Design reviews" }));
    fireEvent.drop(screen.getByText("2026 Q4"));
    expect(onDropDocs).toHaveBeenCalledTimes(1);
    expect(onDropDocs.mock.calls[0][0]).toBe("f-1");
  });
});
