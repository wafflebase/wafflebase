/**
 * The respondent type scale, mobile first; the desktop step keys off the
 * frame's `@xl` container width. Body text (options, inputs) stays at
 * 1rem, set on the frame.
 */
export const FORM_TYPE = {
  /** Section, thank-you and status-card titles, in the title face. */
  sectionTitle:
    "text-[1.25rem] leading-[1.35] font-semibold text-balance tracking-(--form-title-tracking) [font-family:var(--form-title-font)] @xl:text-[1.375rem]",
  /** Question labels, in the body face so they read as part of the form. */
  label:
    "text-[1.0625rem] leading-[1.45] font-semibold tracking-(--form-label-tracking) @xl:text-[1.125rem]",
  /** Question and section descriptions, help under a label. */
  help: "text-[0.9375rem] leading-[1.55] text-(--form-sub)",
  /** Progress, notes, workspace lines. */
  meta: "text-sm leading-[1.4]",
  /** Inline errors, set beside their icon. */
  error: "text-sm leading-[1.4] font-medium text-(--form-error)",
  /** Counted things: progress, scale numbers, dates and times. */
  figures: "lining-nums tabular-nums",
} as const;
