import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createFormDefinition, type FormDefinition } from "@wafflebase/core/forms";
import { FormRenderer } from "./form-renderer";
import { restoreHistory } from "./page-history";

/**
 * Page 1: name (required). Page "Device": a required choice where Laptop
 * branches to "Laptop" and Monitor falls through to "Monitor". The Monitor
 * page ends the form; the Laptop page is last anyway.
 */
function deviceForm(): FormDefinition {
  return {
    ...createFormDefinition("IT request"),
    description: "Ask for equipment.",
    items: [
      { id: "q-name", kind: "question", type: "short", title: "Name", required: true },
      { id: "s-device", kind: "section", title: "Device" },
      {
        id: "q-device",
        kind: "question",
        type: "choice",
        title: "Which device?",
        required: true,
        options: [
          { id: "o-laptop", label: "Laptop", goTo: { kind: "section", sectionId: "s-laptop" } },
          { id: "o-monitor", label: "Monitor" },
        ],
      },
      { id: "s-monitor", kind: "section", title: "Monitor", next: { kind: "submit" } },
      {
        id: "q-size",
        kind: "question",
        type: "short",
        title: "Size in inches",
        required: false,
        validation: { kind: "number", min: 10, max: 50 },
      },
      { id: "s-laptop", kind: "section", title: "Laptop" },
      {
        id: "q-os",
        kind: "question",
        type: "dropdown",
        title: "Operating system",
        required: true,
        options: [
          { id: "o-mac", label: "macOS" },
          { id: "o-win", label: "Windows" },
        ],
      },
    ],
  };
}

describe("FormRenderer", () => {
  it("blocks Next on a blank required answer and clears the error once fixed", async () => {
    const user = userEvent.setup();
    render(<FormRenderer definition={deviceForm()} mode="live" onSubmit={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Next" }));
    const name = screen.getByRole("textbox", { name: /^Name/ });
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("This question is required.");
    expect(name).toHaveFocus();

    await user.type(name, "Ada");
    expect(name).not.toHaveAttribute("aria-invalid");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Device" })).toBeInTheDocument();
    expect(screen.getByText("Page 2")).toBeInTheDocument();
  });

  it("keeps the form's instructions selectable on a touch screen", () => {
    render(<FormRenderer definition={deviceForm()} mode="live" onSubmit={vi.fn()} />);
    expect(screen.getByText("Ask for equipment.")).toHaveAttribute("data-selectable");
  });

  it("fills the progress bar by pages completed, so page 1 starts empty", async () => {
    const user = userEvent.setup();
    render(<FormRenderer definition={deviceForm()} mode="live" onSubmit={vi.fn()} />);

    const bar = screen.getByRole("progressbar", { name: "Form progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
    expect(bar).toHaveAttribute("aria-valuetext", "Page 1, 0% done");
    expect(bar.firstElementChild).toHaveStyle({ width: "0%" });

    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Ada");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(bar).toHaveAttribute("aria-valuenow", "50");
    expect(bar).toHaveAttribute("aria-valuetext", "Page 2, 50% done");
  });

  it("labels pages without a total a branch could grow, and fills the bar on the path's last page", async () => {
    const user = userEvent.setup();
    // Page 2 ends the form unless "More" branches on to page 3.
    const definition: FormDefinition = {
      ...createFormDefinition("Feedback"),
      items: [
        { id: "q-name", kind: "question", type: "short", title: "Name", required: false },
        { id: "s-rate", kind: "section", title: "Rate", next: { kind: "submit" } },
        {
          id: "q-more",
          kind: "question",
          type: "choice",
          title: "Tell us more?",
          required: false,
          options: [
            { id: "o-more", label: "More", goTo: { kind: "section", sectionId: "s-more" } },
            { id: "o-done", label: "Done" },
          ],
        },
        { id: "s-more", kind: "section", title: "More" },
        { id: "q-note", kind: "question", type: "short", title: "Note", required: false },
      ],
    };
    render(<FormRenderer definition={definition} mode="live" onSubmit={vi.fn()} />);
    const bar = screen.getByRole("progressbar", { name: "Form progress" });

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Page 2")).toBeInTheDocument();
    // The path ends here, so the bar is full and the button submits.
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();

    // A branch adds a page: the label stays "Page 2", the bar makes room.
    await user.click(screen.getByRole("radio", { name: "More" }));
    expect(screen.getByText("Page 2")).toBeInTheDocument();
    expect(screen.queryByText(/ of /)).not.toBeInTheDocument();
    expect(bar).toHaveAttribute("aria-valuenow", "50");
    expect(bar.firstElementChild).toHaveStyle({ width: "50%" });

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Page 3")).toBeInTheDocument();
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    expect(bar).toHaveAttribute("aria-valuetext", "Page 3, 100% done");
  });

  it("ends on a confirmation saying the response went, the next step and the workspace", async () => {
    const user = userEvent.setup();
    const definition: FormDefinition = {
      ...createFormDefinition("Lunch poll"),
      items: [{ id: "q", kind: "question", type: "short", title: "Dish", required: false }],
    };
    definition.settings.confirmationMessage = "Thanks, see you at lunch.";
    render(
      <FormRenderer
        definition={definition}
        mode="live"
        workspaceName="Yorkie Team"
        onSubmit={vi.fn().mockResolvedValue({ ok: true })}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Submit" }));

    const status = await screen.findByRole("status");
    // The frame header names the form; the card says what happened.
    expect(status).toContainElement(screen.getByRole("heading", { level: 2, name: "Response sent" }));
    expect(status).not.toHaveTextContent("Lunch poll");
    expect(status).toHaveTextContent("Thanks, see you at lunch.");
    expect(status).toHaveTextContent("You can close this page.");
    expect(status).toHaveTextContent("Your answers go to Yorkie Team.");
    expect(screen.getByRole("button", { name: "Submit another response" })).toBeInTheDocument();
  });

  it("follows an option's branch and Back returns along the walked path", async () => {
    const user = userEvent.setup();
    render(<FormRenderer definition={deviceForm()} mode="live" onSubmit={vi.fn()} />);

    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Ada");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: "Laptop" }));
    // Laptop skips the Monitor page; the Laptop page is the last one.
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Laptop" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Monitor" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("heading", { name: "Device" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Laptop" })).toBeChecked();
  });

  it("shows Submit where a section ends the form, and validates rules inline", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue({ ok: true });
    render(<FormRenderer definition={deviceForm()} mode="live" onSubmit={onSubmit} />);

    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Ada");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: "Monitor" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Monitor" })).toBeInTheDocument();

    const size = screen.getByRole("textbox", { name: /^Size in inches/ });
    await user.type(size, "99");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(size).toHaveAccessibleDescription("Enter a number between 10 and 50.");
    expect(onSubmit).not.toHaveBeenCalled();

    await user.clear(size);
    await user.type(size, "27");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    // Only answers on the walked path are sent.
    expect(onSubmit).toHaveBeenCalledWith({
      "q-name": "Ada",
      "q-device": "o-monitor",
      "q-size": "27",
    });
    expect(await screen.findByText("Your response has been recorded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Submit another response" }));
    expect(screen.getByRole("textbox", { name: /^Name/ })).toHaveValue("");
  });

  it("shows server-rejected answers on their page", async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn()
      .mockResolvedValue({ ok: false, errors: { "q-name": "too-long" } });
    render(<FormRenderer definition={deviceForm()} mode="live" onSubmit={onSubmit} />);

    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Ada");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: "Laptop" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.selectOptions(screen.getByRole("combobox", { name: /^Operating system/ }), "o-mac");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    const name = await screen.findByRole("textbox", { name: /^Name/ });
    expect(name).toHaveAccessibleDescription("Use at most 1000 characters.");
    expect(screen.getByRole("alert")).toHaveTextContent("Check the highlighted questions");
  });

  it("offers Submit when a section targets itself instead of looping forever", () => {
    const definition: FormDefinition = {
      ...createFormDefinition("Self loop"),
      items: [
        { id: "s1", kind: "section", title: "Only", next: { kind: "section", sectionId: "s1" } },
        { id: "q", kind: "question", type: "short", title: "Name", required: false },
      ],
    };
    render(<FormRenderer definition={definition} mode="live" onSubmit={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
  });

  it("keeps the answers and offers a retry when the submit request fails", async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: true });
    const definition: FormDefinition = {
      ...createFormDefinition("One page"),
      items: [{ id: "q", kind: "question", type: "paragraph", title: "Notes", required: true }],
    };
    render(<FormRenderer definition={definition} mode="live" onSubmit={onSubmit} />);

    await user.type(screen.getByRole("textbox", { name: /^Notes/ }), "hello");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't send your response");
    expect(screen.getByRole("textbox", { name: /^Notes/ })).toHaveValue("hello");

    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText("Your response has been recorded.")).toBeInTheDocument();
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("tells a server failure apart from a dropped connection", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValueOnce({ ok: false, unavailable: true });
    const definition: FormDefinition = {
      ...createFormDefinition("One page"),
      items: [{ id: "q", kind: "question", type: "short", title: "Notes", required: false }],
    };
    render(<FormRenderer definition={definition} mode="live" onSubmit={onSubmit} />);
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The form's server isn't responding. Try again in a minute",
    );
    expect(screen.getByRole("button", { name: "Submit" })).toBeEnabled();
  });

  it("keeps Korean words whole when the form's own content is Korean", () => {
    const english = render(<FormRenderer definition={deviceForm()} mode="live" />);
    expect(english.container.firstElementChild).not.toHaveClass("break-keep");
    english.unmount();

    // Read from the content, not the UI locale: an English title over a
    // Korean question still breaks as Korean.
    const korean = deviceForm();
    korean.items = [
      { id: "q-name", kind: "question", type: "short", title: "성함을 알려 주세요", required: true },
    ];
    const { container } = render(<FormRenderer definition={korean} mode="live" />);
    expect(container.firstElementChild).toHaveClass("break-keep");
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveClass("[overflow-wrap:anywhere]");
  });

  it("keeps the required note muted and only its asterisk in the error color", () => {
    render(<FormRenderer definition={deviceForm()} mode="live" onSubmit={vi.fn()} />);
    const note = screen.getByText("Indicates a required question", { exact: false });
    expect(note.className).toContain("text-(--form-sub)");
    expect(note.className).not.toContain("text-(--form-error)");
    expect(note.querySelector("span")).toHaveTextContent("*");
    expect(note.querySelector("span")?.className).toContain("text-(--form-error)");
  });

  it("resumes a restored page walk and reports page turns", async () => {
    const user = userEvent.setup();
    const onHistoryChange = vi.fn();
    render(
      <FormRenderer
        definition={deviceForm()}
        mode="live"
        onSubmit={vi.fn()}
        initialAnswers={{ "q-name": "Ada", "q-device": "o-laptop" }}
        initialHistory={[0, 1, 3]}
        onHistoryChange={onHistoryChange}
      />,
    );
    expect(screen.getByRole("heading", { name: "Laptop" })).toBeInTheDocument();
    expect(onHistoryChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(onHistoryChange).toHaveBeenLastCalledWith([0, 1]);
  });

  it("clamps a saved page walk to the branch path of the restored answers", () => {
    const definition = deviceForm();
    const laptop = { "q-name": "Ada", "q-device": "o-laptop" };
    expect(restoreHistory(definition, laptop, [0, 1, 3])).toEqual([0, 1, 3]);
    // Monitor no longer lies on the Laptop branch: resume on the deepest page that does.
    expect(restoreHistory(definition, laptop, [0, 1, 2])).toEqual([0, 1]);
    expect(restoreHistory(definition, { "q-device": "o-monitor" }, [0, 1, 2])).toEqual([0, 1, 2]);
    // Pages past the end (the form lost a section) and nothing saved start over.
    expect(restoreHistory(definition, laptop, [9])).toEqual([0]);
    expect(restoreHistory(definition, laptop, undefined)).toEqual([0]);
  });

  it("turns the preview to a selected section's page", async () => {
    const definition = deviceForm();
    const { rerender } = render(
      <FormRenderer definition={definition} mode="preview" activeQuestionId={null} />,
    );
    expect(screen.getByRole("textbox", { name: /^Name/ })).toBeInTheDocument();
    rerender(<FormRenderer definition={definition} mode="preview" activeQuestionId="s-monitor" />);
    expect(await screen.findByRole("heading", { name: "Monitor" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /^Size in inches/ })).toBeInTheDocument();
  });

  it("resets the preview to a newly selected item's page after a branch click-through", async () => {
    const user = userEvent.setup();
    const definition = deviceForm();
    const { rerender } = render(
      <FormRenderer definition={definition} mode="preview" activeQuestionId="q-device" />,
    );
    expect(screen.getByRole("heading", { name: "Device" })).toBeInTheDocument();
    // The author tests the Laptop branch in the preview.
    await user.click(screen.getByRole("radio", { name: "Laptop" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Laptop" })).toBeInTheDocument();

    // Typing in the inspector for the same item keeps the branch being tested.
    const renamed: FormDefinition = {
      ...definition,
      items: definition.items.map((item) =>
        item.id === "q-device" ? { ...item, title: "Which device do you need?" } : item,
      ),
    };
    rerender(<FormRenderer definition={renamed} mode="preview" activeQuestionId="q-device" />);
    expect(screen.getByRole("heading", { name: "Laptop" })).toBeInTheDocument();

    // Selecting another item turns the preview back to that item's page.
    rerender(<FormRenderer definition={renamed} mode="preview" activeQuestionId="s-device" />);
    expect(await screen.findByRole("heading", { name: "Device" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Laptop" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();

    // Even when the preview was already past it on the same walk.
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Laptop" })).toBeInTheDocument();
    rerender(<FormRenderer definition={renamed} mode="preview" activeQuestionId="q-name" />);
    expect(await screen.findByRole("textbox", { name: /^Name/ })).toBeInTheDocument();
  });

  it("previews without onSubmit and follows the builder's selected question", async () => {
    const user = userEvent.setup();
    const definition = deviceForm();
    const { rerender } = render(
      <FormRenderer definition={definition} mode="preview" activeQuestionId="q-os" />,
    );
    expect(screen.getByRole("heading", { name: "Laptop" })).toBeInTheDocument();
    const card = screen
      .getByRole("combobox", { name: /^Operating system/ })
      .closest("[data-question-id]");
    expect(card).toHaveAttribute("data-active", "true");

    rerender(<FormRenderer definition={definition} mode="preview" activeQuestionId="q-name" />);
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: /^Name/ })).toBeInTheDocument(),
    );

    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Ada");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: "Laptop" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.selectOptions(screen.getByRole("combobox", { name: /^Operating system/ }), "o-win");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(screen.getByText(/This is a preview/)).toBeInTheDocument();
    expect(screen.queryByText(/Your answers go to/)).not.toBeInTheDocument();
  });

  it("keeps a single error ring on a focused invalid text field", () => {
    const definition: FormDefinition = {
      ...createFormDefinition("Ring"),
      items: [{ id: "q", kind: "question", type: "short", title: "Name", required: true }],
    };
    render(<FormRenderer definition={definition} mode="live" onSubmit={vi.fn()} />);
    const input = screen.getByRole("textbox", { name: /^Name/ });
    expect(input.className).toContain("aria-invalid:focus-visible:ring-(--form-error)");
    expect(input.className).toContain("aria-invalid:focus-visible:border-(--form-error)");
  });

  it("renders every question type with an accessible control", () => {
    const definition: FormDefinition = {
      ...createFormDefinition("All types"),
      items: [
        { id: "a", kind: "question", type: "short", title: "Short", required: false },
        { id: "b", kind: "question", type: "paragraph", title: "Paragraph", required: false },
        {
          id: "c",
          kind: "question",
          type: "choice",
          title: "Choice",
          required: false,
          options: [{ id: "c1", label: "One" }],
        },
        {
          id: "d",
          kind: "question",
          type: "checkboxes",
          title: "Boxes",
          required: false,
          options: [{ id: "d1", label: "Tick" }],
        },
        {
          id: "e",
          kind: "question",
          type: "dropdown",
          title: "Dropdown",
          required: false,
          options: [{ id: "e1", label: "Pick" }],
        },
        {
          id: "f",
          kind: "question",
          type: "scale",
          title: "Scale",
          required: false,
          scale: { min: 1, max: 5, minLabel: "Low", maxLabel: "High" },
        },
        { id: "g", kind: "question", type: "rating", title: "Rating", required: false, rating: { max: 3 } },
        { id: "h", kind: "question", type: "date", title: "Date", required: false },
        { id: "i", kind: "question", type: "time", title: "Time", required: false },
        {
          id: "j",
          kind: "question",
          type: "datetime",
          title: "Slot",
          required: false,
          dateTime: { from: "09:00", to: "12:00", step: 60 },
        },
      ],
    };
    render(<FormRenderer definition={definition} mode="preview" />);
    expect(screen.getByRole("textbox", { name: "Short" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Paragraph" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Choice" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Tick" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Dropdown" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio", { name: /^[1-5]$/ })).toHaveLength(5);
    expect(screen.getByRole("radio", { name: "2 stars of 3" })).toBeInTheDocument();
    expect(screen.getByLabelText("Date")).toHaveAttribute("type", "date");
    expect(screen.getByLabelText("Time")).toHaveAttribute("type", "time");
    const slot = screen.getByRole("group", { name: "Slot" });
    expect(within(slot).getByRole("grid")).toBeInTheDocument();
  });
});
