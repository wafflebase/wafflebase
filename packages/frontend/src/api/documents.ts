import { documentsApiMessages } from "./documents.messages";
import type { Document, DocumentType } from "@/types/documents";
import type { FieldList } from "@wafflebase/docs";
import { fetchWithAuth } from "./auth";
import { assertOk, HttpError } from "./http-error";
import { seg } from "./url";

/**
 * Creates document.
 */
export async function createDocument(payload: {
  title: string;
  type?: DocumentType;
  fileId?: string;
  fileSize?: number;
  mimeType?: string;
}): Promise<Document> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );

  await assertOk(response, documentsApiMessages().createDocumentFailed);

  return response.json();
}

/**
 * Fetches documents.
 */
export async function fetchDocuments(): Promise<Array<Document>> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents`
  );
  await assertOk(response, documentsApiMessages().loadDocumentsFailed);
  return await response.json();
}

/**
 * Fetches document.
 */
export async function fetchDocument(id: string): Promise<Document> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(id)}`
  );
  await assertOk(response, documentsApiMessages().loadDocumentFailed);
  const document = await response.json();
  if (!document) {
    throw new Error(documentsApiMessages().documentNotFound);
  }
  return document;
}

/**
 * Where the answers of a form go, or null for a document that is no form.
 * `token` is the share link it is read through, if any.
 */
export async function fetchFieldList(
  id: string,
  token?: string
): Promise<FieldList | null> {
  const url = `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(id)}/field-list`;
  // A visitor's 401 is not a session that ended, so it must not log them out.
  const response = token
    ? await fetch(`${url}?token=${encodeURIComponent(token)}`, {
        credentials: "include",
      })
    : await fetchWithAuth(url);
  // A server older than this page has no such route, and nothing to say on
  // forms. Any other 404 is not word that the document is no form.
  try {
    await assertOk(response, documentsApiMessages().loadDocumentFailed);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404 && error.message.startsWith("Cannot GET")) {
      return null;
    }
    throw error;
  }
  return (await response.json()).fieldList;
}

/**
 * Renames document.
 */
export async function renameDocument(
  id: string,
  title: string
): Promise<Document> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }
  );

  await assertOk(response, documentsApiMessages().renameDocumentFailed);

  return response.json();
}

/**
 * Moves a document to another workspace and/or into a folder. Omit a field
 * to leave it unchanged; pass `folderId: null` to move it to the workspace
 * root.
 */
export async function moveDocument(
  id: string,
  target: { workspaceId?: string; folderId?: string | null }
): Promise<Document> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(target),
    }
  );

  await assertOk(response, documentsApiMessages().moveDocumentFailed);

  return response.json();
}

/**
 * Duplicates a document into the same workspace and folder as
 * `<title> (copy)`. The whole copy — Yorkie content or stored blob — happens
 * server-side (see docs/design/document-copy.md), so this is a single request
 * regardless of document type or size. Allowed for anyone who can read the
 * source: unlike move/delete it does not require `canManage`.
 */
export async function copyDocument(id: string): Promise<Document> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(id)}/copy`,
    {
      method: "POST",
    }
  );

  await assertOk(response, documentsApiMessages().copyDocumentFailed);

  return response.json();
}

/**
 * Copies many documents. There is no atomic bulk endpoint — each copy is an
 * independent server-side operation — so these run **sequentially**, and a
 * failure part-way leaves the copies made before it in place. The rejection
 * carries those ids so the caller can still surface (and refetch) them rather
 * than reporting a flat failure for work that partly succeeded.
 */
export class BulkCopyError extends Error {
  constructor(
    readonly copied: Document[],
    readonly cause: unknown
  ) {
    super(cause instanceof Error ? cause.message : documentsApiMessages().copyDocumentsFailed);
    this.name = "BulkCopyError";
  }
}

export async function copyDocuments(ids: string[]): Promise<Document[]> {
  const copied: Document[] = [];
  for (const id of ids) {
    try {
      copied.push(await copyDocument(id));
    } catch (err) {
      throw new BulkCopyError(copied, err);
    }
  }
  return copied;
}

/**
 * Moves a document to its workspace's Trash. Soft: the row keeps its content
 * and can be brought back with {@link restoreDocument}; only
 * {@link deleteDocumentForever} destroys it. Silent — the caller decides what
 * to tell the user (the documents list toasts with an Undo action).
 */
export async function deleteDocument(id: string): Promise<void> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(id)}`,
    {
      method: "DELETE",
    }
  );
  await assertOk(response, documentsApiMessages().trashDocumentFailed);
}

/**
 * Permanently deletes a document already in the Trash, along with its stored
 * blob. There is no undo. A live id answers 404: the backend only destroys
 * what the Trash holds, so a stale list can never reach a restored document.
 */
export async function deleteDocumentForever(id: string): Promise<void> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(id)}?permanent=true`,
    {
      method: "DELETE",
    }
  );
  await assertOk(response, documentsApiMessages().deleteDocumentForeverFailed);
}

/**
 * Silently removes a document nobody asked for, such as the half-created
 * orphan of a failed import: trash it, then delete it from the Trash, since a
 * bare {@link deleteDocumentForever} refuses a live document.
 */
export async function discardDocument(id: string): Promise<void> {
  await deleteDocument(id);
  await deleteDocumentForever(id);
}

/**
 * Brings a document back from the Trash. It returns to its folder, or to the
 * workspace root if that folder was deleted in the meantime.
 */
export async function restoreDocument(id: string): Promise<Document> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/${seg(id)}/restore`,
    {
      method: "POST",
    }
  );
  await assertOk(response, documentsApiMessages().restoreDocumentFailed);
  return response.json();
}

/**
 * Restores many documents. There is no bulk restore endpoint, so each id is
 * its own request; they run in parallel and the first failure rejects.
 */
export async function restoreDocuments(ids: string[]): Promise<Document[]> {
  return Promise.all(ids.map((id) => restoreDocument(id)));
}

/**
 * "Remove samples": moves every sample document of a workspace (the seeded
 * welcome note) to its Trash. Owner-only on the server. `removed` counts
 * what this call trashed; 0 when nothing was left. Undo with
 * {@link restoreDocuments}.
 */
export async function removeSampleDocuments(
  workspaceId: string
): Promise<{ removed: number }> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/workspaces/${seg(workspaceId)}/samples`,
    {
      method: "DELETE",
    }
  );
  await assertOk(response, documentsApiMessages().removeSamplesFailed);
  return response.json();
}

/** A document in the Trash, as `GET /workspaces/:id/trash` lists it. */
export type TrashedDocument = Document & { deletedAt: string };

/**
 * Lists a workspace's Trash, most recently deleted first. `workspaceId` may
 * be the workspace's id or its slug, like every other workspace route.
 */
export async function fetchTrash(
  workspaceId: string
): Promise<TrashedDocument[]> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/workspaces/${seg(workspaceId)}/trash`
  );
  await assertOk(response, documentsApiMessages().loadTrashFailed);
  return response.json();
}

/**
 * Moves many documents at once. Atomic on the server: if the caller does not
 * manage every id the whole request is rejected. Omit a field to leave it
 * unchanged; pass `folderId: null` to move to the workspace root.
 */
export async function moveDocuments(
  ids: string[],
  target: { workspaceId?: string; folderId?: string | null }
): Promise<{ moved: string[] }> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/move`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids, ...target }),
    }
  );
  await assertOk(response, documentsApiMessages().moveDocumentsFailed);
  return response.json();
}

/**
 * Moves many documents to the Trash at once (manager-gated per id on the
 * server). Soft, like {@link deleteDocument}.
 */
export async function deleteDocuments(
  ids: string[]
): Promise<{ deleted: string[] }> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/delete`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    }
  );
  await assertOk(response, documentsApiMessages().deleteDocumentsFailed);
  return response.json();
}

/**
 * Permanently deletes many documents at once (manager-gated per id on the
 * server). There is no undo.
 */
export async function deleteDocumentsForever(
  ids: string[]
): Promise<{ deleted: string[] }> {
  const response = await fetchWithAuth(
    `${import.meta.env.VITE_BACKEND_API_URL}/documents/delete`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids, permanent: true }),
    }
  );
  await assertOk(response, documentsApiMessages().deleteDocumentsForeverFailed);
  return response.json();
}
