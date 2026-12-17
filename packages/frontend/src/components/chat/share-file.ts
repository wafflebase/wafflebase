import { uploadFile } from "@/api/files";
import { userFacingError } from "@/api/http-error";
import { createWorkspaceDocument } from "@/api/workspaces";
import { uploadSizeError } from "@/app/documents/file-meta";
import { classifyUploadKind } from "@/app/documents/upload-kind";
import { buildDocumentUrl } from "./document-link";
import { chatMessages } from "./messages";

/*
 * A file pasted, dropped or picked in the composer (`docs/design/chat.md` §
 * Non-Goals: chat stores no files). It goes up the generic-file spine the
 * documents list uses — the blob, then a pdf/image/file document at the
 * workspace root — and the message carries only the document's URL, which
 * the server turns into a card like any other document link. Nothing is
 * converted: a pasted .xlsx stays the file it is, as a chat attachment would.
 */

/** Why `file` cannot be shared, or null when it can. */
export function shareFileError(file: File): string | null {
  const kind = classifyUploadKind(file.name);
  return uploadSizeError(blobKind(kind), file.size, file.type) ?? null;
}

function blobKind(kind: ReturnType<typeof classifyUploadKind>) {
  return kind === "pdf" || kind === "image" ? kind : "file";
}

/** Uploads `file` as a document in `workspaceId`; resolves to its URL. */
export async function shareFile(workspaceId: string, file: File): Promise<string> {
  const tooBig = shareFileError(file);
  if (tooBig) throw new Error(tooBig);
  const type = blobKind(classifyUploadKind(file.name));
  const blob = await uploadFile(file);
  const doc = await createWorkspaceDocument(workspaceId, {
    title:
      file.name.trim() ||
      (type === "image"
        ? chatMessages().share.pastedImage
        : chatMessages().share.untitledFile),
    type,
    fileId: blob.id,
    fileSize: blob.size,
    mimeType: blob.mimeType,
  });
  // The preview is made from the bytes in hand; the documents list would
  // otherwise download the original back to draw it. Through the same
  // once-per-session memory as the list's backfill, so a list showing the
  // new document joins this attempt instead of starting its own.
  if (type !== "file") {
    void import("@/lib/document-thumbnail")
      .then((m) => m.thumbnailFromLocalFile(String(doc.id), file, type))
      .catch(() => undefined);
  }
  return buildDocumentUrl({ id: String(doc.id), type: doc.type ?? type });
}

/** The toast for a failed share: the size rule, the server's words, or ours. */
export function shareFailureMessage(file: File, err: unknown): string {
  const t = chatMessages().share;
  const fallback = t.uploadFailed(file.name || t.theFile);
  if (err instanceof Error && err.name === "Error" && err.message) {
    return err.message;
  }
  return userFacingError(err, fallback);
}

/**
 * `text` with `url` inserted at `at`, set off by spaces so it stays its own
 * token, and where the caret lands after it.
 */
export function insertUrl(
  text: string,
  at: number,
  url: string,
): { value: string; caret: number } {
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before === "" || /\s$/.test(before) ? "" : " ";
  const trail = /^\s/.test(after) ? "" : " ";
  const value = `${before}${lead}${url}${trail}${after}`;
  return { value, caret: before.length + lead.length + url.length + trail.length };
}
