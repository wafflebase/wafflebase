export type DocumentType =
  | "sheet"
  | "doc"
  | "slides"
  | "pdf"
  | "note"
  | "image"
  | "board"
  | "form"
  | "file";

/**
 * Backend-projected "currently editing" user. The server unwraps Yorkie's
 * wire format and dedupes by stable identity before sending — the React
 * layer only renders.
 */
export type DocumentEditor = {
  username: string;
  photo?: string;
  email?: string;
};

/**
 * Document owner surfaced on the documents list. `select`ed server-side
 * (never the full User). Null for legacy documents with no author.
 */
export type DocumentAuthor = {
  id: number;
  username: string;
  photo?: string | null;
};

export type Document = {
  id: string;
  title: string;
  type: DocumentType;
  description: string;
  createdAt: string;
  // Last-modified time (ISO), populated only by the documents-list endpoints
  // (from Yorkie). Absent on single-document / REST v1 responses.
  updatedAt?: string;
  workspaceId: string;
  // Folder the document lives in. Null/absent means the workspace root.
  folderId?: string | null;
  author?: DocumentAuthor | null;
  editors?: DocumentEditor[];
  // Blob storage key + metadata, present only on file-backed documents
  // (pdf/image/file).
  fileId?: string;
  fileSize?: number;
  mimeType?: string;
  // Whether the current user may delete or move this document (workspace owner
  // or the document's author). Set only by the documents-list endpoints; the
  // backend stays the real gate. Absent → treat as not manageable.
  canManage?: boolean;
  // Set on documents Wafflebase seeded as samples ("welcome"); null or
  // absent otherwise. See docs/design/onboarding.md.
  sampleKey?: string | null;
  // Preview thumbnail (docs/design/document-thumbnails.md). `thumbnailVersion`
  // is an opaque token (the ISO time of the last write) that versions the
  // immutable thumbnail URL; null/absent means the document has none yet.
  // `thumbnailHash` is a base64 ThumbHash painted while the image loads.
  thumbnailVersion?: string | null;
  thumbnailHash?: string | null;
  // Key of the stored share card (docs/design/share-link-previews.md § Share
  // cards): `shareCardKey()` of the title, type and thumbnail it was drawn
  // from, or null when none is stored. Absent from a backend that predates
  // share cards, which the Share dialog reads as "do not upload one".
  shareCardKey?: string | null;
};

/**
 * A workspace folder used to organize documents into a hierarchy.
 */
export type Folder = {
  id: string;
  name: string;
  parentId: string | null;
  authorID: number | null;
  createdAt: string;
};
