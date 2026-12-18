import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { createFormDefinition, type PublicFormView } from "@wafflebase/core/forms";
import { fetchPublicForm, PublicFormError, submitPublicForm } from "@/api/public-forms";
import FormRespondPage from "./form-respond-page";

vi.mock("@/api/public-forms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/public-forms")>()),
  fetchPublicForm: vi.fn(),
  submitPublicForm: vi.fn(),
}));

vi.mock("@/components/loader", () => ({
  Loader: () => <div role="status">Loading…</div>,
}));

const fetchMock = vi.mocked(fetchPublicForm);
const submitMock = vi.mocked(submitPublicForm);

function view(overrides: Partial<PublicFormView> = {}): PublicFormView {
  const definition = createFormDefinition("Lunch order");
  definition.items = [
    { id: "q-dish", kind: "question", type: "short", title: "Dish", required: true },
  ];
  definition.settings.closedMessage = "Orders closed at noon.";
  definition.settings.confirmationMessage = "Thanks, see you at lunch.";
  return {
    publicId: "pub1",
    version: 3,
    workspaceName: "Yorkie Team",
    definition,
    accepting: true,
    alreadyResponded: false,
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/r/pub1"]}>
      <Routes>
        <Route path="/r/:publicId" element={<FormRespondPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const STORAGE_KEY = "wafflebase:form-answers:pub1:v3";

describe("FormRespondPage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows not found for an unknown form", async () => {
    fetchMock.mockRejectedValue(new PublicFormError("not-found", 404));
    renderPage();
    expect(await screen.findByRole("heading", { name: "This form isn't available" })).toBeInTheDocument();
  });

  it("asks members to sign in and returns them to the form", async () => {
    fetchMock.mockRejectedValue(new PublicFormError("sign-in-required", 401));
    renderPage();
    const signIn = await screen.findByRole("link", { name: "Sign in" });
    expect(signIn).toHaveAttribute("href", `/login?returnTo=${encodeURIComponent("/r/pub1")}`);
  });

  it("shows the author's closed message", async () => {
    fetchMock.mockResolvedValue(view({ accepting: false }));
    renderPage();
    expect(await screen.findByText("Orders closed at noon.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("tells a member who already responded", async () => {
    fetchMock.mockResolvedValue(view({ alreadyResponded: true }));
    renderPage();
    expect(await screen.findByRole("heading", { name: "You've already responded" })).toBeInTheDocument();
  });

  it("says up front that a link form is anonymous, and stays quiet for members", async () => {
    const link = view();
    link.definition.settings.audience = "link";
    fetchMock.mockResolvedValue(link);
    const { unmount } = renderPage();
    expect(await screen.findByText("Anonymous · no sign-in needed")).toBeInTheDocument();
    unmount();

    // The public view names no member, so a members form invents nothing.
    fetchMock.mockResolvedValue(view());
    renderPage();
    await screen.findByRole("textbox");
    expect(screen.queryByText(/Anonymous/)).not.toBeInTheDocument();
  });

  it("retries a load that never reached the server", async () => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(view());
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("textbox", { name: /^Dish/ })).toBeInTheDocument();
  });

  it("blames the server, not the connection, for a 5xx on load and on submit", async () => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValueOnce(new PublicFormError("unavailable", 503)).mockResolvedValueOnce(view());
    submitMock.mockRejectedValueOnce(new PublicFormError("unavailable", 502));
    renderPage();
    expect(
      await screen.findByText("The form's server isn't responding. Try again in a minute."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Check your connection/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await user.type(await screen.findByRole("textbox", { name: /^Dish/ }), "Soup");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The form's server isn't responding");
    expect(screen.getByRole("textbox", { name: /^Dish/ })).toHaveValue("Soup");
  });

  it("resumes on the page the respondent was on after a reload", async () => {
    const user = userEvent.setup();
    const twoPages = view();
    twoPages.definition.items.push(
      { id: "s-drink", kind: "section", title: "Drinks" },
      { id: "q-drink", kind: "question", type: "short", title: "Drink", required: false },
    );
    fetchMock.mockResolvedValue(twoPages);
    const first = renderPage();
    await user.type(await screen.findByRole("textbox", { name: /^Dish/ }), "Soup");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Drinks" })).toBeInTheDocument();
    expect(JSON.parse(window.sessionStorage.getItem(`${STORAGE_KEY}:pages`) ?? "null")).toEqual([0, 1]);
    first.unmount();

    renderPage();
    expect(await screen.findByRole("heading", { name: "Drinks" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("textbox", { name: /^Dish/ })).toHaveValue("Soup");
    expect(window.sessionStorage.getItem(`${STORAGE_KEY}:pages`)).toBeNull();
  });

  it("restores saved answers, submits with the honeypot and version, then clears them", async () => {
    const user = userEvent.setup();
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ "q-dish": "Bibim" }));
    fetchMock.mockResolvedValue(view());
    submitMock.mockResolvedValue({ accepted: true, seq: 7 });
    renderPage();

    const dish = await screen.findByRole("textbox", { name: /^Dish/ });
    expect(dish).toHaveValue("Bibim");
    expect(document.title).toBe("Lunch order");
    expect(screen.getByText("Yorkie Team", { selector: "header *" })).toBeInTheDocument();
    expect(screen.getByText("Made with Wafflebase")).toBeInTheDocument();

    await user.type(dish, "bap");
    expect(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "{}")).toEqual({
      "q-dish": "Bibimbap",
    });

    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(submitMock).toHaveBeenCalledWith("pub1", {
      answers: { "q-dish": "Bibimbap" },
      version: 3,
      website: "",
    });
    expect(await screen.findByText("Thanks, see you at lunch.")).toBeInTheDocument();
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("switches to the closed state when the form closes before submit", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(view());
    submitMock.mockRejectedValue(new PublicFormError("closed", 409));
    renderPage();
    await user.type(await screen.findByRole("textbox", { name: /^Dish/ }), "Soup");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText("Orders closed at noon.")).toBeInTheDocument();
  });

  it("keeps the honeypot away from people and assistive tech", async () => {
    fetchMock.mockResolvedValue(view());
    const { container } = renderPage();
    await screen.findByRole("textbox", { name: /^Dish/ });
    const honeypot = container.querySelector<HTMLInputElement>('input[name="wb-confirm-ref"]');
    expect(honeypot).not.toBeNull();
    expect(honeypot).toHaveAttribute("tabindex", "-1");
    expect(honeypot?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it("reloads a republished form, keeps fitting answers and waits for a new submit", async () => {
    const user = userEvent.setup();
    const before = view();
    before.definition.items.push({
      id: "q-side",
      kind: "question",
      type: "choice",
      title: "Side",
      required: false,
      options: [
        { id: "o-rice", label: "Rice" },
        { id: "o-gone", label: "Fries" },
      ],
    });
    const after = view({ version: 4 });
    after.definition.items.push(
      {
        id: "q-side",
        kind: "question",
        type: "choice",
        title: "Side",
        required: false,
        options: [{ id: "o-rice", label: "Rice" }],
      },
      { id: "q-drink", kind: "question", type: "short", title: "Drink", required: true },
    );
    fetchMock.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    submitMock.mockRejectedValueOnce(new PublicFormError("form-updated", 409, { version: 4 }));
    renderPage();

    await user.type(await screen.findByRole("textbox", { name: /^Dish/ }), "Soup");
    await user.click(screen.getByRole("radio", { name: "Fries" }));
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(
      await screen.findByText("This form was updated. Please review your answers and submit again."),
    ).toBeInTheDocument();
    expect(submitMock).toHaveBeenCalledTimes(1);
    expect(submitMock.mock.calls[0][1]).toMatchObject({ version: 3 });
    expect(screen.getByRole("textbox", { name: /^Dish/ })).toHaveValue("Soup");
    expect(screen.getByRole("radio", { name: "Rice" })).not.toBeChecked();
    expect(screen.getByRole("textbox", { name: /^Drink/ })).toHaveValue("");
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(JSON.parse(window.sessionStorage.getItem("wafflebase:form-answers:pub1:v4") ?? "{}")).toEqual({
      "q-dish": "Soup",
    });

    submitMock.mockResolvedValueOnce({ accepted: true, seq: 9 });
    await user.type(screen.getByRole("textbox", { name: /^Drink/ }), "Tea");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(submitMock.mock.calls[1][1]).toMatchObject({
      version: 4,
      answers: { "q-dish": "Soup", "q-drink": "Tea" },
    });
    expect(await screen.findByText("Thanks, see you at lunch.")).toBeInTheDocument();
  });
});
