import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Check, CircleAlert, Info } from "lucide-react";
import {
  formPages,
  formPath,
  nextPageIndex,
  validateFormAnswers,
  type FormAnswerError,
  type FormAnswers,
  type FormAnswerValue,
  type FormDefinition,
} from "@wafflebase/core/forms";
import { scrollBehavior } from "@/lib/scroll-behavior";
import { checkPageAnswers } from "./form-errors";
import {
  FORM_CARD,
  FORM_GHOST_BUTTON,
  FORM_PRIMARY_BUTTON,
  FormFrame,
} from "./form-frame";
import { FormQuestionField } from "./form-question-field";
import { formRendererMessages } from "./messages";

export type FormSubmitResult =
  | { ok: true }
  | { ok: false; errors: Record<string, FormAnswerError> };

export type FormRendererProps = {
  definition: FormDefinition;
  mode: "preview" | "live";
  workspaceName?: string;
  /** Preview: the builder's selected question, shown, scrolled to and marked. */
  activeQuestionId?: string | null;
  device?: "phone" | "desktop";
  /**
   * Sends normalized answers. Resolve `{ ok: false, errors }` for answers the
   * server rejected; throw when the request never got an answer (the
   * respondent keeps their input and may submit again). Preview without it
   * confirms without sending.
   */
  onSubmit?: (answers: FormAnswers) => Promise<FormSubmitResult>;
  /** Answers to start from, e.g. restored from session storage. */
  initialAnswers?: FormAnswers;
  /** Every change to the answers, including the reset after a submission. */
  onAnswersChange?: (answers: FormAnswers) => void;
  /** Extra fields inside the `<form>` (the respondent page's honeypot). */
  extraFields?: ReactNode;
  /** A status line above the questions, e.g. "This form was updated". */
  notice?: string;
  /** Shown under the form column, on the theme's background. */
  footer?: ReactNode;
  className?: string;
};

type Status = "filling" | "submitting" | "submitted";
type Notice = "network" | "invalid" | null;
type PendingFocus = "page" | "error" | null;

/**
 * The page walk that reaches `target`: the branch path for the current
 * answers when it passes through `target`, otherwise the first page then
 * `target`, so Back still leads somewhere sensible.
 */
function historyTo(
  definition: FormDefinition,
  answers: FormAnswers,
  target: number,
): number[] {
  const path = formPath(definition, answers);
  const at = path.indexOf(target);
  if (at !== -1) return path.slice(0, at + 1);
  return target === 0 ? [0] : [0, target];
}

/**
 * The form as a respondent sees it, shared by the builder preview and the
 * public respondent page: one page per section with a progress bar, Back /
 * Next / Submit, inline validation on Next, and branching on answered
 * options.
 */
export function FormRenderer({
  definition,
  mode,
  workspaceName,
  activeQuestionId = null,
  device,
  onSubmit,
  initialAnswers,
  onAnswersChange,
  extraFields,
  notice: pageNotice,
  footer,
  className,
}: FormRendererProps) {
  const t = formRendererMessages();
  const idPrefix = `form${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const pages = useMemo(() => formPages(definition), [definition]);
  const [answers, setAnswers] = useState<FormAnswers>(() => initialAnswers ?? {});
  const [history, setHistory] = useState<number[]>([0]);
  const [errors, setErrors] = useState<Record<string, FormAnswerError>>({});
  const [status, setStatus] = useState<Status>("filling");
  const [notice, setNotice] = useState<Notice>(null);
  const rootRef = useRef<HTMLFormElement>(null);
  const pageHeadingRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const pendingFocus = useRef<PendingFocus>(null);

  // A live edit in the builder can remove pages under the respondent.
  const pageIndex = Math.min(history[history.length - 1] ?? 0, pages.length - 1);
  const page = pages[pageIndex];
  const nextIndex = nextPageIndex(pages, pageIndex, answers);
  // A branch back to a page already visited ends the walk (as `formPath`
  // does), so the respondent submits instead of looping.
  // The current page counts as visited too: a section that targets itself
  // would otherwise keep Next forever and never offer Submit.
  const isLast = nextIndex >= pages.length || history.includes(nextIndex);

  const onAnswersChangeRef = useRef(onAnswersChange);
  onAnswersChangeRef.current = onAnswersChange;
  const firstAnswers = useRef(true);
  useEffect(() => {
    if (firstAnswers.current) {
      firstAnswers.current = false;
      return;
    }
    onAnswersChangeRef.current?.(answers);
  }, [answers]);

  // Preview: follow the builder's selection to its page, but only when the
  // selection moves to another page, so testing a branch in the preview is
  // not undone by every keystroke in the inspector.
  const activePage = activeQuestionId
    ? pages.findIndex((p) => p.questions.some((q) => q.id === activeQuestionId))
    : -1;
  const answersRef = useRef(answers);
  answersRef.current = answers;
  useEffect(() => {
    if (activePage === -1) return;
    setStatus("filling");
    setHistory((prev) =>
      prev[prev.length - 1] === activePage
        ? prev
        : historyTo(definition, answersRef.current, activePage),
    );
    // `definition` is read for the walk only; a page move is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeQuestionId, activePage]);

  useLayoutEffect(() => {
    if (!activeQuestionId || status !== "filling") return;
    cardRefs.current
      .get(activeQuestionId)
      ?.scrollIntoView?.({ block: "nearest", behavior: scrollBehavior() });
  }, [activeQuestionId, pageIndex, status]);

  // After a page turn or a failed check, move the reader to what changed.
  useEffect(() => {
    const focus = pendingFocus.current;
    if (!focus) return;
    pendingFocus.current = null;
    const root = rootRef.current;
    if (!root) return;
    if (focus === "error") {
      const invalid = root.querySelector<HTMLElement>('[aria-invalid="true"]');
      invalid?.scrollIntoView?.({ block: "center", behavior: scrollBehavior() });
      invalid?.focus({ preventScroll: true });
      return;
    }
    root.scrollIntoView?.({ block: "start" });
    pageHeadingRef.current?.focus({ preventScroll: true });
  });

  const setAnswer = useCallback(
    (questionId: string, value: FormAnswerValue | undefined) => {
      setAnswers((prev) => {
        const next = { ...prev };
        if (value === undefined) delete next[questionId];
        else next[questionId] = value;
        return next;
      });
      // Clear an error as soon as the answer is fixed, not on the next Next.
      setErrors((prev) => {
        if (!prev[questionId]) return prev;
        const question = page?.questions.find((q) => q.id === questionId);
        const rest = { ...prev };
        delete rest[questionId];
        if (!question) return rest;
        const recheck = checkPageAnswers(
          [question],
          value === undefined ? {} : { [questionId]: value },
        );
        return recheck[questionId] ? { ...rest, [questionId]: recheck[questionId] } : rest;
      });
    },
    [page],
  );

  /** Shows `errs` on the earliest page of the respondent's path holding one. */
  const showErrors = (errs: Record<string, FormAnswerError>) => {
    const path = formPath(definition, answers);
    const target =
      path.find((i) => pages[i].questions.some((q) => errs[q.id])) ?? pageIndex;
    setErrors(errs);
    if (target !== pageIndex) setHistory(historyTo(definition, answers, target));
    pendingFocus.current = "error";
  };

  const goNext = () => {
    const pageErrors = checkPageAnswers(page?.questions ?? [], answers);
    if (Object.keys(pageErrors).length > 0) {
      setErrors(pageErrors);
      pendingFocus.current = "error";
      return false;
    }
    setErrors({});
    return true;
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (status !== "filling") return;
    setNotice(null);
    if (!goNext()) return;
    if (!isLast) {
      setHistory((prev) => [...prev, nextIndex]);
      pendingFocus.current = "page";
      return;
    }
    const result = validateFormAnswers(definition, answers);
    if (!result.ok) {
      showErrors(result.errors);
      return;
    }
    if (!onSubmit) {
      setStatus("submitted");
      pendingFocus.current = "page";
      return;
    }
    setStatus("submitting");
    try {
      const outcome = await onSubmit(result.answers);
      if (outcome.ok) {
        setStatus("submitted");
        pendingFocus.current = "page";
      } else {
        setStatus("filling");
        setNotice("invalid");
        showErrors(outcome.errors);
      }
    } catch {
      setStatus("filling");
      setNotice("network");
    }
  };

  const goBack = () => {
    setErrors({});
    setNotice(null);
    setHistory((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
    pendingFocus.current = "page";
  };

  const startOver = () => {
    setAnswers({});
    setErrors({});
    setNotice(null);
    setHistory([0]);
    setStatus("filling");
    pendingFocus.current = "page";
  };

  const title = definition.title.trim() || t.untitledForm;
  const onePerMember =
    definition.settings.audience === "members" && definition.settings.oneResponsePerMember;

  if (status === "submitted") {
    const live = mode === "live" || !!onSubmit;
    const message = definition.settings.confirmationMessage.trim() || t.confirmationDefault;
    return (
      <FormFrame
        theme={definition.theme}
        title={title}
        workspaceName={workspaceName}
        footer={footer}
        className={className}
        device={device}
        landmark={mode === "live"}
      >
        <form ref={rootRef} className="contents" onSubmit={(e) => e.preventDefault()}>
          <div
            ref={pageHeadingRef}
            tabIndex={-1}
            role="status"
            className={`${FORM_CARD} outline-none`}
          >
            <span
              aria-hidden="true"
              className="flex size-10 items-center justify-center rounded-full bg-(--form-accent) text-(--form-on-accent)"
            >
              <Check className="size-5" strokeWidth={2.5} />
            </span>
            <h2 className="mt-4 text-lg leading-snug font-semibold text-balance [overflow-wrap:anywhere] [font-family:var(--form-title-font)]">
              {title}
            </h2>
            <p className="mt-1 text-base leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
              {message}
            </p>
            <p className="mt-3 text-sm text-(--form-sub)">
              {live ? t.closePage : t.previewConfirmation}
            </p>
            {(mode === "preview" || !onePerMember) && (
              <button
                type="button"
                className={`${FORM_GHOST_BUTTON} mt-3 -ml-4 underline-offset-4 hover:underline`}
                onClick={startOver}
              >
                {t.submitAnother}
              </button>
            )}
            {live && workspaceName && (
              <p className="mt-4 border-t border-(--form-rule) pt-4 text-sm text-(--form-sub) [overflow-wrap:anywhere]">
                {t.answersGoTo(workspaceName)}
              </p>
            )}
          </div>
        </form>
      </FormFrame>
    );
  }

  const path = formPath(definition, answers);
  const position = path.indexOf(pageIndex);
  const step = position === -1 ? history.length : position + 1;
  const total = Math.max(path.length, step);
  // Pages behind the respondent, so page 1 starts empty rather than half full.
  const completed = step - 1;
  const showProgress = pages.length > 1;
  const isFirst = history.length <= 1;
  const hasRequired = page?.questions.some((q) => q.required) ?? false;
  const empty = definition.items.length === 0;

  return (
    <FormFrame
      theme={definition.theme}
      title={title}
      workspaceName={workspaceName}
      footer={footer}
      className={className}
      device={device}
      landmark={mode === "live"}
    >
      <form
        ref={rootRef}
        noValidate
        aria-label={title}
        className="flex scroll-mt-4 flex-col gap-3"
        onSubmit={handleSubmit}
      >
        <div ref={pageHeadingRef} tabIndex={-1} className="flex flex-col gap-3 outline-none">
          {pageNotice && (
            <p
              role="status"
              className="flex items-start gap-2 rounded-lg border border-(--form-accent) bg-(--form-wash) px-4 py-3 text-sm text-(--form-ink)"
            >
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-(--form-accent)" />
              <span>{pageNotice}</span>
            </p>
          )}
          {showProgress && (
            <div className="px-1">
              <div className="mb-1.5 text-sm text-(--form-sub) tabular-nums">
                {t.pageOf(step, total)}
              </div>
              <div
                role="progressbar"
                aria-label={t.progress}
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={completed}
                aria-valuetext={t.pageOf(step, total)}
                className="h-1 overflow-hidden rounded-full bg-(--form-rule)"
              >
                <div
                  className="h-full rounded-full bg-(--form-accent) transition-[width] duration-300 ease-out motion-reduce:transition-none"
                  style={{ width: `${(completed / total) * 100}%` }}
                />
              </div>
            </div>
          )}

          {isFirst && (definition.description.trim() || hasRequired) && (
            <div className={FORM_CARD}>
              {definition.description.trim() && (
                <p className="text-base leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
                  {definition.description}
                </p>
              )}
              {hasRequired && (
                <p
                  className={`text-sm text-(--form-error) ${definition.description.trim() ? "mt-3" : ""}`}
                >
                  {t.requiredNote}
                </p>
              )}
            </div>
          )}

          {page?.section && (page.section.title.trim() || page.section.description) && (
            <div className={FORM_CARD}>
              {page.section.title.trim() && (
                <h2 className="text-lg leading-snug font-semibold [overflow-wrap:anywhere] [font-family:var(--form-title-font)]">
                  {page.section.title}
                </h2>
              )}
              {page.section.description && (
                <p className="mt-1 text-sm whitespace-pre-line text-(--form-sub)">
                  {page.section.description}
                </p>
              )}
            </div>
          )}
        </div>

        {empty && <div className={`${FORM_CARD} text-(--form-sub)`}>{t.emptyForm}</div>}

        {page?.questions.map((question) => (
          <FormQuestionField
            key={question.id}
            ref={(el) => {
              if (el) cardRefs.current.set(question.id, el);
              else cardRefs.current.delete(question.id);
            }}
            question={question}
            value={answers[question.id]}
            error={errors[question.id]}
            active={mode === "preview" && question.id === activeQuestionId}
            idPrefix={idPrefix}
            onChange={(value) => setAnswer(question.id, value)}
          />
        ))}

        {extraFields}

        {notice && (
          <p
            role="alert"
            className="flex items-start gap-1.5 px-1 text-sm text-(--form-error)"
          >
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{notice === "network" ? t.submitFailed : t.checkErrors}</span>
          </p>
        )}

        {!empty && (
          <div className="flex items-center justify-between gap-3 pt-1">
            {isFirst ? (
              <span />
            ) : (
              <button type="button" className={`${FORM_GHOST_BUTTON} -ml-1`} onClick={goBack}>
                {t.back}
              </button>
            )}
            <button
              type="submit"
              className={FORM_PRIMARY_BUTTON}
              disabled={status === "submitting"}
              aria-busy={status === "submitting" || undefined}
            >
              {status === "submitting" ? t.submitting : isLast ? t.submit : t.next}
            </button>
          </div>
        )}
      </form>
    </FormFrame>
  );
}
