import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Document } from "@yorkie-js/sdk";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import type { FormDefinition, FormItem, FormQuestion, FormSection } from "@wafflebase/core/forms";
import { createFormDefinition } from "@wafflebase/core/forms";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  normalizeFormRoot,
  type FormPresence,
  type YorkieFormRoot,
} from "@/types/form-document";
import { FORM_ROW_ID, FormOutline } from "./form-outline";
import { FormInspector } from "./form-inspector";
import { FormStore } from "./form-store";

beforeAll(() => {
  // jsdom lacks these; dnd-kit and Radix touch them.
  if (typeof window.matchMedia !== "function") {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
});

afterEach(() => {
  cleanup();
  setLocale(DEFAULT_LOCALE);
});

const items: FormItem[] = [
  { id: "q1", kind: "question", type: "short", title: "Name", required: true },
  { id: "s1", kind: "section", title: "Device" },
  {
    id: "q2",
    kind: "question",
    type: "choice",
    title: "Which device?",
    required: false,
    options: [
      { id: "o1", label: "Laptop", goTo: { kind: "section", sectionId: "s2" } },
      { id: "o2", label: "Other", goTo: { kind: "section", sectionId: "deleted" } },
    ],
  },
  { id: "s2", kind: "section", title: "Laptop details" },
  { id: "q3", kind: "question", type: "date", title: "", required: false },
];

function definition(): FormDefinition {
  return { ...createFormDefinition("IT request"), items };
}

/** Laptop and Software each get a section; Laptop's runs into Software's. */
function fallthroughDefinition(): FormDefinition {
  return {
    ...createFormDefinition("IT request"),
    items: [
      {
        id: "q",
        kind: "question",
        type: "choice",
        title: "What do you need?",
        required: true,
        options: [
          { id: "a", label: "Laptop", goTo: { kind: "section", sectionId: "laptop" } },
          { id: "b", label: "Software", goTo: { kind: "section", sectionId: "software" } },
        ],
      },
      { id: "laptop", kind: "section", title: "Laptop details" },
      { id: "lq", kind: "question", type: "short", title: "Model", required: false },
      { id: "software", kind: "section", title: "Software details" },
      { id: "sq", kind: "question", type: "short", title: "App", required: false },
    ],
  };
}

/** Device's "Again" option sends respondents back to Device itself. */
function loopDefinition(): FormDefinition {
  return {
    ...createFormDefinition("IT request"),
    items: [
      { id: "s1", kind: "section", title: "Device" },
      {
        id: "q",
        kind: "question",
        type: "choice",
        title: "Which device?",
        required: false,
        options: [
          { id: "again", label: "Again", goTo: { kind: "section", sectionId: "s1" } },
          { id: "on", label: "On", goTo: { kind: "section", sectionId: "s2" } },
        ],
      },
      { id: "s2", kind: "section", title: "Laptop details" },
    ],
  };
}

function renderOutline(overrides: Partial<Parameters<typeof FormOutline>[0]> = {}) {
  const props = {
    definition: definition(),
    selectedId: "q2",
    onSelect: vi.fn(),
    onAddAfter: vi.fn(),
    onAddQuestion: vi.fn(),
    onAddSection: vi.fn(),
    onDelete: vi.fn(),
    onMove: vi.fn(),
    collapsed: false,
    onCollapsedChange: vi.fn(),
    ...overrides,
  };
  render(
    <TooltipProvider>
      <FormOutline {...props} />
    </TooltipProvider>,
  );
  return props;
}

/** Opens the outline's folded warning panel. */
function openIssues(summary: string | RegExp = /branching issue/) {
  fireEvent.click(screen.getByRole("button", { name: summary }));
}

describe("FormOutline", () => {
  it("names a date-and-time question's type", () => {
    renderOutline({
      definition: {
        ...createFormDefinition("Booking"),
        items: [{ id: "dt", kind: "question", type: "datetime", title: "When?", required: false }],
      },
      selectedId: null,
    });
    expect(screen.getByRole("option", { name: "Date and time: When?" })).toBeInTheDocument();
  });

  it("draws numbered sections, question rows and branch badges", () => {
    renderOutline();
    // The form branches, so every section row says where it continues.
    expect(
      screen.getByRole("option", { name: "Section 2 Device, Continues to section 3 · Laptop details" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Section 3 Laptop details, Continues to submit" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Date: Untitled question" })).toBeInTheDocument();
    const selected = screen.getByRole("option", {
      name: "Multiple choice: Which device?, Laptop: Goes to section 3 · Laptop details, Other: Goes to a deleted section",
    });
    expect(selected).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: "Short answer: Name, required" })).toBeInTheDocument();
    // Laptop's branch and Device's implicit continuation.
    expect(screen.getAllByText("→ 3")).toHaveLength(2);
    // One summary row; only its count is announced. (dnd-kit adds its own
    // live region, so look the status up by text.)
    expect(screen.getByText("1 branching issue", { selector: "[role=status]" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "1 branching issue" }));
    expect(
      screen.getByRole("button", {
        name: "Respondents skip to the next section: Which device? · Other goes to a deleted section",
      }),
    ).toBeInTheDocument();
    // The collapse control is not inside the listbox.
    const listbox = screen.getByRole("listbox");
    expect(listbox).not.toContainElement(screen.getByRole("button", { name: "Collapse outline" }));
  });

  it("shows implicit targets once a sibling option branches", () => {
    renderOutline({
      definition: {
        ...definition(),
        items: [
          items[1],
          {
            ...(items[2] as FormQuestion),
            options: [
              { id: "o1", label: "Laptop", goTo: { kind: "submit" } },
              { id: "o2", label: "Monitor" },
            ],
          },
          items[3],
        ],
      },
    });
    expect(
      screen.getByRole("option", {
        name: "Multiple choice: Which device?, Laptop: Submits the form, Monitor: Continues to section 2 · Laptop details",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /branching issue/ })).not.toBeInTheDocument();
  });

  it("reads Submit on the end badge and names the target on keyboard focus", () => {
    renderOutline({
      definition: {
        ...definition(),
        items: [
          items[1],
          {
            ...(items[2] as FormQuestion),
            options: [
              { id: "o1", label: "Laptop", goTo: { kind: "submit" } },
              { id: "o2", label: "Monitor", goTo: { kind: "section", sectionId: "s2" } },
            ],
          },
          items[3],
        ],
      },
    });
    // Laptop's branch and the last section's implicit end.
    expect(screen.getAllByText("Submit")).toHaveLength(2);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    const row = screen.getByRole("option", { name: /^Multiple choice: Which device\?/ });
    // Focus from the keyboard (:focus-visible), even after a click elsewhere.
    fireEvent.keyDown(document.body, { key: "Tab" });
    act(() => row.focus());
    const tips = screen.getAllByRole("tooltip").map((t) => t.textContent);
    expect(tips).toEqual(["Submits the form", "Goes to section 2 · Laptop details"]);
    act(() => row.blur());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("warns when a branch target runs into a sibling target and ends it on request", () => {
    const onEndSection = vi.fn();
    const onSelect = vi.fn();
    renderOutline({ definition: fallthroughDefinition(), onEndSection, onSelect });
    openIssues();
    const warning = screen.getByRole("button", {
      name: "Respondents sent to Laptop details also answer Software details",
    });
    expect(
      screen.getByRole("option", {
        name: "Section 2 Laptop details, Respondents sent to Laptop details also answer Software details",
      }),
    ).toBeInTheDocument();
    fireEvent.click(warning);
    expect(onSelect).toHaveBeenCalledWith("laptop");
    fireEvent.click(screen.getByRole("button", { name: "End Laptop details with Submit" }));
    expect(onEndSection).toHaveBeenCalledWith("laptop");
    // No continue handler, no Continue button.
    expect(screen.queryByRole("button", { name: /^Continue / })).not.toBeInTheDocument();
  });

  it("continues an intended fall-through on request", () => {
    const onContinueSection = vi.fn();
    renderOutline({ definition: fallthroughDefinition(), onContinueSection });
    openIssues();
    const button = screen.getByRole("button", { name: "Continue Laptop details to Software details" });
    expect(button).toHaveTextContent("Continue to Section 3");
    fireEvent.click(button);
    expect(onContinueSection).toHaveBeenCalledWith("laptop", "software");
  });

  it("shortens the warning to a link while its section is selected", () => {
    renderOutline({
      definition: fallthroughDefinition(),
      selectedId: "laptop",
      onEndSection: vi.fn(),
      onContinueSection: vi.fn(),
    });
    openIssues();
    expect(
      screen.getByRole("button", { name: "Respondents sent to Laptop details also answer Software details" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/branch paths run together/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "End Laptop details with Submit" })).not.toBeInTheDocument();
  });

  it("warns on a branch back to its own section and fixes it on request", () => {
    const onSelect = vi.fn();
    const onSetOptionTarget = vi.fn();
    renderOutline({ definition: loopDefinition(), onSelect, onSetOptionTarget, selectedId: null });
    expect(
      screen.getByRole("option", {
        name: "Multiple choice: Which device?, Again: Respondents who already answered Device submit here instead, On: Goes to section 2 · Laptop details",
      }),
    ).toBeInTheDocument();
    openIssues("2 branching issues");
    const link = screen.getByRole("button", {
      name: "Respondents end the form at Which device? · Again, which goes back to its own section",
    });
    expect(screen.getByText(/never sees a section twice/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Which device? · Again: submit instead" }));
    expect(onSetOptionTarget).toHaveBeenCalledWith("q", "again", { kind: "submit" });
    const goTo = screen.getByRole("button", { name: "Which device? · Again: go to Section 2" });
    expect(goTo).toHaveTextContent("Go to Section 2");
    fireEvent.click(goTo);
    expect(onSetOptionTarget).toHaveBeenCalledWith("q", "again", { kind: "section", sectionId: "s2" });
    fireEvent.click(link);
    expect(onSelect).toHaveBeenCalledWith("q");
  });

  it("merges a two-section loop into one warning and fixes the path back", () => {
    const def = fallthroughDefinition();
    // Laptop goes on to Software and Software back to Laptop; Shipping last.
    def.items = def.items.map((i) =>
      i.id === "laptop"
        ? { ...(i as FormSection), next: { kind: "section", sectionId: "software" } }
        : i.id === "software"
          ? { ...(i as FormSection), next: { kind: "section", sectionId: "laptop" } }
          : i,
    );
    def.items.push({ id: "ship", kind: "section", title: "Shipping" });
    const onEndSection = vi.fn();
    const onContinueSection = vi.fn();
    renderOutline({ definition: def, onEndSection, onContinueSection, selectedId: null });
    openIssues("1 branching issue");
    expect(
      screen.getByRole("button", {
        name: "Respondents end the form when the Laptop details ↔ Software details loop comes back",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/which goes back to/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Software details: submit instead" }));
    expect(onEndSection).toHaveBeenCalledWith("software");
    fireEvent.click(screen.getByRole("button", { name: "Software details: go to Section 4" }));
    expect(onContinueSection).toHaveBeenCalledWith("software", "ship");
  });

  it("folds the issues behind a summary row and caps the open list", () => {
    renderOutline({ definition: loopDefinition(), selectedId: null });
    const summary = screen.getByRole("button", { name: "2 branching issues" });
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/never sees a section twice/)).not.toBeInTheDocument();
    fireEvent.click(summary);
    expect(summary).toHaveAttribute("aria-expanded", "true");
    const list = document.getElementById(summary.getAttribute("aria-controls")!)!;
    expect(list.className).toMatch(/max-h-/);
    expect(list.className).toMatch(/overflow-y-auto/);
    // The status region holds only the count, not the panel.
    expect(list.closest("[role=status]")).toBeNull();
  });

  it("hints at shortcuts beside the move hint", () => {
    renderOutline();
    expect(screen.getByText(/Alt\+↑\/↓ moves the selected item · \? for shortcuts/)).toBeInTheDocument();
  });

  it("puts lint dots, a warning button and Add section on the rail", () => {
    // Device loops to itself and, as a branch target, runs into Laptop details.
    const props = renderOutline({ definition: loopDefinition(), collapsed: true });
    expect(screen.getByRole("option", { name: "Section 1, has a branching issue" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Section 2" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "2 branching issues. Show outline" }));
    expect(props.onCollapsedChange).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: "Add section" }));
    expect(props.onAddSection).toHaveBeenCalled();
  });

  it("shows implicit section badges only once the form branches", () => {
    renderOutline({
      definition: { ...definition(), items: [items[0], items[1], items[3], items[4]] },
    });
    expect(screen.getByRole("option", { name: "Section 2 Device" })).toBeInTheDocument();
    expect(screen.queryByText("→ 3")).not.toBeInTheDocument();
  });

  it("hides branches while branching is off", () => {
    renderOutline({
      definition: {
        ...definition(),
        items: [items[1], { ...(items[2] as FormQuestion), branching: false }, items[3]],
      },
    });
    expect(screen.getByRole("option", { name: "Multiple choice: Which device?" })).toBeInTheDocument();
    expect(screen.queryByText("→ 2")).not.toBeInTheDocument();
  });

  it("selects on arrows and activates only on click", () => {
    const props = renderOutline({ onActivate: vi.fn() });
    const row = screen.getByRole("option", { name: /^Multiple choice: Which device\?/ });
    fireEvent.keyDown(row, { key: "ArrowDown" });
    expect(props.onActivate).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(props.onActivate).toHaveBeenCalledWith("q2");
  });

  it("moves selection with the arrow keys and acts on Enter and Delete", () => {
    const props = renderOutline();
    const row = screen.getByRole("option", { name: /^Multiple choice: Which device\?/ });
    fireEvent.keyDown(row, { key: "ArrowDown" });
    expect(props.onSelect).toHaveBeenLastCalledWith("s2");
    fireEvent.keyDown(row, { key: "ArrowUp" });
    expect(props.onSelect).toHaveBeenLastCalledWith("s1");
    fireEvent.keyDown(row, { key: "Enter" });
    expect((vi.mocked(props.onAddAfter).mock.calls[0][0] as FormQuestion).id).toBe("q2");
    fireEvent.keyDown(row, { key: "Delete" });
    expect(props.onDelete).toHaveBeenCalledWith("q2");
    fireEvent.keyDown(row, { key: "ArrowDown", altKey: true });
    expect(props.onMove).toHaveBeenCalledWith("q2", 3);
  });

  it("collapses to an icon rail", () => {
    const props = renderOutline({ collapsed: true });
    expect(screen.queryByText("Which device?")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expand outline" }));
    expect(props.onCollapsedChange).toHaveBeenCalledWith(false);
  });

  it("speaks Korean", () => {
    setLocale("ko");
    renderOutline();
    expect(screen.getByRole("option", { name: /^객관식: Which device\?, 필수|^객관식: Which device\?/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "질문 추가" })).toBeInTheDocument();
  });
});

function makeStore(
  seed: FormDefinition = definition(),
): { doc: Document<YorkieFormRoot, FormPresence>; store: FormStore } {
  const doc = new Document<YorkieFormRoot, FormPresence>("form-render");
  doc.update((root) => {
    root.title = seed.title;
    root.description = seed.description;
    root.items = seed.items;
    root.theme = seed.theme;
    root.settings = seed.settings;
  });
  return { doc, store: new FormStore(doc) };
}

function read(doc: Document<YorkieFormRoot, FormPresence>): FormDefinition {
  return normalizeFormRoot(JSON.parse(doc.getRoot().toJSON()));
}

describe("FormInspector", () => {
  it("shows the date-time range editor for a datetime question", () => {
    const { doc, rerender } = renderInspector("q3");
    new FormStore(doc).setQuestionType("q3", "datetime");
    act(() => rerender());
    expect(screen.getByText("Date range")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Available days" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Type" })).toHaveTextContent("Date and time");
  });

  function renderInspector(selectedId: string, seed?: FormDefinition) {
    const { doc, store } = makeStore(seed);
    const view = render(
      <TooltipProvider>
        <FormInspector
          definition={read(doc)}
          selectedId={selectedId}
          store={store}
          onAddAfter={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
          focusToken={0}
        />
      </TooltipProvider>,
    );
    const rerender = () =>
      view.rerender(
        <TooltipProvider>
          <FormInspector
            definition={read(doc)}
            selectedId={selectedId}
            store={store}
            onAddAfter={vi.fn()}
            onDuplicate={vi.fn()}
            onDelete={vi.fn()}
            focusToken={0}
          />
        </TooltipProvider>,
      );
    return { doc, rerender };
  }

  it("edits a choice question's title, options and required flag", () => {
    const { doc, rerender } = renderInspector("q2");
    expect(screen.getByText("Section 2 · Device / Question 2 of 3")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Pick one" } });
    fireEvent.change(screen.getByLabelText("Option 1"), { target: { value: "Notebook" } });
    fireEvent.click(screen.getByRole("button", { name: "Add option" }));
    fireEvent.click(screen.getByRole("switch", { name: "Required" }));

    const q = read(doc).items.find((i) => i.id === "q2") as FormQuestion;
    expect(q.title).toBe("Pick one");
    expect(q.options!.map((o) => o.label)).toEqual(["Notebook", "Other", ""]);
    expect(q.required).toBe(true);

    act(() => rerender());
    expect(screen.getByLabelText("Option 3")).toBeInTheDocument();
    expect(screen.getAllByRole("combobox", { name: /^After .*, go to$/ })).toHaveLength(3);
  });

  it("shows Go-to selects only while branching is on", () => {
    const { doc, rerender } = renderInspector("q2");
    const toggle = screen.getByRole("switch", { name: "Go to section based on answer" });
    // Legacy question: targets but no flag, so it branches.
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    expect((read(doc).items.find((i) => i.id === "q2") as FormQuestion).branching).toBe(false);
    act(() => rerender());
    expect(screen.queryAllByRole("combobox", { name: /^After .*, go to$/ })).toHaveLength(0);
    fireEvent.click(screen.getByRole("switch", { name: "Go to section based on answer" }));
    act(() => rerender());
    expect(screen.getAllByRole("combobox", { name: /^After .*, go to$/ })).toHaveLength(2);
  });

  it("shows the branching switch disabled on a one-section form", () => {
    const seed = {
      ...createFormDefinition("IT request"),
      items: [items[0], items[2]],
    };
    renderInspector("q2", seed);
    const toggle = screen.getByRole("switch", { name: "Go to section based on answer" });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(toggle).toHaveAccessibleDescription("Add a section to branch");
  });

  it("warns on a section that falls into a sibling target and ends it with Submit", () => {
    const { doc, rerender } = renderInspector("laptop", fallthroughDefinition());
    const text = "Respondents sent to Laptop details also answer Software details";
    expect(screen.getByText(text)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "End here (Submit)" }));
    expect(read(doc).items.find((i) => i.id === "laptop")).toMatchObject({ next: { kind: "submit" } });
    act(() => rerender());
    expect(screen.queryByText(text)).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "After this section" })).toHaveTextContent("Submit form");
  });

  it("continues an intended fall-through to the next section", () => {
    const { doc, rerender } = renderInspector("laptop", fallthroughDefinition());
    expect(screen.getByText(/End here to submit, or continue to it/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue Laptop details to Software details" }));
    expect(read(doc).items.find((i) => i.id === "laptop")).toMatchObject({
      next: { kind: "section", sectionId: "software" },
    });
    act(() => rerender());
    expect(
      screen.queryByText("Respondents sent to Laptop details also answer Software details"),
    ).not.toBeInTheDocument();
  });

  it("warns on a section that goes back and leaves itself out of its targets", () => {
    const seed = loopDefinition();
    seed.items[2] = { ...(seed.items[2] as FormSection), next: { kind: "section", sectionId: "s1" } };
    const { doc } = renderInspector("s2", seed);
    expect(
      screen.getByText("Respondents who already answered Device submit here instead"),
    ).toBeInTheDocument();
    // No later section is left, so Submit is the only fix.
    expect(screen.queryByRole("button", { name: /go to Section/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Laptop details: submit instead" }));
    expect(read(doc).items.find((i) => i.id === "s2")).toMatchObject({ next: { kind: "submit" } });
    fireEvent.click(screen.getByRole("combobox", { name: "After this section" }));
    const choices = screen.getAllByRole("option").map((o) => o.textContent);
    expect(choices).toContain("Section 1 Device");
    expect(choices).not.toContain("Section 2 Laptop details");
  });

  it("warns under an option that goes back and links branching help", () => {
    const { doc } = renderInspector("q", loopDefinition());
    expect(
      screen.getByText("Respondents end the form here: this goes back to its own section"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Which device? · Again: go to Section 2" }));
    const q = read(doc).items.find((i) => i.id === "q") as FormQuestion;
    expect(q.options!.find((o) => o.id === "again")!.goTo).toEqual({ kind: "section", sectionId: "s2" });
    const learn = screen.getByRole("link", {
      name: "Learn more about going to a section based on answers",
    });
    expect(learn).toHaveAttribute("href", "https://wafflebase.io/docs/forms/sections-and-branching#send-respondents-to-a-section");
    expect(learn).toHaveAttribute("target", "_blank");
  });

  it("links pattern validation help", () => {
    const seed = definition();
    seed.items = seed.items.map((i) =>
      i.id === "q1" ? { ...(i as FormQuestion), validation: { kind: "regex", pattern: "" } } : i,
    );
    renderInspector("q1", seed);
    expect(
      screen.getByRole("link", { name: "Learn more about pattern validation" }),
    ).toHaveAttribute("href", "https://wafflebase.io/docs/forms/build-a-form#check-answers");
  });

  it("offers no branching switch on a text question", () => {
    renderInspector("q1");
    expect(screen.queryByRole("switch", { name: "Go to section based on answer" })).not.toBeInTheDocument();
  });

  it("says Submit form for the implicit target on the last section", () => {
    const { doc, rerender } = renderInspector("q3");
    const store = new FormStore(doc);
    store.setQuestionType("q3", "dropdown");
    store.setQuestionBranching("q3", true);
    act(() => rerender());
    expect(screen.getByRole("combobox", { name: "After Option 1, go to" })).toHaveTextContent("Submit form");
  });

  it("opens the type menu on / in an empty title", () => {
    const { doc, rerender } = renderInspector("q3");
    const title = screen.getByLabelText("Question");
    fireEvent.change(title, { target: { value: "/" } });
    act(() => rerender());
    const menu = screen.getByRole("listbox", { name: "Question type" });
    expect(screen.getByLabelText("Question")).toHaveAttribute("aria-expanded", "true");
    expect(menu.querySelectorAll('[role="option"]')).toHaveLength(10);
    fireEvent.click(screen.getByRole("option", { name: "Linear scale" }));
    const q = read(doc).items.find((i) => i.id === "q3") as FormQuestion;
    expect(q.type).toBe("scale");
    expect(q.title).toBe("");
    act(() => rerender());
    expect(screen.queryByRole("listbox", { name: "Question type" })).not.toBeInTheDocument();
  });

  it("picks a type from the slash menu with the keyboard and closes on Escape", () => {
    const { doc, rerender } = renderInspector("q3");
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "/" } });
    act(() => rerender());
    const title = screen.getByLabelText("Question");
    fireEvent.keyDown(title, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect((read(doc).items.find((i) => i.id === "q3") as FormQuestion).title).toBe("/");

    // A slash typed into a non-empty title is text.
    fireEvent.change(title, { target: { value: "" } });
    act(() => rerender());
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "/" } });
    act(() => rerender());
    // Opens on the current type (Date); Down moves to Time.
    fireEvent.keyDown(screen.getByLabelText("Question"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByLabelText("Question"), { key: "Enter" });
    const q = read(doc).items.find((i) => i.id === "q3") as FormQuestion;
    expect(q.type).toBe("time");
    expect(q.title).toBe("");
  });

  it("keeps response validation in its own group", () => {
    renderInspector("q1");
    expect(screen.getByRole("combobox", { name: "Response validation" })).toBeInTheDocument();
  });

  it("flags an inverted range and a broken pattern", () => {
    const { doc, rerender } = renderInspector("q1");
    const store = new FormStore(doc);
    store.setValidation("q1", { kind: "length", min: 5, max: 2 });
    act(() => rerender());
    expect(screen.getByLabelText("Minimum")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/Minimum is larger than maximum/)).toBeInTheDocument();
    store.setValidation("q1", { kind: "regex", pattern: "([a-z" });
    act(() => rerender());
    expect(screen.getByLabelText("Regular expression")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/Not a valid regular expression/)).toBeInTheDocument();
  });

  it("ties the required hint to its switch", () => {
    renderInspector("q1");
    expect(screen.getByRole("switch", { name: "Required" })).toHaveAccessibleDescription(
      "Respondents must answer before they can continue",
    );
  });

  it("edits the form title and description from the form row", () => {
    const { doc } = renderInspector(FORM_ROW_ID);
    fireEvent.change(screen.getByLabelText("Form title"), { target: { value: "Laptop request" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Ask IT" } });
    expect(read(doc)).toMatchObject({ title: "Laptop request", description: "Ask IT" });
  });

  it("edits a section's title", () => {
    const { doc } = renderInspector("s1");
    fireEvent.change(screen.getByLabelText("Section title"), { target: { value: "Hardware" } });
    expect(read(doc).items.find((i) => i.id === "s1")).toMatchObject({ title: "Hardware" });
  });
});
