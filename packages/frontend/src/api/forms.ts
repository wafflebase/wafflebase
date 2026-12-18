import type {
  FormDefinition,
  FormResponsesPage,
  FormStatus,
  PublicFormView,
} from "@wafflebase/core/forms";
import type { FormLiveSettings } from "@/types/form-document";
import { fetchWithAuth } from "./auth";
import { formsApiMessages } from "./forms.messages";
import { assertOk } from "./http-error";
import { seg } from "./url";

const BACKEND_BASE = import.meta.env.VITE_BACKEND_API_URL ?? "";

function formUrl(workspaceId: string, documentId: string, suffix = ""): string {
  return `${BACKEND_BASE}/api/v1/workspaces/${seg(workspaceId)}/forms/${seg(documentId)}${suffix}`;
}

/** `GET …/forms/:documentId`: publication, link and ingestion counts. */
export async function fetchFormStatus(
  workspaceId: string,
  documentId: string,
): Promise<FormStatus> {
  const res = await fetchWithAuth(formUrl(workspaceId, documentId));
  await assertOk(res, formsApiMessages().loadStatusFailed);
  return res.json();
}

/**
 * `POST …/publish`. The backend reads the definition from the Yorkie
 * document and snapshots it; the client never sends it.
 */
export async function publishForm(
  workspaceId: string,
  documentId: string,
): Promise<FormStatus> {
  const res = await fetchWithAuth(formUrl(workspaceId, documentId, "/publish"), {
    method: "POST",
  });
  await assertOk(res, formsApiMessages().publishFailed);
  return res.json();
}

/**
 * `POST …/link`. Without `sheetId` the backend creates a new response sheet
 * in the form's folder; with one it adds a response tab to that sheet.
 */
export async function linkFormSheet(
  workspaceId: string,
  documentId: string,
  sheetId?: string,
): Promise<FormStatus> {
  const res = await fetchWithAuth(formUrl(workspaceId, documentId, "/link"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sheetId ? { sheetId } : {}),
  });
  await assertOk(res, formsApiMessages().linkFailed);
  return res.json();
}

/**
 * `PUT …/live-settings`: changes the settings that apply to the live
 * publication right away, without a publish (accepting, the closed message,
 * notifications, the response sheet's time zone). Only the keys given change.
 * Answers `409 { code: 'not-published' }` before the first publish; the
 * builder only calls it once a publication exists.
 */
export async function setFormLiveSettings(
  workspaceId: string,
  documentId: string,
  patch: FormLiveSettings,
): Promise<FormStatus> {
  const res = await fetchWithAuth(formUrl(workspaceId, documentId, "/live-settings"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  await assertOk(res, formsApiMessages().setLiveSettingsFailed);
  return res.json();
}

/**
 * Opens or closes the live publication right away; `closedMessage`, when
 * given, replaces the message closed respondents see. A shorthand for
 * {@link setFormLiveSettings}.
 */
export function setFormAccepting(
  workspaceId: string,
  documentId: string,
  accepting: boolean,
  closedMessage?: string,
): Promise<FormStatus> {
  return setFormLiveSettings(
    workspaceId,
    documentId,
    closedMessage === undefined ? { accepting } : { accepting, closedMessage },
  );
}

/** `GET …/responses?offset&limit`: rows read from the linked response tab. */
export async function fetchFormResponses(
  workspaceId: string,
  documentId: string,
  opts?: { offset?: number; limit?: number },
): Promise<FormResponsesPage> {
  const params = new URLSearchParams();
  if (opts?.offset !== undefined) params.set("offset", String(opts.offset));
  if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
  const query = params.toString();
  const res = await fetchWithAuth(
    formUrl(workspaceId, documentId, `/responses${query ? `?${query}` : ""}`),
  );
  await assertOk(res, formsApiMessages().loadResponsesFailed);
  return res.json();
}

/**
 * The definition respondents currently see, for the builder's "Draft
 * changes" marker. Reads the public view as the signed-in author, so a
 * `members` form answers too.
 */
export async function fetchPublishedFormDefinition(
  publicId: string,
): Promise<FormDefinition> {
  const res = await fetchWithAuth(
    `${BACKEND_BASE}/api/v1/public/forms/${seg(publicId)}`,
  );
  await assertOk(res, formsApiMessages().loadPublishedFailed);
  const view = (await res.json()) as PublicFormView;
  return view.definition;
}

/** The respondent page URL for a publication, on this app's origin. */
export function formRespondUrl(publicId: string): string {
  return `${window.location.origin}/r/${seg(publicId)}`;
}
