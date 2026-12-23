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
  type FormBooking,
  type FormDefinition,
  type FormQuestion,
  type FormSlotCounts,
} from "@wafflebase/core/forms";
import { scrollBehavior } from "@/lib/scroll-behavior";
import { checkPageAnswers, type FormFieldError } from "./form-errors";
import { historyTo, restoreHistory } from "./page-history";
import {
  FORM_CARD,
  FORM_GHOST_BUTTON,
  FORM_PRIMARY_BUTTON,
  FormFrame,
} from "./form-frame";
import { FORM_TYPE } from "./form-type";
import { formHasHangul } from "./form-content-lang";
import { FormQuestionField } from "./form-question-field";
import { formRendererMessages } from "./messages";

export type FormSubmitResult =
  /** `bookings`: how each capacity question's slot was booked. */
  | { ok: true; bookings?: Record<string, FormBooking> }
  | { ok: false; errors: Record<string, FormAnswerError> }
  /** The server answered but could not take the response (a 5xx). */
  | { ok: false; unavailable: true }
  /** This question's slot filled up first and takes no waitlist. */
  | { ok: false; slotFull: string };

/** Booking counts for the form's capacity questions, on the respondent page. */
export type FormRendererSlots = {
  /** By question id, then slot answer; an absent slot has no bookings. */
  counts: FormSlotCounts;
  /** Months (`YYYY-MM`) whose counts are loaded. */
  months: ReadonlySet<string>;
  /** A capacity question's calendar shows `month`: load its counts. */
  onMonth: (month: string) => void;
};

export type FormRendererProps = {
  definition: FormDefinition;
  mode: "preview" | "live";
  workspaceName?: string;
  /** A quiet line under the workspace name, e.g. who the respondent is. */
  respondentNote?: string;
  /**
   * Preview: the builder's selected item. A question is shown, scrolled to
   * and marked; a section turns the preview to its page.
   */
  activeQuestionId?: string | null;
  device?: "phone" | "desktop";
  /**
   * Sends normalized answers. Resolve `{ ok: false, errors }` for answers the
   * server rejected; throw when the request never got an answer (the
   * respondent keeps their input and may submit again). Resolve
   * `{ ok: false, unavailable: true }` when the server answered with a
   * failure of its own. Preview without it confirms without sending.
   */
  onSubmit?: (answers: FormAnswers) => Promise<FormSubmitResult>;
  /** Answers to start from, e.g. restored from session storage. */
  initialAnswers?: FormAnswers;
  /**
   * The page walk to resume, e.g. restored from session storage. Pages off
   * the branch path for `initialAnswers` are dropped (see `restoreHistory`).
   */
  initialHistory?: readonly number[];
  /** Every change to the page walk, as page indexes, first page first. */
  onHistoryChange?: (history: number[]) => void;
  /**
   * Booking counts for `datetime` questions with a capacity. Without them
   * (the builder preview) every slot reads as unbooked.
   */
  slots?: FormRendererSlots;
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
type Notice = "network" | "server" | "invalid" | null;
type PendingFocus = "page" | "error" | null;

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
  respondentNote,
  activeQuestionId = null,
  device,
  onSubmit,
  initialAnswers,
  initialHistory,
  onAnswersChange,
  onHistoryChange,
  slots,
  extraFields,
  notice: pageNotice,
  footer,
  className,
}: FormRendererProps) {
  const t = formRendererMessages();
  const idPrefix = `form${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const pages = useMemo(() => formPages(definition), [definition]);
  const [answers, setAnswers] = useState<FormAnswers>(() => initialAnswers ?? {});
  const [history, setHistory] = useState<number[]>(() =>
    restoreHistory(definition, initialAnswers ?? {}, initialHistory),
  );
  const [errors, setErrors] = useState<Record<string, FormFieldError>>({});
  const [status, setStatus] = useState<Status>("filling");
  const [bookings, setBookings] = useState<Record<string, FormBooking>>({});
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
  const timeZone = definition.settings.timeZone;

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

  const onHistoryChangeRef = useRef(onHistoryChange);
  onHistoryChangeRef.current = onHistoryChange;
  const firstHistory = useRef(true);
  useEffect(() => {
    if (firstHistory.current) {
      firstHistory.current = false;
      return;
    }
    onHistoryChangeRef.current?.(history);
  }, [history]);

  // Preview: every new selection in the builder resets the preview to the
  // selected item's page, even after the author clicked through a branch to
  // another page. So does an edit that moves the selected item to another
  // page. Other edits (typing in the inspector) leave the page walk alone, so
  // a branch the author is testing survives them.
  const activePage = activeQuestionId
    ? pages.findIndex(
        (p) =>
          p.section?.id === activeQuestionId ||
          p.questions.some((q) => q.id === activeQuestionId),
      )
    : -1;
  const activeIsSection = activePage !== -1 && pages[activePage].section?.id === activeQuestionId;
  const answersRef = useRef(answers);
  answersRef.current = answers;
  useEffect(() => {
    if (activePage === -1) return;
    setStatus("filling");
    setErrors({});
    setNotice(null);
    setHistory(historyTo(definition, answersRef.current, activePage));
    // `definition` is read for the walk only: a new selection, or the
    // selection moving page, is what resets it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeQuestionId, activePage]);

  useLayoutEffect(() => {
    if (!activeQuestionId || status !== "filling") return;
    const target = activeIsSection ? rootRef.current : cardRefs.current.get(activeQuestionId);
    target?.scrollIntoView?.({ block: "nearest", behavior: scrollBehavior() });
  }, [activeQuestionId, activeIsSection, pageIndex, status]);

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
          { timeZone },
        );
        return recheck[questionId] ? { ...rest, [questionId]: recheck[questionId] } : rest;
      });
    },
    [page, timeZone],
  );

  /** Shows `errs` on the earliest page of the respondent's path holding one. */
  const showErrors = (errs: Record<string, FormFieldError>, current = answers) => {
    const path = formPath(definition, current);
    const target =
      path.find((i) => pages[i].questions.some((q) => errs[q.id])) ?? pageIndex;
    setErrors(errs);
    if (target !== pageIndex) setHistory(historyTo(definition, current, target));
    pendingFocus.current = "error";
  };

  const goNext = () => {
    const pageErrors = checkPageAnswers(page?.questions ?? [], answers, { timeZone });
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
        setBookings(outcome.bookings ?? {});
        setStatus("submitted");
        pendingFocus.current = "page";
      } else if ("slotFull" in outcome) {
        // The slot is gone: drop it so the respondent picks again.
        const questionId = outcome.slotFull;
        // From the latest answers: fields stay editable while a submit is
        // in flight, and an edit made meanwhile must survive — including a
        // different slot picked for this very question.
        const latest = answersRef.current;
        setStatus("filling");
        if (latest[questionId] === result.answers[questionId]) {
          const rest = { ...latest };
          delete rest[questionId];
          setAnswers(rest);
          showErrors({ [questionId]: "slot-full" }, rest);
        }
      } else if ("unavailable" in outcome) {
        setStatus("filling");
        setNotice("server");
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
    setBookings({});
    setErrors({});
    setNotice(null);
    setHistory([0]);
    setStatus("filling");
    pendingFocus.current = "page";
  };

  const title = definition.title.trim() || t.untitledForm;
  const hangul = useMemo(() => formHasHangul(definition), [definition]);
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
        respondentNote={respondentNote}
        footer={footer}
        className={className}
        device={device}
        landmark={mode === "live"}
        hangul={hangul}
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
            {/* The frame's header already names the form. */}
            <h2 className={`mt-4 ${FORM_TYPE.sectionTitle}`}>{t.responseSent}</h2>
            <p className="mt-1 whitespace-pre-line text-pretty">{message}</p>
            <BookingNotes definition={definition} bookings={bookings} />
            <p className={`mt-3 ${FORM_TYPE.meta} text-(--form-sub)`}>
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
              <p className={`mt-4 border-t border-(--form-rule) pt-4 ${FORM_TYPE.meta} text-(--form-sub)`}>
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
  // The label is "Page n" with no total: a branch can add pages ahead, and a
  // total that grows mid-form reads as a broken promise. The bar estimates
  // the rest from the path the answers so far take: page 1 starts empty and
  // the last page of the respondent's own path is full.
  const remaining = Math.max(path.length - step, 0);
  const percent = isLast
    ? 100
    : Math.round(((step - 1) / (step - 1 + Math.max(remaining, 1))) * 100);
  const showProgress = pages.length > 1;
  const isFirst = history.length <= 1;
  const hasRequired = page?.questions.some((q) => q.required) ?? false;
  const empty = definition.items.length === 0;

  return (
    <FormFrame
      theme={definition.theme}
      title={title}
      workspaceName={workspaceName}
      respondentNote={respondentNote}
      footer={footer}
      className={className}
      device={device}
      landmark={mode === "live"}
      hangul={hangul}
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
              className={`flex items-start gap-2 rounded-lg border border-(--form-accent) bg-(--form-wash) px-4 py-3 ${FORM_TYPE.meta} text-(--form-ink)`}
            >
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-(--form-accent)" />
              <span>{pageNotice}</span>
            </p>
          )}
          {showProgress && (
            <div className="px-1">
              <div className={`mb-1.5 ${FORM_TYPE.meta} ${FORM_TYPE.figures} text-(--form-sub)`}>
                {t.page(step)}
              </div>
              <div
                role="progressbar"
                aria-label={t.progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-valuetext={t.progressText(step, percent)}
                className="h-1 overflow-hidden rounded-full bg-(--form-rule)"
              >
                <div
                  className="h-full rounded-full bg-(--form-accent) transition-[width] duration-300 ease-out motion-reduce:transition-none"
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>
          )}

          {isFirst && (definition.description.trim() || hasRequired) && (
            <div className={FORM_CARD}>
              {definition.description.trim() && (
                // Instructions often carry a contact or a code to copy, so
                // they stay selectable on a touch screen.
                <p data-selectable className="whitespace-pre-line text-pretty">
                  {definition.description}
                </p>
              )}
              {hasRequired && (
                <p
                  className={`${FORM_TYPE.meta} text-(--form-sub) ${definition.description.trim() ? "mt-3" : ""}`}
                >
                  <span className="text-(--form-error)">*</span> {t.requiredNote}
                </p>
              )}
            </div>
          )}

          {page?.section && (page.section.title.trim() || page.section.description) && (
            <div className={FORM_CARD}>
              {page.section.title.trim() && (
                <h2 className={FORM_TYPE.sectionTitle}>{page.section.title}</h2>
              )}
              {page.section.description && (
                <p data-selectable className={`mt-1 whitespace-pre-line ${FORM_TYPE.help}`}>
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
            timeZone={timeZone}
            slots={
              slots && question.type === "datetime"
                ? {
                    counts: slots.counts[question.id],
                    months: slots.months,
                    onMonth: slots.onMonth,
                  }
                : undefined
            }
            onChange={(value) => setAnswer(question.id, value)}
          />
        ))}

        {extraFields}

        {notice && (
          <p
            role="alert"
            className={`flex items-start gap-1.5 px-1 ${FORM_TYPE.error}`}
          >
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>
              {notice === "network"
                ? t.submitFailed
                : notice === "server"
                  ? t.submitUnavailable
                  : t.checkErrors}
            </span>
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

/**
 * How each slot was booked, after the confirmation message: a waitlist
 * place tells the respondent where they stand. With more than one capacity
 * question, each line names its question.
 */
function BookingNotes({
  definition,
  bookings,
}: {
  definition: FormDefinition;
  bookings: Record<string, FormBooking>;
}) {
  const t = formRendererMessages();
  const booked = definition.items.filter(
    (item): item is FormQuestion =>
      item.kind === "question" &&
      Object.prototype.hasOwnProperty.call(bookings, item.id),
  );
  if (booked.length === 0) return null;
  return (
    <ul className="mt-3 flex flex-col gap-1 rounded-md border border-(--form-rule) bg-(--form-wash) px-3 py-2">
      {booked.map((item) => {
        const booking = bookings[item.id];
        const line =
          booking.status === "waitlisted"
            ? t.booking.waitlisted(booking.position)
            : t.booking.confirmed;
        const title = item.title.trim() || t.untitledQuestion;
        return (
          <li key={item.id} className="text-pretty">
            {booked.length > 1 ? t.booking.forQuestion(title, line) : line}
          </li>
        );
      })}
    </ul>
  );
}
