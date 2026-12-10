import { fetchWithAuth } from "./auth";
import type { ChatUserSummary } from "./chat";
import { assertOk } from "./http-error";
import { seg } from "./url";

/*
 * Report and Block (docs/design/report-and-block.md). The types mirror the
 * backend's `src/moderation`.
 */

const API = import.meta.env.VITE_BACKEND_API_URL;

export const REPORT_REASONS = [
  "spam",
  "harassment",
  "hate",
  "sexual",
  "violence",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** What each reason reads as, in the dialog and the moderators' queue. */
export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  spam: "Spam",
  harassment: "Harassment or bullying",
  hate: "Hate speech",
  sexual: "Sexual content",
  violence: "Violence or threats",
  other: "Something else",
};

/** The server's cap on a report's note. */
export const REPORT_NOTE_MAX = 1000;

export type ReportTargetType = "chat_message" | "comment";

export interface ReportInput {
  targetType: ReportTargetType;
  targetId: string;
  reason: ReportReason;
  note?: string;
  /** Comment only: where it is, what it said and who wrote it. */
  documentId?: string;
  threadId?: string;
  snapshot?: string;
  authorId?: number;
  /** Comment only: the share link a non-member reads the document by. */
  shareToken?: string;
}

function json(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

/** Report a chat message in `workspaceId`. */
export async function reportChatMessage(
  workspaceId: string,
  input: ReportInput,
): Promise<{ id: string; status: string }> {
  const res = await fetchWithAuth(
    `${API}/workspaces/${seg(workspaceId)}/reports`,
    json("POST", input),
  );
  await assertOk(res, "Couldn't send the report");
  return res.json();
}

/**
 * Report a comment. Addressed by its document, since a comment surface
 * knows its document and not always its workspace; the server derives it.
 */
export async function reportComment(
  documentId: string,
  input: ReportInput,
): Promise<{ id: string; status: string }> {
  const res = await fetchWithAuth(
    `${API}/documents/${seg(documentId)}/reports`,
    json("POST", { ...input, documentId }),
  );
  await assertOk(res, "Couldn't send the report");
  return res.json();
}

/** The comments in `documentId` the caller has reported, to hide them. */
export async function fetchMyCommentReports(
  documentId: string,
): Promise<Set<string>> {
  const res = await fetchWithAuth(
    `${API}/documents/${seg(documentId)}/reports/mine`,
  );
  await assertOk(res, "Couldn't load your reports");
  const body = (await res.json()) as {
    targets: Array<{ targetType: ReportTargetType; targetId: string }>;
  };
  return new Set(
    body.targets
      .filter((t) => t.targetType === "comment")
      .map((t) => t.targetId),
  );
}

export interface BlockedUser {
  user: ChatUserSummary;
  createdAt: string;
}

export async function fetchBlocks(): Promise<BlockedUser[]> {
  const res = await fetchWithAuth(`${API}/users/me/blocks`);
  await assertOk(res, "Couldn't load your blocked users");
  const body = (await res.json()) as { blocks: BlockedUser[] };
  return body.blocks;
}

export async function blockUser(userId: number): Promise<void> {
  const res = await fetchWithAuth(`${API}/users/me/blocks/${userId}`, {
    method: "PUT",
  });
  await assertOk(res, "Couldn't block this person");
}

export async function unblockUser(userId: number): Promise<void> {
  const res = await fetchWithAuth(`${API}/users/me/blocks/${userId}`, {
    method: "DELETE",
  });
  await assertOk(res, "Couldn't unblock this person");
}

export type ReportStatus = "open" | "reviewed" | "actioned";

/** One report in the moderators' queue. */
export interface ContentReportView {
  id: string;
  targetType: ReportTargetType;
  targetId: string;
  workspace: { id: string; name: string };
  channelId: string | null;
  documentId: string | null;
  threadId: string | null;
  reason: ReportReason;
  note: string | null;
  /** Server-read for a message; reporter-supplied for a comment. */
  snapshot: string;
  status: ReportStatus;
  reporter: { id: number; username: string } | null;
  targetAuthor: { id: number; username: string } | null;
  createdAt: string;
  resolvedAt: string | null;
}

export async function listContentReports(
  status: ReportStatus = "open",
): Promise<ContentReportView[]> {
  const res = await fetchWithAuth(`${API}/admin/reports?status=${status}`);
  await assertOk(res, "Couldn't load the reports");
  return res.json();
}

export async function resolveContentReport(
  reportId: string,
  input: {
    outcome: "reviewed" | "actioned";
    note?: string;
    removeContent?: boolean;
  },
): Promise<void> {
  const res = await fetchWithAuth(
    `${API}/admin/reports/${seg(reportId)}`,
    json("POST", input),
  );
  await assertOk(res, "Couldn't resolve the report");
}
