import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { QuickSwitcher } from "@/components/quick-switcher/quick-switcher";
import type {
  SwitcherRow,
  SwitcherSection,
} from "@/components/quick-switcher/types";

/*
 * docs/design/quick-switcher.md: the shared dialog — one active index across
 * sections, Enter picks after closing, the IME guard, groups per section,
 * the empty and loading lines, and the focus contract on close.
 */

function row(key: string, extra: Partial<SwitcherRow> = {}): SwitcherRow {
  return {
    key,
    label: key,
    render: () => <span>{key}</span>,
    onPick: vi.fn(),
    ...extra,
  };
}

function Harness({
  sections,
  onOpenChange = () => {},
  restoreFocus,
  initialQuery = "",
}: {
  sections: SwitcherSection[];
  onOpenChange?: (open: boolean) => void;
  restoreFocus?: () => void;
  initialQuery?: string;
}) {
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState(initialQuery);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        reopen
      </button>
      <QuickSwitcher
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          onOpenChange(next);
        }}
        query={query}
        onQueryChange={setQuery}
        sections={sections}
        restoreFocus={restoreFocus}
      />
    </>
  );
}

const docs = (): SwitcherSection => ({
  id: "documents",
  heading: "Documents",
  rows: [row("doc-a"), row("doc-b")],
});
const chat = (): SwitcherSection => ({
  id: "chat",
  heading: "Channels & people",
  rows: [row("general")],
});
const actions = (): SwitcherSection => ({
  id: "actions",
  rows: [row("search", { muted: true })],
});

const selected = () =>
  screen
    .getAllByRole("option")
    .find((o) => o.getAttribute("aria-selected") === "true")?.textContent;

describe("QuickSwitcher", () => {
  it("renders each headed section as a group named by its heading", () => {
    render(<Harness sections={[docs(), chat(), actions()]} />);
    const groups = screen.getAllByRole("group");
    expect(groups.map((g) => g.getAttribute("aria-labelledby"))).toEqual([
      "quick-switcher-heading-documents",
      "quick-switcher-heading-chat",
    ]);
    expect(screen.getByRole("group", { name: "Documents" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Channels & people" })).toBeTruthy();
    // The headless actions sit in the listbox directly.
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "doc-a",
      "doc-b",
      "general",
      "search",
    ]);
  });

  it("keeps the active row on its row when late results shift positions", async () => {
    const pending: SwitcherSection = {
      id: "documents",
      heading: "Documents",
      rows: [],
      loading: true,
    };
    const many: SwitcherSection = {
      id: "chat",
      heading: "Channels & people",
      rows: [row("general"), row("random"), row("dev")],
    };
    const { rerender } = render(<Harness sections={[pending, many]} />);
    const user = userEvent.setup();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(selected()).toBe("dev");

    // Documents land above: the highlight stays on #dev, not on index 2.
    rerender(<Harness sections={[docs(), many]} />);
    expect(selected()).toBe("dev");

    // Its row gone, it falls back to the first.
    rerender(<Harness sections={[docs(), chat()]} />);
    expect(selected()).toBe("doc-a");
  });

  it("moves one active row across sections and wraps both ways", async () => {
    render(<Harness sections={[docs(), chat(), actions()]} />);
    const input = screen.getByRole("combobox");
    expect(selected()).toBe("doc-a");
    expect(input).toHaveAttribute(
      "aria-activedescendant",
      "quick-switcher-doc-a",
    );

    const user = userEvent.setup();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(selected()).toBe("general");
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(selected()).toBe("doc-a");
    await user.keyboard("{ArrowUp}");
    expect(selected()).toBe("search");
    expect(input).toHaveAttribute(
      "aria-activedescendant",
      "quick-switcher-search",
    );
  });

  it("closes, then picks the active row on Enter", async () => {
    const sections = [docs(), chat()];
    const order: string[] = [];
    const onOpenChange = vi.fn(() => order.push("close"));
    (sections[1].rows[0].onPick as ReturnType<typeof vi.fn>).mockImplementation(
      () => order.push("pick"),
    );
    render(<Harness sections={sections} onOpenChange={onOpenChange} />);

    const user = userEvent.setup();
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(order).toEqual(["close", "pick"]);
    expect(sections[0].rows[0].onPick).not.toHaveBeenCalled();
  });

  it("picks a row on click", async () => {
    const sections = [docs()];
    render(<Harness sections={sections} />);
    await userEvent.setup().click(screen.getByRole("option", { name: "doc-b" }));
    expect(sections[0].rows[1].onPick).toHaveBeenCalledTimes(1);
  });

  it("ignores keys while an IME composes", () => {
    const sections = [docs()];
    render(<Harness sections={sections} />);
    const input = screen.getByRole("combobox");

    fireEvent.keyDown(input, { key: "ArrowDown", isComposing: true });
    expect(selected()).toBe("doc-a");
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(sections[0].rows[0].onPick).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox")).toBeTruthy();
  });

  it("returns to the first row when the query changes", async () => {
    render(<Harness sections={[docs(), chat()]} />);
    const user = userEvent.setup();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(selected()).toBe("general");
    await user.type(screen.getByRole("combobox"), "x");
    expect(selected()).toBe("doc-a");
  });

  it("starts at the top on each opening", async () => {
    render(<Harness sections={[docs(), chat()]} />);
    const user = userEvent.setup();
    await user.keyboard("{ArrowDown}{ArrowDown}{Escape}");
    expect(screen.queryByRole("combobox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "reopen" }));
    expect(selected()).toBe("doc-a");
  });

  it("marks muted rows only while they are not active", async () => {
    render(<Harness sections={[docs(), actions()]} />);
    const search = () => screen.getByRole("option", { name: "search" });
    expect(search().className).toContain("text-muted-foreground");
    await userEvent.setup().keyboard("{ArrowUp}");
    expect(search().className).not.toContain("text-muted-foreground");
    expect(search().className).toContain("bg-accent");
  });

  it("says nothing matches, pointing the input at no list", () => {
    render(<Harness sections={[]} initialQuery="zzz" />);
    expect(screen.getByText("Nothing matches “zzz”.")).toBeTruthy();
    const input = screen.getByRole("combobox");
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).not.toHaveAttribute("aria-controls");
    expect(input).not.toHaveAttribute("aria-activedescendant");
  });

  it("announces the empty line and wraps a long query", () => {
    const long = "x".repeat(200);
    render(<Harness sections={[]} initialQuery={long} />);
    const line = screen.getByRole("status");
    expect(line.textContent).toBe(`Nothing matches “${long}”.`);
    expect(line.className).toContain("[overflow-wrap:anywhere]");
    expect(line.className).toContain("line-clamp-2");
  });

  it("says nothing matched above the action rows once all settle", () => {
    render(<Harness sections={[actions()]} initialQuery="zzz" />);
    expect(screen.getByRole("status").textContent).toBe(
      "No documents, channels or people match.",
    );
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "search",
    ]);
  });

  it("holds the no-results line while a section loads or failed", () => {
    const { rerender } = render(
      <Harness
        sections={[
          { id: "documents", heading: "Documents", rows: [], loading: true },
          actions(),
        ]}
        initialQuery="zzz"
      />,
    );
    expect(
      screen.queryByText("No documents, channels or people match."),
    ).toBeNull();
    rerender(
      <Harness
        sections={[
          {
            id: "documents",
            heading: "Documents",
            rows: [],
            error: "Couldn't search documents.",
          },
          actions(),
        ]}
        initialQuery="zzz"
      />,
    );
    expect(
      screen.queryByText("No documents, channels or people match."),
    ).toBeNull();
    // Real results beside the actions: no line either.
    rerender(<Harness sections={[chat(), actions()]} initialQuery="zzz" />);
    expect(
      screen.queryByText("No documents, channels or people match."),
    ).toBeNull();
  });

  it("hints what to type when nothing is listed yet", () => {
    render(<Harness sections={[]} />);
    expect(screen.getByRole("status").textContent).toBe(
      "Type to find documents, channels and people.",
    );
  });

  it("jumps to the first and last row on Home and End", async () => {
    render(<Harness sections={[docs(), chat(), actions()]} />);
    const user = userEvent.setup();
    await user.keyboard("{End}");
    expect(selected()).toBe("search");
    await user.keyboard("{Home}");
    expect(selected()).toBe("doc-a");

    // Not while an IME composes.
    fireEvent.keyDown(screen.getByRole("combobox"), {
      key: "End",
      isComposing: true,
    });
    expect(selected()).toBe("doc-a");
  });

  it("shows a loading line while every section is still empty", () => {
    render(
      <Harness
        sections={[{ id: "documents", heading: "Documents", rows: [], loading: true }]}
        initialQuery="zzz"
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("Loading…");
    expect(screen.queryByText("Nothing matches “zzz”.")).toBeNull();
  });

  it("keeps a loading section's slot beside other results", () => {
    render(
      <Harness
        sections={[
          { id: "documents", heading: "Documents", rows: [], loading: true },
          chat(),
        ]}
      />,
    );
    const group = screen.getByRole("group", { name: "Documents" });
    expect(group.textContent).toContain("Loading…");
    expect(selected()).toBe("general");
  });

  it("says a section failed rather than that nothing matches", async () => {
    const onRetry = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <Harness
        sections={[
          {
            id: "documents",
            heading: "Documents",
            rows: [],
            error: "Couldn't search documents.",
            onRetry,
          },
        ]}
        onOpenChange={onOpenChange}
        initialQuery="zzz"
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "Couldn't search documents.",
    );
    expect(screen.queryByText("Nothing matches “zzz”.")).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    // Retrying keeps the dialog open, with focus in the input.
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  it("keeps a failed section's message below other results", () => {
    render(
      <Harness
        sections={[
          {
            id: "documents",
            heading: "Documents",
            rows: [],
            error: "Couldn't search documents.",
          },
          chat(),
        ]}
      />,
    );
    // No empty group for it inside the list; the message sits outside.
    expect(screen.queryByRole("group", { name: "Documents" })).toBeNull();
    expect(screen.getByRole("listbox").textContent).not.toContain(
      "Couldn't search documents.",
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "Couldn't search documents.",
    );
    expect(selected()).toBe("general");
  });

  it("leaves focus where the destination put it after a pick", async () => {
    const restoreFocus = vi.fn();
    const target = document.createElement("textarea");
    document.body.append(target);
    const sections = [docs()];
    (sections[0].rows[0].onPick as ReturnType<typeof vi.fn>).mockImplementation(
      () => target.focus(),
    );
    render(<Harness sections={sections} restoreFocus={restoreFocus} />);
    await userEvent.setup().keyboard("{Enter}");
    expect(document.activeElement).toBe(target);
    expect(restoreFocus).not.toHaveBeenCalled();
    target.remove();
  });

  it("asks the page for focus when a pick leaves nothing focused", async () => {
    const restoreFocus = vi.fn();
    render(<Harness sections={[docs()]} restoreFocus={restoreFocus} />);
    await userEvent.setup().keyboard("{Enter}");
    expect(restoreFocus).toHaveBeenCalledTimes(1);
  });

  it("does not ask for focus when closed without a pick", async () => {
    const restoreFocus = vi.fn();
    render(<Harness sections={[docs()]} restoreFocus={restoreFocus} />);
    await userEvent.setup().keyboard("{Escape}");
    expect(restoreFocus).not.toHaveBeenCalled();
  });
});
