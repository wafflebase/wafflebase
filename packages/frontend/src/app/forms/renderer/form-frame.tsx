import type { ReactNode } from "react";
import type { FormTheme } from "@wafflebase/core/forms";
import { cn } from "@/lib/utils";
import { formThemeStyle } from "./form-theme-style";
import { resolveImageUrl } from "@/app/spreadsheet/image-upload";

/** Card surface the form's blocks sit on. */
export const FORM_CARD =
  "rounded-lg border border-(--form-rule) bg-(--form-surface) p-4 @xl:p-6";

/** The filled accent button: Next, Submit, Sign in. */
export const FORM_PRIMARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-(--form-accent) px-6 text-base font-medium text-(--form-on-accent) shadow-xs transition-colors hover:bg-(--form-accent-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--form-accent) disabled:cursor-default disabled:opacity-60";

/** The quiet accent button: Back, Submit another response, Try again. */
export const FORM_GHOST_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-base font-medium text-(--form-accent) transition-colors hover:bg-(--form-wash) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--form-accent)";

type FormFrameProps = {
  theme: FormTheme | undefined;
  title: string;
  workspaceName?: string;
  /**
   * A quiet line under the workspace name: how the respondent takes part
   * ("Anonymous · no sign-in needed"). Set on the respondent page only.
   */
  respondentNote?: string;
  /** Labels the title for the page heading; set on the respondent page. */
  titleId?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  device?: "phone" | "desktop";
  /** `main` on the respondent page; a builder preview sits inside the editor's. */
  landmark?: boolean;
};

/**
 * A themed form page: the header (image and band) over a centered column.
 * Everything inside reads the `--form-*` variables, so the form's theme
 * never reaches the editor chrome around a preview. Layout keys off the
 * frame's own width (a container query), so a phone-width builder preview
 * and a phone browser get the same layout. Light or dark follows the app
 * theme through the inherited `color-scheme` (see `formThemeStyle`).
 */
export function FormFrame({
  theme,
  title,
  workspaceName,
  respondentNote,
  titleId,
  children,
  footer,
  className,
  device,
  landmark = true,
}: FormFrameProps) {
  const headerImage = theme?.headerImage;
  const Body = landmark ? "main" : "div";
  return (
    <div
      data-device={device}
      style={{ ...formThemeStyle(theme), fontFamily: "var(--form-body-font)" }}
      className={cn(
        "@container flex min-h-full flex-col bg-(--form-bg) text-(--form-ink) antialiased selection:bg-(--form-selection)",
        className,
      )}
    >
      <div className="mx-auto flex w-full max-w-[40rem] flex-1 flex-col @xl:pt-6">
        <header className="overflow-hidden @xl:rounded-t-lg">
          {headerImage && (
            <img
              src={resolveImageUrl(headerImage)}
              alt=""
              className="block aspect-[4/1] w-full bg-(--form-header) object-cover"
            />
          )}
          <div className="bg-(--form-header) px-5 pt-6 pb-5 text-(--form-on-header) @xl:px-6 @xl:pt-8 @xl:pb-6">
            <h1
              id={titleId}
              className="text-2xl leading-tight font-semibold text-balance [overflow-wrap:anywhere] [font-family:var(--form-title-font)] @xl:text-[1.75rem]"
            >
              {title}
            </h1>
            {workspaceName && (
              <p className="mt-1.5 text-sm opacity-90">{workspaceName}</p>
            )}
            {respondentNote && (
              <p className={cn("text-xs opacity-90", workspaceName ? "mt-0.5" : "mt-1.5")}>
                {respondentNote}
              </p>
            )}
          </div>
        </header>
        <Body className="flex flex-1 flex-col gap-3 p-3 @xl:px-0 @xl:py-4">{children}</Body>
      </div>
      {footer}
    </div>
  );
}
