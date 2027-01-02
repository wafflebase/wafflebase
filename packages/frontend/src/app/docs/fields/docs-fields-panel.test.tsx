import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTableBlock,
  DEFAULT_BLOCK_STYLE,
  getBlockText,
  MemDocStore,
  type Block,
  type EditorAPI,
  type FieldList,
} from "@wafflebase/docs";
import { DocsFieldsPanel } from "./docs-fields-panel";

// The engine and the store are real; jsdom only lacks a canvas to measure on.
vi.mock("@wafflebase/docs", async (importOriginal) => {
  const docs = await importOriginal<typeof import("@wafflebase/docs")>();
  const measurer = {
    measureWidth: (text: string, font: { size: number }) =>
      text.length * font.size * 0.5,
  };
  return {
    ...docs,
    loadPersonFill: async () => {
      const engine = await docs.loadPersonFill();
      return {
        ...engine,
        fillByPerson: ((store, list, id, value, options) =>
          engine.fillByPerson(store, list, id, value, {
            ...options,
            measurer,
          })) as typeof engine.fillByPerson,
      };
    },
  };
});

const listeners = new Set<() => void>();
const yorkieDoc = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
vi.mock("@yorkie-js/react", () => ({ useDocument: () => ({ doc: yorkieDoc }) }));

const RRN = "900101-1234567";

const line = (id: string, text: string): Block => ({
  id,
  type: "paragraph",
  inlines: [{ text, style: { fontSize: 10 } }],
  style: { ...DEFAULT_BLOCK_STYLE },
});
const at = (name: string, gap = 0) => ({ line: name, gap });
const blank = { gap: " ".repeat(20) };
const box = { gap: " " };
const row = (n: number) => ({ item: [at(`item${n}`)], count: [at(`count${n}`)] });

const TEXT: Record<string, (string | { gap: string })[]> = {
  name: ["Name", blank, "(seal)"],
  rrn: ["No.", blank],
  kind: ["[", box, "]New [", box, "]Renewal"],
  docs: ["[", box, "]Copy [", box, "]Photo"],
  item1: [blank],
  count1: [blank],
  item2: [blank],
  count2: [blank],
  day: [blank, "Y", blank, "M", blank, "D"],
  phone: ["Tel", blank],
  mail: ["Mail", blank],
};

const LIST = {
  version: 1,
  source: { name: "Form", revised: "2026-01-02", url: "https://example.com" },
  pages: 1,
  lines: Object.fromEntries(
    Object.entries(TEXT).map(([id, parts]) => [id, { block: id, fontSize: 10, parts }]),
  ),
  atLeastOne: [["phone", "mail"]],
  fields: [
    { id: "name", label: "Name", group: "Applicant", required: true, help: "As on your ID", type: "text", slots: [at("name")] },
    { id: "rrn", label: "ID number", group: "Applicant", required: true, personOnly: true, type: "text", slots: [at("rrn")] },
    { id: "kind", label: "Kind", group: "Request", required: true, type: "choice", mark: "check", options: [
      { value: "New", slots: [at("kind", 0)] },
      { value: "Renewal", slots: [at("kind", 1)] },
    ] },
    { id: "docs", label: "Papers", group: "Request", type: "choice", mark: "check", multiple: true, options: [
      { value: "Copy", slots: [at("docs", 0)] },
      { value: "Photo", slots: [at("docs", 1)] },
    ] },
    { id: "items", label: "Items", group: "Request", type: "rows", columns: [
      { id: "item", label: "Item" },
      { id: "count", label: "Count" },
    ], rows: [row(1), row(2)] },
    { id: "day", label: "Day", type: "date", slots: [{ y: at("day", 0), m: at("day", 1), d: at("day", 2) }] },
    { id: "phone", label: "Phone", type: "text", slots: [at("phone")] },
    { id: "mail", label: "Mail", type: "text", slots: [at("mail")] },
    { id: "sign", label: "Signature", type: "text", personOnly: true, help: "Sign by hand", slots: [] },
  ],
} as unknown as FieldList;

/** As the docs view beside the panel: its editor goes in a passive effect. */
function Page({ onLeave }: { onLeave: () => void }) {
  useEffect(() => onLeave, [onLeave]);
  return null;
}

function open({ readOnly = false, before, onLeave = () => {} }: { readOnly?: boolean; onLeave?: () => void; before?: (store: MemDocStore) => void } = {}) {
  const store = new MemDocStore();
  const lines = Object.entries(TEXT).map(([id, parts]) =>
    line(id, parts.map((part) => (typeof part === "string" ? part : part.gap)).join("")),
  );
  // The last one in a cell, where there is no room for much.
  const table = createTableBlock(1, 4);
  const [cell] = table.tableData!.rows[0].cells;
  cell.blocks = [lines.pop()!];
  store.setDocument({ blocks: [...lines, table] });
  before?.(store);
  const editor = {
    getStore: () => store,
    getDoc: () => ({ refresh: vi.fn() }),
    isDisposed: () => false,
    render: vi.fn(),
    focus: vi.fn(),
    restoreLocalCursor: vi.fn(),
    scrollToPosition: vi.fn(),
    setFieldMarks: vi.fn(),
  };
  const onClose = vi.fn();
  const view = render(
    <>
      <Page onLeave={onLeave} />
      <DocsFieldsPanel editor={editor as unknown as EditorAPI} list={LIST} readOnly={readOnly} onClose={onClose} />
    </>,
  );
  const text = (id: string) =>
    getBlockText(
      store
        .getDocument()
        .blocks.flatMap((block) => block.tableData?.rows[0].cells[0].blocks ?? [block])
        .find((block) => block.id === id)!,
    );
  const marked = () => editor.setFieldMarks.mock.lastCall![0] as { blockId: string }[];
  return { store, editor, onClose, text, marked, ...view };
}

const input = (name: string) => screen.findByRole("textbox", { name: new RegExp(`^${name}`) });

/** An edit from elsewhere, once the panel has read it. */
const arrive = async (edit: () => void) => {
  edit();
  await act(async () => {
    listeners.forEach((listener) => listener());
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
};

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.CSS ??= { escape: (s: string) => s } as typeof CSS;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(() => {
  cleanup();
  listeners.clear();
});

describe("DocsFieldsPanel", () => {
  it("lists the fields by group, and counts what is missing", async () => {
    open();
    const applicant = await screen.findByRole("region", { name: "Applicant" });
    expect(within(applicant).getByText("As on your ID")).toBeTruthy();
    // Three required, and one of phone and mail.
    expect(screen.getByRole("status").textContent).toBe("4 required fields left");
    expect(screen.getByText("0 of 8 filled")).toBeTruthy();
    expect(screen.getAllByText("At least one of: Phone, Mail")).toHaveLength(2);
  });

  it("writes an answer on Enter between the printed words, and goes on", async () => {
    const user = userEvent.setup();
    const { text, marked, editor } = open();
    await user.click(await input("Name"));
    expect(editor.scrollToPosition).toHaveBeenLastCalledWith({ blockId: "name", offset: 4 });
    expect(marked()).toMatchObject([{ blockId: "name" }]);

    await user.keyboard("Kim{Enter}");
    await waitFor(() => expect(text("name")).toMatch(/^Name *Kim *\(seal\)$/));
    expect(document.activeElement).toBe(await input("ID number"));
    expect(marked()).toMatchObject([{ blockId: "rrn" }]);
    expect(await screen.findByText("3 required fields left")).toBeTruthy();
  });

  it("takes an identity number, and leaves it in the document alone", async () => {
    const user = userEvent.setup();
    const logs = (["log", "warn", "error"] as const).map((level) => vi.spyOn(console, level));
    const fetched = vi.spyOn(globalThis, "fetch");
    const { text } = open();
    await user.type(await input("ID number"), `${RRN}{Enter}`);
    await waitFor(() => expect(text("rrn")).toContain(RRN));
    expect(fetched).not.toHaveBeenCalled();
    expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(RRN);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(RRN);
    vi.restoreAllMocks();
  });

  it("tells at the field what is wrong, and keeps what was typed", async () => {
    const user = userEvent.setup();
    const { text } = open();
    const mail = await input("Mail");
    await user.type(mail, `${"Very long name ".repeat(20)}{Enter}`);
    const alert = await screen.findByRole("alert");
    expect(mail.getAttribute("aria-invalid")).toBe("true");
    expect(mail.getAttribute("aria-describedby")).toContain(alert.id);
    expect(text("mail")).not.toContain("Very");
    // In sight, with what is wrong, until it is mended or left.
    expect(document.activeElement).toBe(mail);

    await user.click(screen.getByRole("button", { name: "Write it anyway" }));
    expect(document.activeElement).toBe(mail);
    await waitFor(() => expect(text("mail")).toContain("Very long name"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows what was typed in the page, and asks before writing over it", async () => {
    const user = userEvent.setup();
    const { store, text } = open();
    const name = (await input("Name")) as HTMLInputElement;
    await user.type(name, "Kim");
    await arrive(() => store.insertText("name", 6, "Lee"));
    expect(name.value).toBe("Kim");

    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "Keep the other" }));
    expect(name.value).toBe("Lee");
    expect(text("name")).toContain("Lee");

    await user.clear(name);
    await user.type(name, "Kim{Enter}");
    await waitFor(() => expect(text("name")).toContain("Kim"));
    expect(text("name")).not.toContain("Lee");
  });

  it("puts the answer over the one that came in, when told to", async () => {
    const user = userEvent.setup();
    const { store, text } = open();
    const name = await input("Name");
    await user.type(name, "Kim");
    await arrive(() => store.insertText("name", 6, "Lee"));
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "Use my answer" }));
    await waitFor(() => expect(text("name")).toMatch(/^Name *Kim *\(seal\)$/));
    expect(document.activeElement).toBe(name);
  });

  it("marks one choice or several, and takes them back", async () => {
    const user = userEvent.setup();
    const { text } = open();
    await user.click(await screen.findByRole("radio", { name: "Renewal" }));
    await waitFor(() => expect(text("kind")).toMatch(/^\[ \]New \[\S\]Renewal$/));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(text("kind")).toBe("[ ]New [ ]Renewal"));
    expect(document.activeElement?.getAttribute("role")).toBe("radio");

    await user.click(screen.getByRole("checkbox", { name: "Copy" }));
    await user.click(screen.getByRole("checkbox", { name: "Photo" }));
    await waitFor(() => expect(text("docs")).toMatch(/^\[\S\]Copy \[\S\]Photo$/));
    await user.click(screen.getByRole("checkbox", { name: "Copy" }));
    await waitFor(() => expect(text("docs")).toMatch(/^\[ \]Copy \[\S\]Photo$/));
  });

  it("writes rows cell by cell, and shows the cell in the page", async () => {
    const user = userEvent.setup();
    const { text, marked } = open();
    const items = await screen.findByRole("group", { name: "Items" });
    await user.click(within(items).getByRole("textbox", { name: "Item" }));
    expect(marked()).toMatchObject([{ blockId: "item1" }]);
    await user.keyboard("Pen{Enter}2{Enter}");
    await waitFor(() => expect(text("count1")).toContain("2"));
    expect(text("item1")).toContain("Pen");

    await user.click(within(items).getByRole("button", { name: "Add row" }));
    expect(document.activeElement).toBe(within(items).getAllByRole("textbox", { name: "Item" })[1]);
    await user.type(within(items).getAllByRole("textbox", { name: "Count" })[1], "3{Enter}");
    await waitFor(() => expect(text("count2")).toContain("3"));
    expect(within(items).queryByRole("button", { name: "Add row" })).toBeNull();
  });

  it("writes the last of two answers given while the first is written", async () => {
    const user = userEvent.setup();
    const { text } = open();
    const name = await input("Name");
    await user.type(name, "Kim");
    fireEvent.keyDown(name, { key: "Enter" });
    fireEvent.change(name, { target: { value: "Kim Lee" } });
    fireEvent.blur(name);
    await waitFor(() => expect(text("name")).toMatch(/^Name *Kim Lee *\(seal\)$/));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not take a date typed in part for an empty one", async () => {
    const { text, unmount } = open({ before: (store) => {
      store.insertText("day", 44, "31");
      store.insertText("day", 23, "12");
      store.insertText("day", 2, "2026");
    } });
    const day = (await screen.findByLabelText(/^Day/)) as HTMLInputElement;
    const was = text("day");
    expect(day.value).toBe("2026-12-31");
    Object.defineProperty(day, "validity", { value: { badInput: true } });
    fireEvent.change(day, { target: { value: "" } });
    fireEvent.blur(day);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(text("day")).toBe(was);
    // Nor when the panel closes on it.
    fireEvent.change(day, { target: { value: "2027-01-02" } });
    fireEvent.change(day, { target: { value: "" } });
    unmount();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
    expect(text("day")).toBe(was);
  });

  describe("while the faces of the letters are loading", () => {
    const fonts = { status: "loading", ready: Promise.resolve() as Promise<unknown> };
    let arrive = () => {};
    beforeEach(() => {
      fonts.ready = new Promise<void>((resolve) => {
        arrive = resolve;
      });
      Object.defineProperty(document, "fonts", { configurable: true, value: fonts });
    });
    afterEach(() => {
      Reflect.deleteProperty(document, "fonts");
    });
    const type = (field: HTMLElement, value: string) => {
      fireEvent.change(field, { target: { value } });
      fireEvent.blur(field);
    };

    it("takes two cells of a row at once", async () => {
      const { text } = open();
      type(await screen.findByRole("textbox", { name: "Item" }), "Pen");
      type(screen.getByRole("textbox", { name: "Count" }), "2");
      arrive();
      await waitFor(() => expect(text("count1")).toContain("2"));
      expect(text("item1")).toContain("Pen");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("takes a longer answer after one that ended in a space", async () => {
      const { text } = open();
      const name = await input("Name");
      type(name, "Kim ");
      type(name, "Kim Lee");
      arrive();
      await waitFor(() => expect(text("name")).toContain("Kim Lee"));
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("does not write a date that was typed over in part", async () => {
      const { text } = open();
      const day = (await screen.findByLabelText(/^Day/)) as HTMLInputElement;
      type(day, "2026-12-31");
      fireEvent.keyDown(day, { key: "Enter" });
      Object.defineProperty(day, "validity", { value: { badInput: true } });
      fireEvent.change(day, { target: { value: "" } });
      arrive();
      await waitFor(() => expect(text("day")).toContain("2026"));
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
      expect(text("day")).toContain("2026");
    });

    it("writes all before the editor is gone when the page is left", async () => {
      const page = { leave: () => {} };
      const onLeave = () => page.leave();
      const { text, unmount, editor } = open({ onLeave });
      let left: string[] = [];
      page.leave = () => {
        editor.isDisposed = () => true;
        left = ["name", "phone", "mail"].map(text);
      };
      type(await input("Name"), "Kim");
      const phone = await input("Phone");
      type(phone, "010");
      fireEvent.change(phone, { target: { value: "010-1" } });
      fireEvent.change(await input("Mail"), { target: { value: "a@b.c" } });
      unmount();
      expect(left).toEqual([
        expect.stringContaining("Kim"),
        expect.stringContaining("010-1"),
        expect.stringContaining("a@b.c"),
      ]);
      arrive();
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
      expect(["name", "phone", "mail"].map(text)).toEqual(left);
    });
  });

  it("is walked through and closed with the keyboard", async () => {
    const user = userEvent.setup();
    const { onClose, editor } = open();
    const name = await input("Name");
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(document.activeElement).toBe(name);
    await user.keyboard("{Alt>}{ArrowDown}{ArrowDown}{/Alt}");
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "New" }));
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(document.activeElement).toBe(await input("ID number"));

    await user.keyboard("12{Escape}");
    expect(((await input("ID number")) as HTMLInputElement).value).toBe("");
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
    expect(editor.focus).toHaveBeenCalled();
  });

  it("reminds of the signature, which has no blank", async () => {
    open();
    await screen.findByRole("button", { name: "Signature" });
    expect(screen.getByText("Sign by hand")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Signature" })).toBeNull();
  });

  it("writes what is still being typed when it closes", async () => {
    const user = userEvent.setup();
    const { text, unmount, editor } = open();
    await user.type(await input("Name"), "Kim");
    unmount();
    await waitFor(() => expect(text("name")).toContain("Kim"));
    expect(editor.setFieldMarks).toHaveBeenLastCalledWith([]);
  });

  it("only lists for a reader, without the identity number", async () => {
    const { container, marked } = open({
      readOnly: true,
      before: (store) => {
        store.insertText("name", 6, "Lee");
        store.insertText("rrn", 5, RRN);
        store.insertText("item1", 2, "Pen");
      },
    });
    const name = await screen.findByRole("button", { name: /^Name/ });
    expect(container.querySelector("input, textarea, [role=radio], [role=checkbox]")).toBeNull();
    expect(screen.getByText("Lee")).toBeTruthy();
    expect(screen.getByText("Item: Pen")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Form fields" })).toBeTruthy();
    expect(container.textContent).not.toContain(RRN);
    await userEvent.click(name);
    expect(marked()).toMatchObject([{ blockId: "name" }]);
  });
});
