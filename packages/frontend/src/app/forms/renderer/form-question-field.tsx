import { forwardRef, type ReactNode } from "react";
import { ChevronDown, CircleAlert, Star } from "lucide-react";
import {
  MAX_PARAGRAPH_ANSWER,
  MAX_SHORT_ANSWER,
  type FormAnswerValue,
  type FormQuestion,
} from "@wafflebase/core/forms";
import { cn } from "@/lib/utils";
import { FormDateTimeField, type FormSlotBookings } from "./form-datetime-field";
import { formErrorMessage, type FormFieldError } from "./form-errors";
import { FORM_TYPE } from "./form-type";
import { formRendererMessages } from "./messages";

type FieldProps = {
  question: FormQuestion;
  value: FormAnswerValue | undefined;
  error: FormFieldError | undefined;
  /** Marks the question the builder has selected. */
  active: boolean;
  /** Unique per renderer, so two previews on a page never share ids. */
  idPrefix: string;
  /** The form's `settings.timeZone`, which places a `datetime` answer. */
  timeZone?: string;
  /** A `datetime` question's booking counts, on the respondent page. */
  slots?: FormSlotBookings;
  onChange: (value: FormAnswerValue | undefined) => void;
};

/** While invalid, focus keeps the error color: one red ring, not red plus accent. */
const TEXT_CONTROL =
  "block w-full min-h-11 rounded-md border border-(--form-edge) bg-(--form-surface) px-3 py-2 text-base text-(--form-ink) caret-(--form-accent) placeholder:text-(--form-sub) shadow-xs outline-none transition-[border-color,box-shadow] focus-visible:border-(--form-accent) focus-visible:ring-1 focus-visible:ring-(--form-accent) aria-invalid:border-(--form-error) aria-invalid:focus-visible:border-(--form-error) aria-invalid:focus-visible:ring-(--form-error)";

const CHOICE_ROW =
  "-mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-base hover:bg-(--form-wash)";

const NATIVE_MARK =
  "size-5 shrink-0 cursor-pointer accent-(--form-accent) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--form-accent) aria-invalid:focus-visible:outline-(--form-error)";

const TEXT_LINK =
  "inline-flex min-h-11 items-center rounded-md px-2 -mx-2 text-sm leading-[1.4] font-medium text-(--form-accent) underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--form-accent)";

function optionLabel(label: string, index: number): string {
  return label.trim() || formRendererMessages().optionN(index + 1);
}

function textValue(value: FormAnswerValue | undefined): string {
  return typeof value === "string" ? value : "";
}

function textOrUndefined(text: string): string | undefined {
  return text === "" ? undefined : text;
}

/** Input hints for a short answer's validation rule. */
function shortInputProps(question: FormQuestion) {
  switch (question.validation?.kind) {
    case "email":
      return { type: "email", inputMode: "email" as const, autoComplete: "email" };
    case "url":
      return { type: "url", inputMode: "url" as const, autoComplete: "url" };
    case "number":
      return { type: "text", inputMode: "decimal" as const, autoComplete: "off" };
    default:
      return { type: "text", autoComplete: "off" };
  }
}

/**
 * One question on the respondent page: its title, description, control and
 * inline error. Single controls take a `<label>`; groups (radios, checkboxes,
 * scale, rating) take a `<fieldset>` with a `<legend>`.
 */
export const FormQuestionField = forwardRef<HTMLDivElement, FieldProps>(
  function FormQuestionField(
    { question, value, error, active, idPrefix, timeZone, slots, onChange },
    ref,
  ) {
    const t = formRendererMessages();
    const controlId = `${idPrefix}-${question.id}`;
    const descId = question.description ? `${controlId}-desc` : undefined;
    const errId = error ? `${controlId}-err` : undefined;
    const describedBy = [descId, errId].filter(Boolean).join(" ") || undefined;
    const invalid = error ? true : undefined;
    const title = question.title.trim() || t.untitledQuestion;
    const isGroup =
      question.type === "choice" ||
      question.type === "checkboxes" ||
      question.type === "scale" ||
      question.type === "rating" ||
      question.type === "datetime";

    const radioGroup = isGroup && question.type !== "checkboxes" && question.type !== "datetime";

    const heading = (
      <>
        {title}
        {question.required && (
          <>
            <span aria-hidden="true" className="ml-1 text-(--form-error)">
              *
            </span>
            <span className="sr-only"> {t.requiredMark}</span>
          </>
        )}
      </>
    );
    const headingClass = cn("block text-(--form-ink)", FORM_TYPE.label);
    const description = question.description ? (
      <p id={descId} className={cn("mt-1 whitespace-pre-line", FORM_TYPE.help)}>
        {question.description}
      </p>
    ) : null;
    const errorLine = error ? (
      <p id={errId} className={cn("mt-2 flex items-start gap-1.5", FORM_TYPE.error)}>
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{formErrorMessage(question, error)}</span>
      </p>
    ) : null;

    let control: ReactNode;
    switch (question.type) {
      case "short":
        control = (
          <input
            id={controlId}
            {...shortInputProps(question)}
            className={TEXT_CONTROL}
            value={textValue(value)}
            maxLength={MAX_SHORT_ANSWER}
            placeholder={t.yourAnswer}
            aria-invalid={invalid}
            aria-required={question.required || undefined}
            aria-describedby={describedBy}
            onChange={(e) => onChange(textOrUndefined(e.target.value))}
          />
        );
        break;
      case "paragraph":
        control = (
          <textarea
            id={controlId}
            className={cn(TEXT_CONTROL, "min-h-28 resize-y")}
            rows={4}
            value={textValue(value)}
            maxLength={MAX_PARAGRAPH_ANSWER}
            placeholder={t.yourAnswer}
            aria-invalid={invalid}
            aria-required={question.required || undefined}
            aria-describedby={describedBy}
            onChange={(e) => onChange(textOrUndefined(e.target.value))}
          />
        );
        break;
      case "date":
      case "time":
        control = (
          <input
            id={controlId}
            type={question.type}
            className={cn(TEXT_CONTROL, FORM_TYPE.figures, "w-auto min-w-44")}
            value={textValue(value)}
            aria-invalid={invalid}
            aria-required={question.required || undefined}
            aria-describedby={describedBy}
            onChange={(e) => onChange(textOrUndefined(e.target.value))}
          />
        );
        break;
      case "datetime":
        control = (
          <FormDateTimeField
            range={question.dateTime}
            value={typeof value === "string" ? value : undefined}
            timeZone={timeZone}
            slots={slots}
            invalid={!!error}
            idPrefix={controlId}
            onChange={onChange}
          />
        );
        break;
      case "dropdown":
        control = (
          <div className="relative w-full max-w-sm">
            <select
              id={controlId}
              className={cn(TEXT_CONTROL, "cursor-pointer appearance-none pr-10")}
              value={textValue(value)}
              aria-invalid={invalid}
              aria-required={question.required || undefined}
              aria-describedby={describedBy}
              onChange={(e) => onChange(textOrUndefined(e.target.value))}
            >
              <option value="">{t.choose}</option>
              {(question.options ?? []).map((option, i) => (
                <option key={option.id} value={option.id}>
                  {optionLabel(option.label, i)}
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-(--form-sub)"
            />
          </div>
        );
        break;
      case "choice":
        control = (
          <div className="flex flex-col">
            {(question.options ?? []).map((option, i) => (
              <label key={option.id} className={CHOICE_ROW}>
                <input
                  type="radio"
                  className={NATIVE_MARK}
                  name={controlId}
                  value={option.id}
                  checked={value === option.id}
                  aria-invalid={invalid}
                  onChange={() => onChange(option.id)}
                />
                <span className="min-w-0">{optionLabel(option.label, i)}</span>
              </label>
            ))}
          </div>
        );
        break;
      case "checkboxes": {
        const selected = new Set(Array.isArray(value) ? value : []);
        const options = question.options ?? [];
        control = (
          <div className="flex flex-col">
            {options.map((option, i) => (
              <label key={option.id} className={CHOICE_ROW}>
                <input
                  type="checkbox"
                  className={cn(NATIVE_MARK, "rounded-sm")}
                  value={option.id}
                  checked={selected.has(option.id)}
                  aria-invalid={invalid}
                  onChange={(e) => {
                    const next = new Set(selected);
                    if (e.target.checked) next.add(option.id);
                    else next.delete(option.id);
                    // Option order, not click order, so the cell reads the same
                    // whichever box the respondent ticked first.
                    const ids = options.filter((o) => next.has(o.id)).map((o) => o.id);
                    onChange(ids.length > 0 ? ids : undefined);
                  }}
                />
                <span className="min-w-0">{optionLabel(option.label, i)}</span>
              </label>
            ))}
          </div>
        );
        break;
      }
      case "scale": {
        const { min, max, minLabel, maxLabel } = question.scale ?? { min: 1, max: 5 };
        const values: number[] = [];
        for (let n = min; n <= max; n++) values.push(n);
        control = (
          <div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(2.75rem,1fr))] gap-1">
              {values.map((n) => (
                <label
                  key={n}
                  className="flex min-h-11 cursor-pointer flex-col items-center gap-1.5 rounded-md py-2 hover:bg-(--form-wash)"
                >
                  <span className={cn("text-(--form-ink)", FORM_TYPE.figures)}>{n}</span>
                  <input
                    type="radio"
                    className={NATIVE_MARK}
                    name={controlId}
                    value={String(n)}
                    checked={value === String(n)}
                    aria-invalid={invalid}
                    onChange={() => onChange(String(n))}
                  />
                </label>
              ))}
            </div>
            {(minLabel || maxLabel) && (
              <div className={cn("mt-1 flex justify-between gap-4 text-(--form-sub)", FORM_TYPE.meta)}>
                <span>{minLabel ? `${min}: ${minLabel}` : ""}</span>
                <span className="text-right">{maxLabel ? `${max}: ${maxLabel}` : ""}</span>
              </div>
            )}
          </div>
        );
        break;
      }
      case "rating": {
        const max = question.rating?.max ?? 5;
        const current = Number(textValue(value)) || 0;
        const stars: number[] = [];
        for (let n = 1; n <= max; n++) stars.push(n);
        control = (
          <div className="flex flex-wrap">
            {stars.map((n) => (
              <label
                key={n}
                className="flex size-11 cursor-pointer items-center justify-center rounded-md hover:bg-(--form-wash) has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-(--form-accent) has-[[aria-invalid=true]:focus-visible]:outline-(--form-error)"
              >
                <input
                  type="radio"
                  className="sr-only"
                  name={controlId}
                  value={String(n)}
                  checked={value === String(n)}
                  aria-label={t.ratingStar(n, max)}
                  aria-invalid={invalid}
                  onChange={() => onChange(String(n))}
                />
                <Star
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className={cn(
                    "size-7",
                    n <= current
                      ? "fill-(--form-accent) stroke-(--form-accent)"
                      : "fill-transparent stroke-(--form-edge)",
                  )}
                />
              </label>
            ))}
          </div>
        );
        break;
      }
    }

    const canClear =
      !question.required &&
      value !== undefined &&
      (question.type === "choice" ||
        question.type === "scale" ||
        question.type === "rating" ||
        question.type === "datetime");

    return (
      <div
        ref={ref}
        data-question-id={question.id}
        data-active={active || undefined}
        className={cn(
          "scroll-mt-4 rounded-lg border border-(--form-rule) bg-(--form-surface) p-4 @xl:p-6",
          error && "border-(--form-error)",
          active && "border-l-2 border-l-(--form-accent) pl-[15px] @xl:pl-[23px]",
        )}
      >
        {isGroup ? (
          // Radios take `radiogroup`, where `aria-required` is valid; a
          // checkbox group (or the date-and-time picker's plain group) has
          // no required state in ARIA, so its legend carries "(required)".
          <fieldset
            className="m-0 min-w-0 border-0 p-0"
            role={radioGroup ? "radiogroup" : undefined}
            aria-describedby={describedBy}
            aria-required={radioGroup && question.required ? true : undefined}
          >
            <legend className={cn(headingClass, "p-0")}>{heading}</legend>
            {description}
            <div className="mt-3">{control}</div>
          </fieldset>
        ) : (
          <>
            <label htmlFor={controlId} className={headingClass}>
              {heading}
            </label>
            {description}
            <div className="mt-3">{control}</div>
          </>
        )}
        {canClear && (
          <div className="mt-1 flex justify-end">
            <button type="button" className={TEXT_LINK} onClick={() => onChange(undefined)}>
              {t.clearSelection}
            </button>
          </div>
        )}
        {errorLine}
      </div>
    );
  },
);
