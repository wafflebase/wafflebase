import { useEffect, type ReactNode } from "react";
import { resolveFormTheme, type FormTheme } from "@wafflebase/core/forms";
import { cn } from "@/lib/utils";
import { loadFormFonts } from "../fonts";
import { hasHangul } from "./form-content-lang";
import { formThemeStyle } from "./form-theme-style";
import { FORM_TYPE } from "./form-type";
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
  /**
   * Whether the form's own content is Korean (`formHasHangul`); defaults to
   * a check of the title. Korean breaks lines between words (`keep-all`)
   * rather than between any two syllables.
   */
  hangul?: boolean;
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
  hangul = hasHangul(title),
}: FormFrameProps) {
  const headerImage = theme?.headerImage;
  const Body = landmark ? "main" : "div";
  const pairing = resolveFormTheme(theme).fonts;
  useEffect(() => {
    // Text paints in the fallback at once (`font-display: swap`); a failed
    // load leaves it there.
    loadFormFonts(pairing).catch(() => {});
  }, [pairing]);
  return (
    <div
      data-device={device}
      style={{ ...formThemeStyle(theme), fontFamily: "var(--form-body-font)" }}
      className={cn(
        // `break-word` only breaks a word that cannot fit (a long URL); it
        // never splits a Korean word that `keep-all` keeps whole.
        "@container flex min-h-full flex-col bg-(--form-bg) text-base text-(--form-ink) antialiased [overflow-wrap:break-word] selection:bg-(--form-selection)",
        // Set either way: the app's `:lang(ko)` rule would otherwise make a
        // Korean UI locale decide how a Japanese or English form breaks.
        hangul ? "break-keep" : "[word-break:normal]",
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
              className="text-[1.625rem] leading-[1.3] font-bold text-balance tracking-(--form-title-tracking) [font-family:var(--form-title-font)] @xl:text-[2rem]"
            >
              {title}
            </h1>
            {/* Same size, told apart by weight: who owns the form, then how
                the respondent takes part. */}
            {workspaceName && (
              <p className={cn(FORM_TYPE.meta, "mt-2 font-medium")}>{workspaceName}</p>
            )}
            {respondentNote && (
              <p className={cn(FORM_TYPE.meta, "opacity-85", workspaceName ? "mt-0.5" : "mt-2")}>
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
