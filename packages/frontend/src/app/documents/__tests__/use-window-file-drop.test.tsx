import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act, cleanup, waitFor } from "@testing-library/react";
import { useWindowFileDrop } from "@/app/documents/use-window-file-drop";
import type { DroppedItems } from "@/app/documents/dropped-tree";

function Probe({ onFiles }: { onFiles: (items: DroppedItems) => void }) {
  const dragging = useWindowFileDrop(onFiles);
  return <div data-testid="state">{dragging ? "on" : "off"}</div>;
}

/** Dispatch a window drag event carrying a jsdom-friendly fake dataTransfer. */
function fireDrag(
  type: string,
  opts: { files?: File[]; hasFiles?: boolean; items?: unknown[] },
) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "dataTransfer", {
    value: {
      types: opts.hasFiles === false ? [] : ["Files"],
      files: opts.files ?? [],
      ...(opts.items ? { items: opts.items } : {}),
    },
  });
  act(() => {
    window.dispatchEvent(e);
  });
  return e;
}

afterEach(() => cleanup());

describe("useWindowFileDrop", () => {
  it("turns on for a file dragenter and off on the matching dragleave", () => {
    render(<Probe onFiles={() => {}} />);
    expect(screen.getByTestId("state").textContent).toBe("off");

    fireDrag("dragenter", {});
    expect(screen.getByTestId("state").textContent).toBe("on");

    fireDrag("dragleave", {});
    expect(screen.getByTestId("state").textContent).toBe("off");
  });

  it("ignores non-file drags", () => {
    render(<Probe onFiles={() => {}} />);
    fireDrag("dragenter", { hasFiles: false });
    expect(screen.getByTestId("state").textContent).toBe("off");
  });

  it("delivers files and clears on drop, preventing default", async () => {
    const onFiles = vi.fn();
    render(<Probe onFiles={onFiles} />);
    fireDrag("dragenter", {});

    const file = new File([new Uint8Array([1])], "a.xlsx");
    const dropEvt = fireDrag("drop", { files: [file] });

    await waitFor(() => expect(onFiles).toHaveBeenCalledTimes(1));
    const items: DroppedItems = onFiles.mock.calls[0][0];
    expect(items.files.map((f) => f.name)).toEqual(["a.xlsx"]);
    expect(items.folders).toEqual([]);
    expect(dropEvt.defaultPrevented).toBe(true);
    expect(screen.getByTestId("state").textContent).toBe("off");
  });

  it("force-clears the overlay on Escape when no dragleave fires", () => {
    render(<Probe onFiles={() => {}} />);
    fireDrag("dragenter", {});
    expect(screen.getByTestId("state").textContent).toBe("on");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(screen.getByTestId("state").textContent).toBe("off");
  });

  it("does not flicker off when the pointer crosses nested children", () => {
    render(<Probe onFiles={() => {}} />);
    // enter outer, enter inner child (depth 2), leave inner (depth 1) — still on
    fireDrag("dragenter", {});
    fireDrag("dragenter", {});
    fireDrag("dragleave", {});
    expect(screen.getByTestId("state").textContent).toBe("on");
    fireDrag("dragleave", {});
    expect(screen.getByTestId("state").textContent).toBe("off");
  });

  it("captures folder entries during the drop and delivers the tree", async () => {
    const onFiles = vi.fn();
    render(<Probe onFiles={onFiles} />);
    const inner = new File([new Uint8Array([1])], "q4.csv");
    const fileEntry = {
      isFile: true,
      isDirectory: false,
      name: "q4.csv",
      file: (ok: (f: File) => void) => ok(inner),
    };
    let served = false;
    const dirEntry = {
      isFile: false,
      isDirectory: true,
      name: "Reports",
      createReader: () => ({
        readEntries: (ok: (e: unknown[]) => void) => {
          ok(served ? [] : [fileEntry]);
          served = true;
        },
      }),
    };
    // The item list is only readable during the event: a getter that throws
    // afterwards proves the hook takes the entries synchronously.
    let live = true;
    const item = {
      kind: "file",
      webkitGetAsEntry: () => {
        if (!live) throw new Error("item list already cleared");
        return dirEntry;
      },
    };
    fireDrag("drop", { items: [item] });
    live = false;

    await waitFor(() => expect(onFiles).toHaveBeenCalledTimes(1));
    const items: DroppedItems = onFiles.mock.calls[0][0];
    expect(items.files).toEqual([]);
    expect(items.folders).toHaveLength(1);
    expect(items.folders[0].name).toBe("Reports");
    expect(items.folders[0].files.map((f) => f.name)).toEqual(["q4.csv"]);
  });
});
