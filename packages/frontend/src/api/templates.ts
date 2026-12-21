import { LOCALES, type Locale } from "@wafflebase/core/i18n";
import { documentsApiMessages } from "./documents.messages";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import { seg } from "./url";
import type { Document } from "@/types/documents";
import { browserTimeZone } from "@/types/form-document";

/**
 * The template gallery — publishing a document as a template and starting a
 * new document from one. See docs/design/template-gallery.md.
 */
export type TemplateVisibility = "unlisted" | "workspace" | "public";

/** The languages a listing may claim; the backend's `TEMPLATE_LOCALES`. */
export const TEMPLATE_LOCALES = LOCALES;
export type TemplateLocale = Locale;

export type TemplateListing = {
  id: string;
  documentId: string;
  documentType: string;
  title: string;
  description: string | null;
  category: string | null;
  /**
   * The language the card and content are written in. Optional because the
   * frontend ships ahead of the backend: a backend from before the column
   * existed omits it, and such a listing is English.
   */
  locale?: TemplateLocale;
  tags: string[];
  thumbnailId: string | null;
  visibility: TemplateVisibility;
  status: string;
  useCount: number;
  publishedAt: string | null;
  author: { id: number; username: string; photo: string | null } | null;
  /**
   * The `viewer` share token backing the read-only preview, or `null` if that
   * link was revoked — the landing page then shows the card without a live
   * preview rather than failing.
   */
  previewToken: string | null;
  canManage: boolean;
  /**
   * The review decision, present only for the listing's manager (and for a
   * reviewer reading their own queue). A rejected or removed listing is one
   * its publisher can no longer act on, so the reason has to be reachable
   * somewhere they can see it — the notification carrying the same note is
   * best-effort, and is suppressed when the reviewer is the publisher.
   */
  review: {
    submittedAt: string | null;
    reviewedAt: string | null;
    note: string | null;
    /**
     * The content watermark as of this response. A reviewer echoes it back
     * when approving, which is what makes the approval about the version they
     * read rather than about whatever the row holds by then.
     */
    contentAt: string | null;
  } | null;
};

/**
 * A gallery card. `TemplateListing` minus two fields the collection endpoint
 * does not return, so the type has neither to read: `previewToken` (a page of
 * cards would be a page of non-expiring read capabilities) and `documentId`
 * (a public card is anonymously enumerable, and a document id is a Yorkie doc
 * key by string concatenation).
 */
export type TemplateCard = Omit<TemplateListing, "previewToken" | "documentId">;

export type TemplateBrowsePage = {
  items: TemplateCard[];
  /** Pass back as `cursor`; `null` on the last page. */
  nextCursor: string | null;
};

export type BrowseTemplatesQuery = {
  scope: "workspace" | "public";
  workspaceId?: string;
  type?: string;
  category?: string;
  /** Only listings in this language; omitted = every locale. */
  locale?: TemplateLocale;
  tag?: string;
  q?: string;
  sort?: "popular" | "recent";
  cursor?: string;
  limit?: number;
};

/** Browse listings the caller may see. Never returns a preview token. */
export async function browseTemplates(
  query: BrowseTemplatesQuery
): Promise<TemplateBrowsePage> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/templates?${params.toString()}`
  );
  await assertOk(response, documentsApiMessages().loadTemplatesFailed);
  return response.json();
}

export type PublishTemplateInput = {
  title?: string;
  /**
   * `null` clears it on update; omitting the field leaves it unchanged.
   * `@IsOptional()` skips validation for null, so it reaches the service —
   * the same route `category` below already relies on.
   */
  description?: string | null;
  /** `null` clears it; omitting the field leaves it unchanged. */
  category?: string | null;
  /** A card field: changing it on an approved listing returns it to review. */
  locale?: TemplateLocale;
  tags?: string[];
  thumbnailId?: string;
  visibility?: TemplateVisibility;
  acceptLicense?: boolean;
};

/** Publish (or re-publish) a document as a template. Manager-gated. */
export async function publishTemplate(
  documentId: string,
  input: PublishTemplateInput = {}
): Promise<TemplateListing> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(documentId)}/template`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }
  );
  await assertOk(response, documentsApiMessages().publishTemplateFailed);
  return response.json();
}

/** The listing attached to a document, or `null` if it is not published. */
export async function getDocumentTemplate(
  documentId: string
): Promise<TemplateListing | null> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(documentId)}/template`
  );
  await assertOk(response, documentsApiMessages().loadTemplateFailed);
  // An unpublished document answers `200` with an empty body — Nest
  // serializes a handler's `null` as nothing at all — so `response.json()`
  // would throw "Unexpected end of JSON input" on every Share dialog open.
  const body = (await response.text()).trim();
  return body ? (JSON.parse(body) as TemplateListing | null) : null;
}

export async function updateTemplate(
  id: string,
  input: PublishTemplateInput
): Promise<TemplateListing> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/templates/${seg(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }
  );
  await assertOk(response, documentsApiMessages().updateTemplateFailed);
  return response.json();
}

/** Unpublish. The listing and its preview link go; the document stays. */
export async function unpublishTemplate(id: string): Promise<void> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/templates/${seg(id)}`,
    { method: "DELETE" }
  );
  await assertOk(response, documentsApiMessages().unpublishTemplateFailed);
}

/**
 * Read a listing. Unauthenticated on purpose — `/t/:id` must render for a
 * visitor who has not signed in yet. `fetchWithAuth` still sends the session
 * cookie when there is one, which is what surfaces workspace-tier listings and
 * `canManage`.
 */
export async function getTemplate(id: string): Promise<TemplateListing> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/templates/${seg(id)}`
  );
  await assertOk(response, documentsApiMessages().templateNotFound);
  return response.json();
}

export type ReviewDecision = "approve" | "reject" | "takedown";

export const REPORT_REASONS = [
  "copyright",
  "inappropriate",
  "broken",
  "spam",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export type TemplateReport = {
  id: string;
  reason: string;
  note: string | null;
  createdAt: string;
  listing: TemplateListing;
};

/**
 * Flag a listing for a reviewer. Deliberately does not hide anything — a
 * report that acted on its own would be a takedown anyone could trigger.
 */
export async function reportTemplate(
  id: string,
  reason: ReportReason,
  note?: string
): Promise<void> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/templates/${seg(id)}/report`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason, ...(note ? { note } : {}) }),
    }
  );
  await assertOk(response, documentsApiMessages().reportTemplateFailed);
}

/** Open reports, for the review queue. */
export async function listTemplateReports(): Promise<TemplateReport[]> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/admin/templates/reports`
  );
  await assertOk(response, documentsApiMessages().loadReportsFailed);
  return response.json();
}

/** Close a report, whether or not the listing was touched. */
export async function resolveTemplateReport(
  reportId: string,
  outcome: "dismissed" | "actioned"
): Promise<void> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/admin/templates/reports/${seg(reportId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outcome }),
    }
  );
  await assertOk(response, documentsApiMessages().closeReportFailed);
}

/**
 * Ask for the public tier. A separate call from `updateTemplate` because
 * `visibility` is the *effective* tier and no request body may write `public`
 * to it — only an approval does.
 */
export async function submitTemplateForReview(
  id: string
): Promise<TemplateListing> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/templates/${seg(id)}/submit`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ acceptLicense: true }),
    }
  );
  await assertOk(response, documentsApiMessages().submitForReviewFailed);
  return response.json();
}

/**
 * The review queue. Unlike every other collection here this **does** carry
 * `previewToken`: a reviewer belongs to neither the publisher's workspace nor
 * the document, so nothing else would let them see what they are deciding.
 */
export async function listTemplatesForReview(): Promise<TemplateListing[]> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/admin/templates/review`
  );
  await assertOk(response, documentsApiMessages().loadReviewQueueFailed);
  return response.json();
}

/**
 * One public listing's gallery funnel, for the review page's Performance
 * section. `viewCount` counts landing-page and preview opens by people other
 * than the listing's managers, deduplicated per viewer.
 */
export type TemplatePerformance = {
  id: string;
  title: string;
  documentType: string;
  category: string | null;
  status: string;
  author: string;
  publishedAt: string | null;
  viewCount: number;
  useCount: number;
  /** `useCount / viewCount`, or `null` when nothing has been viewed yet. */
  conversion: number | null;
};

/** Views, uses and conversion per public listing. Reviewer-gated. */
export async function listTemplatePerformance(): Promise<TemplatePerformance[]> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/admin/templates/performance`
  );
  await assertOk(response, documentsApiMessages().loadPerformanceFailed);
  return response.json();
}

export async function reviewTemplate(
  id: string,
  decision: ReviewDecision,
  note?: string,
  /**
   * The `review.contentAt` the queue row carried. Approving without it, or
   * with a stale one, is refused with a 409 — the reviewer is attesting to the
   * version they actually read.
   */
  contentAt?: string | null
): Promise<TemplateListing> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/templates/${seg(id)}/review`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        decision,
        ...(note ? { note } : {}),
        ...(contentAt ? { contentAt } : {}),
      }),
    }
  );
  await assertOk(response, documentsApiMessages().recordDecisionFailed);
  return response.json();
}

/**
 * Start a new document from a template, in a workspace the caller belongs to.
 * Sends the browser's time zone, which a form template without one adopts —
 * the same zone a blank form starts with (`initialFormRoot`).
 */
export async function createFromTemplate(
  id: string,
  workspaceId: string,
  folderId?: string
): Promise<Document> {
  const timeZone = browserTimeZone();
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/templates/${seg(id)}/use`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspaceId,
        ...(folderId ? { folderId } : {}),
        ...(timeZone ? { timeZone } : {}),
      }),
    }
  );
  await assertOk(response, documentsApiMessages().createFromTemplateFailed);
  return response.json();
}
