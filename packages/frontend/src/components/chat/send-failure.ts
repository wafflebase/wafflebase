import { randomUuid } from "@wafflebase/core/uuid";
import { HttpError } from "@/api/http-error";
import { chatMessages } from "./messages";

/** Why a send failed, as its row reports it. */
export interface SendFailure {
  /** Text for the reader, or null when "Not sent" is all there is to say. */
  reason: string | null;
  /** Whether sending it again could succeed. */
  retryable: boolean;
}

/**
 * Sort a failed post into one the reader can retry and one they cannot.
 *
 * A 4xx refusal is the server's answer about this message — a body too long,
 * a channel gone or archived — and the same request will be refused again,
 * so it shows the server's reason with no Retry. A 429 says only "not now",
 * and a 408 that the request never arrived; both are worth another try. A
 * network failure or a 5xx carries no text written for a reader and may
 * well succeed next time. (A 401 never gets here: `fetchWithAuth` refreshes
 * the session or signs out.)
 */
export function classifySendFailure(err: unknown): SendFailure {
  if (!(err instanceof HttpError) || err.status >= 500) {
    return { reason: null, retryable: true };
  }
  if (err.status === 429 || err.status === 408) {
    return { reason: err.message || null, retryable: true };
  }
  return {
    reason: err.message || chatMessages().notices.serverRefused,
    retryable: false,
  };
}

/**
 * A new send's id, reused on every retry so the server can tell a retry from
 * a second message.
 */
export function newClientId(): string {
  return randomUuid();
}
