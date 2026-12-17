import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import { toast } from "sonner";
import { HttpError } from "@/api/http-error";
import { ReportDialog } from "@/components/moderation/report-dialog";
import { moderationMessages } from "@/components/moderation/messages";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

function renderDialog(onSubmit = vi.fn(() => Promise.resolve())) {
  const onOpenChange = vi.fn();
  render(
    <ReportDialog
      open
      onOpenChange={onOpenChange}
      noun="message"
      onSubmit={onSubmit}
    />,
  );
  return { onSubmit, onOpenChange };
}

describe("ReportDialog", () => {
  it("needs a reason before it can be sent", () => {
    renderDialog();
    expect(screen.getByRole("heading", { name: "Report message" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Report" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Harassment or bullying" }));
    expect(screen.getByRole("button", { name: "Report" })).toBeEnabled();
  });

  it("offers every reason", () => {
    renderDialog();
    for (const label of [
      "Spam",
      "Harassment or bullying",
      "Hate speech",
      "Sexual content",
      "Violence or threats",
      "Something else",
    ]) {
      expect(screen.getByRole("radio", { name: label })).toBeInTheDocument();
    }
  });

  it("sends the reason and the trimmed note, thanks, and closes", async () => {
    const { onSubmit, onOpenChange } = renderDialog();
    fireEvent.click(screen.getByRole("radio", { name: "Spam" }));
    fireEvent.change(screen.getByLabelText("Anything else? (optional)"), {
      target: { value: "  buy now links  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onSubmit).toHaveBeenCalledWith({
      reason: "spam",
      note: "buy now links",
    });
    expect(toast.success).toHaveBeenCalledWith(moderationMessages().report.sent);
  });

  it("leaves out an empty note", async () => {
    const { onSubmit } = renderDialog();
    fireEvent.click(screen.getByRole("radio", { name: "Something else" }));
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ reason: "other" }));
  });

  it("stays open and says why when the server refuses", async () => {
    const { onOpenChange } = renderDialog(
      vi.fn(() => Promise.reject(new HttpError("Message not found", 404))),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Spam" }));
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Message not found"),
    );
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});

describe("ReportDialog in Korean", () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it("renders its title, reasons and actions in Korean", () => {
    setLocale("ko");
    renderDialog();
    expect(screen.getByRole("heading", { name: "메시지 신고" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "스팸" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "신고" })).toBeDisabled();
  });
});
