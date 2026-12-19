import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import type { FormAnswers, FormTheme, PublicFormView } from "@wafflebase/core/forms";
import {
  fetchPublicForm,
  isPublicFormError,
  submitPublicForm,
  type PublicFormErrorCode,
} from "@/api/public-forms";
import { Loader } from "@/components/loader";
import { loginPathFor } from "@/app/login/login-path";
import { setPageTitle } from "@/lib/page-title";
import {
  FORM_CARD,
  FORM_GHOST_BUTTON,
  FORM_PRIMARY_BUTTON,
  FormFrame,
} from "@/app/forms/renderer/form-frame";
import { FORM_TYPE } from "@/app/forms/renderer/form-type";
import { FormRenderer, type FormSubmitResult } from "@/app/forms/renderer/form-renderer";
import { formRendererMessages } from "@/app/forms/renderer/messages";
import { formRespondMessages } from "./messages";
import { carryAnswers } from "./carry-answers";
import { useRespondentLocale } from "./respondent-locale";
import { useSlotCounts } from "./use-slot-counts";

type LoadState =
  | { kind: "loading" }
  | {
      kind: "ready";
      view: PublicFormView;
      /** Answers carried over a republish; they win over the stored draft. */
      carried?: FormAnswers;
      /** Set after a republish under the respondent. */
      updated?: boolean;
    }
  | { kind: "error"; code: PublicFormErrorCode | "network" };

/** What the page shows once the form is loaded, besides the form itself. */
type Blocked = "closed" | "already-responded" | null;

const PLAIN_THEME: FormTheme = { preset: "plain" };

function storageKey(view: PublicFormView): string {
  return `wafflebase:form-answers:${view.publicId}:v${view.version}`;
}

/** The page walk beside the answers, so a reload resumes on the same page. */
function pagesKey(view: PublicFormView): string {
  return `${storageKey(view)}:pages`;
}

/**
 * In-progress answers survive a reload or a dropped connection, per
 * publication version (a republished form may have different questions).
 * Storage can be missing or refuse writes (private mode, quota), so every
 * access is best-effort.
 */
function readSaved(view: PublicFormView): FormAnswers | undefined {
  try {
    const raw = window.sessionStorage.getItem(storageKey(view));
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as FormAnswers)
      : undefined;
  } catch {
    return undefined;
  }
}

function writeSaved(view: PublicFormView, answers: FormAnswers): void {
  try {
    if (Object.keys(answers).length === 0) {
      window.sessionStorage.removeItem(storageKey(view));
    } else {
      window.sessionStorage.setItem(storageKey(view), JSON.stringify(answers));
    }
  } catch {
    // Best-effort: the form still works without persistence.
  }
}

/**
 * The saved page walk, as page indexes. The renderer clamps it to the pages
 * the restored answers can reach, so only the shape is checked here.
 */
function readSavedPages(view: PublicFormView): number[] | undefined {
  try {
    const raw = window.sessionStorage.getItem(pagesKey(view));
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((n) => Number.isInteger(n) && n >= 0)
      ? (parsed as number[])
      : undefined;
  } catch {
    return undefined;
  }
}

function writeSavedPages(view: PublicFormView, history: number[]): void {
  try {
    if (history.length <= 1 && (history[0] ?? 0) === 0) {
      window.sessionStorage.removeItem(pagesKey(view));
    } else {
      window.sessionStorage.setItem(pagesKey(view), JSON.stringify(history));
    }
  } catch {
    // Best-effort, as with the answers.
  }
}

function clearSaved(view: PublicFormView): void {
  try {
    window.sessionStorage.removeItem(storageKey(view));
    window.sessionStorage.removeItem(pagesKey(view));
  } catch {
    // Ignore: nothing to clear when storage is unavailable.
  }
}

/** The workspace already names itself in the header; the footer credits the product. */
function Footer() {
  const t = formRespondMessages();
  return (
    <footer className="mx-auto flex w-full max-w-[40rem] justify-center px-4 pt-4 pb-8 text-center text-(--form-sub)">
      <Link
        to="/"
        className="text-xs underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--form-accent)"
      >
        {t.madeWith}
      </Link>
    </footer>
  );
}

/** A themed page holding one message card instead of the form. */
function NoticePage({
  theme,
  title,
  workspaceName,
  heading,
  body,
  action,
}: {
  theme: FormTheme | undefined;
  title: string;
  workspaceName?: string;
  heading?: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <FormFrame
      theme={theme}
      title={title}
      workspaceName={workspaceName}
      className="min-h-dvh"
      footer={<Footer />}
    >
      <div className={FORM_CARD}>
        {heading && (
          <h2 className={`mb-1 ${FORM_TYPE.sectionTitle}`}>{heading}</h2>
        )}
        <p className="whitespace-pre-line text-pretty">{body}</p>
        {action && <div className="mt-4 flex flex-wrap gap-2">{action}</div>}
      </div>
    </FormFrame>
  );
}

/**
 * The public respondent page, `/r/:publicId`: no app chrome, the author's
 * theme, and the published version of the form only (never the Yorkie
 * document). See docs/design/forms/forms.md, "Respondent page".
 */
export default function FormRespondPage() {
  // Before any message table is read below.
  useRespondentLocale();
  const { publicId = "" } = useParams<{ publicId: string }>();
  const t = formRespondMessages();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [blocked, setBlocked] = useState<Blocked>(null);
  const [attempt, setAttempt] = useState(0);
  const honeypotRef = useRef<HTMLInputElement>(null);
  /** The renderer's answers as typed, including pages off the branch path. */
  const latestAnswers = useRef<FormAnswers>({});

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    setBlocked(null);
    fetchPublicForm(publicId).then(
      (view) => {
        if (!cancelled) setState({ kind: "ready", view });
      },
      (error: unknown) => {
        if (cancelled) return;
        setState({
          kind: "error",
          code: isPublicFormError(error) ? error.code : "network",
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [publicId, attempt]);

  const view = state.kind === "ready" ? state.view : null;
  const { slots, refresh: refreshSlots } = useSlotCounts(publicId, view?.definition);
  const formTitle = view?.definition.title.trim();
  useEffect(() => {
    setPageTitle(formTitle || formRendererMessages().untitledForm);
  }, [formTitle]);

  const carried = state.kind === "ready" ? state.carried : undefined;
  const initialAnswers = useMemo(
    () => carried ?? (view ? readSaved(view) : undefined),
    [carried, view],
  );
  useEffect(() => {
    latestAnswers.current = initialAnswers ?? {};
  }, [initialAnswers]);
  // A republished version may have other pages: carried answers start over
  // on its first page.
  const initialHistory = useMemo(
    () => (view && !carried ? readSavedPages(view) : undefined),
    [carried, view],
  );

  /**
   * The author republished while this respondent was filling in the form:
   * load the new version, keep every answer that still fits, move the draft
   * to the new version's key, and let the respondent review before
   * submitting again. Never submits on their behalf.
   */
  const reloadUpdated = useCallback(
    async (previous: PublicFormView, answers: FormAnswers) => {
      const next = await fetchPublicForm(publicId);
      const kept = carryAnswers(previous.definition, next.definition, answers);
      clearSaved(previous);
      writeSaved(next, kept);
      setState({ kind: "ready", view: next, carried: kept, updated: true });
    },
    [publicId],
  );

  const handleSubmit = useCallback(
    async (answers: FormAnswers): Promise<FormSubmitResult> => {
      if (!view) return { ok: true };
      try {
        const { bookings } = await submitPublicForm(publicId, {
          answers,
          version: view.version,
          website: honeypotRef.current?.value ?? "",
        });
        clearSaved(view);
        return { ok: true, bookings };
      } catch (error) {
        if (isPublicFormError(error)) {
          if (error.code === "invalid") return { ok: false, errors: error.errors };
          if (error.code === "unavailable") return { ok: false, unavailable: true };
          if (error.code === "closed" || error.code === "already-responded") {
            setBlocked(error.code);
            return { ok: true };
          }
          if (error.code === "slot-full" && error.questionId) {
            // Someone took the last seat first: show the fresh counts and
            // let the respondent pick again.
            refreshSlots();
            return { ok: false, slotFull: error.questionId };
          }
          if (error.code === "form-updated") {
            // A failed reload throws, and the renderer offers to submit again.
            await reloadUpdated(view, { ...latestAnswers.current, ...answers });
            // The renderer remounts on the new version; this one stays
            // "submitting" until then instead of flashing a confirmation.
            return new Promise<FormSubmitResult>(() => {});
          }
        }
        // Network failure or another refusal: the renderer keeps the answers
        // and offers to submit again.
        throw error;
      }
    },
    [publicId, refreshSlots, reloadUpdated, view],
  );

  if (state.kind === "loading") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <Loader />
      </div>
    );
  }

  if (state.kind === "error") {
    const loginPath = loginPathFor({ pathname: `/r/${publicId}` });
    switch (state.code) {
      case "not-found":
        return <NoticePage theme={PLAIN_THEME} title={t.notFoundTitle} body={t.notFoundBody} />;
      case "sign-in-required":
        return (
          <NoticePage
            theme={PLAIN_THEME}
            title={t.signInTitle}
            body={t.signInBody}
            action={
              <Link to={loginPath} className={FORM_PRIMARY_BUTTON}>
                {t.signIn}
              </Link>
            }
          />
        );
      case "forbidden":
        return (
          <NoticePage
            theme={PLAIN_THEME}
            title={t.forbiddenTitle}
            body={t.forbiddenBody}
            action={
              <Link to={loginPath} className={FORM_GHOST_BUTTON}>
                {t.switchAccount}
              </Link>
            }
          />
        );
      default:
        return (
          <NoticePage
            theme={PLAIN_THEME}
            title={t.loadFailedTitle}
            body={state.code === "unavailable" ? t.loadUnavailableBody : t.loadFailedBody}
            action={
              <button
                type="button"
                className={FORM_PRIMARY_BUTTON}
                onClick={() => setAttempt((n) => n + 1)}
              >
                {t.retry}
              </button>
            }
          />
        );
    }
  }

  const { definition, workspaceName } = state.view;
  const title = definition.title.trim() || formRendererMessages().untitledForm;
  const closed = blocked === "closed" || (!state.view.accepting && blocked === null);
  const already =
    blocked === "already-responded" || (state.view.alreadyResponded && blocked === null);

  if (closed) {
    return (
      <NoticePage
        theme={definition.theme}
        title={title}
        workspaceName={workspaceName}
        body={definition.settings.closedMessage.trim() || t.closedDefault}
      />
    );
  }
  if (already) {
    return (
      <NoticePage
        theme={definition.theme}
        title={title}
        workspaceName={workspaceName}
        heading={t.alreadyTitle}
        body={t.alreadyBody}
      />
    );
  }

  return (
    <FormRenderer
      // A new version starts a fresh renderer from the carried answers.
      key={state.view.version}
      definition={definition}
      mode="live"
      workspaceName={workspaceName}
      // A `link` form never asks who is responding, so say so up front.
      // The public view carries no member name, so a `members` form shows
      // nothing here rather than a guess.
      respondentNote={definition.settings.audience === "link" ? t.anonymous : undefined}
      initialAnswers={initialAnswers}
      slots={slots}
      initialHistory={initialHistory}
      onHistoryChange={(history) => writeSavedPages(state.view, history)}
      notice={state.updated ? t.formUpdated : undefined}
      onAnswersChange={(answers) => {
        latestAnswers.current = answers;
        writeSaved(state.view, answers);
      }}
      onSubmit={handleSubmit}
      className="min-h-dvh"
      footer={<Footer />}
      extraFields={
        // Honeypot: off-screen rather than `display: none` (some bots skip
        // hidden inputs), out of the tab order and hidden from assistive tech.
        // The input name is deliberately meaningless: autofill heuristics key
        // on names like "website" or "url", and an autofilled honeypot would
        // silently drop a real respondent's answers.
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label>
            {t.honeypot}
            <input
              ref={honeypotRef}
              type="text"
              name="wb-confirm-ref"
              tabIndex={-1}
              autoComplete="off"
              defaultValue=""
            />
          </label>
        </div>
      }
    />
  );
}
