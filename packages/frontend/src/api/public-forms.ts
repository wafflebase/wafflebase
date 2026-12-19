import type {
  FormAnswerError,
  FormSlotCounts,
  FormSubmitRequest,
  FormSubmitResponse,
  PublicFormView,
} from "@wafflebase/core/forms";
import { refreshAuthSession } from "./auth";
import { HttpError, parseRetryAfterMs } from "./http-error";
import { seg } from "./url";

const BACKEND_BASE = import.meta.env.VITE_BACKEND_API_URL ?? "";

/**
 * Why the public form endpoints refused a request, as the respondent page
 * needs to tell the cases apart:
 *
 * - `sign-in-required`: a `members` form and no member session (401).
 * - `forbidden`: signed in, but not a member of the form's workspace (403).
 * - `not-found`: unknown or unpublished public id (404).
 * - `closed`: the form stopped accepting responses (409).
 * - `already-responded`: one response per member, and this member has one (409).
 * - `form-updated`: the author republished since the respondent loaded the
 *   form (409); `version` is the current one. Reload the view and resubmit.
 * - `slot-full`: a `datetime` answer's slot filled up and takes no waitlist
 *   (409); `questionId` names the question. Pick another slot.
 * - `invalid`: the answers failed server validation (422); see `errors`.
 * - `unavailable`: the server answered with a failure of its own (5xx).
 *   Worth a retry in a minute; the respondent's connection is fine.
 * - `failed`: anything else (rate limit, a proxy's 4xx). Worth a retry.
 *
 * A request that never got an answer is not one of these: `fetch` throws
 * its own `TypeError`, which callers read as a connection problem.
 */
export type PublicFormErrorCode =
  | "sign-in-required"
  | "forbidden"
  | "not-found"
  | "closed"
  | "already-responded"
  | "form-updated"
  | "slot-full"
  | "invalid"
  | "unavailable"
  | "failed";

export class PublicFormError extends HttpError {
  readonly code: PublicFormErrorCode;
  /** Per-question errors, for `invalid`. */
  readonly errors: Record<string, FormAnswerError>;
  /** For `form-updated`: the publication version now live, when sent. */
  readonly version?: number;
  /** For `slot-full`: the question whose slot filled up, when sent. */
  readonly questionId?: string;

  constructor(
    code: PublicFormErrorCode,
    status: number,
    options: {
      errors?: Record<string, FormAnswerError>;
      retryAfterMs?: number;
      version?: number;
      questionId?: string;
    } = {},
  ) {
    super(`Public form request failed: ${code}`, status, options.retryAfterMs);
    this.name = "PublicFormError";
    this.code = code;
    this.errors = options.errors ?? {};
    this.version = options.version;
    this.questionId = options.questionId;
  }
}

export function isPublicFormError(error: unknown): error is PublicFormError {
  return error instanceof PublicFormError;
}

function formUrl(publicId: string, suffix = ""): string {
  return `${BACKEND_BASE}/api/v1/public/forms/${seg(publicId)}${suffix}`;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await response.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Reads a 409 body's reason: an explicit `code`, else the message's words. */
function conflictCode(body: Record<string, unknown>): PublicFormErrorCode {
  const code = typeof body.code === "string" ? body.code : "";
  if (
    code === "already-responded" ||
    code === "closed" ||
    code === "form-updated" ||
    code === "slot-full"
  ) {
    return code;
  }
  const message = typeof body.message === "string" ? body.message : "";
  return /already/i.test(message) ? "already-responded" : "closed";
}

function answerErrors(body: Record<string, unknown>): Record<string, FormAnswerError> {
  const errors = body.errors;
  if (!errors || typeof errors !== "object" || Array.isArray(errors)) return {};
  const result: Record<string, FormAnswerError> = {};
  for (const [id, value] of Object.entries(errors)) {
    if (typeof value === "string") result[id] = value as FormAnswerError;
  }
  return result;
}

async function toError(response: Response): Promise<PublicFormError> {
  const { status } = response;
  const retryAfterMs = parseRetryAfterMs(response);
  if (status === 401) return new PublicFormError("sign-in-required", status);
  if (status === 403) return new PublicFormError("forbidden", status);
  if (status === 404) return new PublicFormError("not-found", status);
  if (status === 409) {
    const body = await readJson(response);
    return new PublicFormError(conflictCode(body), status, {
      version: typeof body.version === "number" ? body.version : undefined,
      questionId: typeof body.questionId === "string" ? body.questionId : undefined,
    });
  }
  if (status === 422) {
    return new PublicFormError("invalid", status, {
      errors: answerErrors(await readJson(response)),
    });
  }
  if (status >= 500) return new PublicFormError("unavailable", status, { retryAfterMs });
  return new PublicFormError("failed", status, { retryAfterMs });
}

/**
 * Sends a public form request with the session cookie, so a signed-in member
 * is recognized. The endpoints take optional auth, so an expired access
 * token answers 401 like no session at all: refresh once and retry before
 * concluding the respondent must sign in. Never redirects or signs out, the
 * way `fetchWithAuth` does: an anonymous respondent has nothing to lose.
 */
async function send(url: string, init: RequestInit): Promise<Response> {
  const request = () => fetch(url, { ...init, credentials: "include" });
  const response = await request();
  if (response.status !== 401) return response;
  return (await refreshAuthSession()) ? request() : response;
}

/**
 * The published form a respondent renders. Throws {@link PublicFormError}
 * (`not-found`, `sign-in-required`, `forbidden`, `unavailable`, `failed`), or the
 * `TypeError` `fetch` throws when the network is down.
 */
export async function fetchPublicForm(publicId: string): Promise<PublicFormView> {
  const response = await send(formUrl(publicId), { method: "GET" });
  if (!response.ok) throw await toError(response);
  return response.json();
}

/**
 * Submits a response. `version` is required: it is the publication the
 * respondent saw, and the server refuses answers to a version that is no
 * longer live. Throws {@link PublicFormError}: `invalid` with per-question
 * `errors` on 422; `closed`, `already-responded`, `form-updated` or
 * `slot-full` (with `questionId`) on 409; `unavailable` on a 5xx. A network failure throws `fetch`'s `TypeError`.
 */
export async function submitPublicForm(
  publicId: string,
  body: FormSubmitRequest & { version: number },
): Promise<FormSubmitResponse> {
  const response = await send(formUrl(publicId, "/responses"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await toError(response);
  return response.json();
}

/**
 * Bookings so far on the form's capacity slots between `from` and `to`
 * (`YYYY-MM-DD`, inclusive, at most 62 days apart), by question id, then by
 * slot answer. A slot with no booking is absent. Only labels: the server
 * decides a booking under its own lock. Throws like {@link fetchPublicForm}.
 */
export async function fetchPublicFormSlots(
  publicId: string,
  from: string,
  to: string,
): Promise<FormSlotCounts> {
  const query = new URLSearchParams({ from, to }).toString();
  const response = await send(formUrl(publicId, `/slots?${query}`), { method: "GET" });
  if (!response.ok) throw await toError(response);
  return response.json();
}
