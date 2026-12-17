/**
 * Canonical mapping from persisted document `type` to the Yorkie document
 * key prefix. The frontend editors mirror these prefixes (see
 * `packages/frontend/src/app/docs/docs-detail.tsx`,
 * `packages/frontend/src/app/slides/slides-detail.tsx`, and the spreadsheet
 * entry in `packages/frontend/src/app/documents/document-detail.tsx`).
 *
 * Any new document type must be added here; an unknown type throws so the
 * mistake surfaces at request time instead of silently falling through to
 * a wrong key.
 */
export type DocumentTypeLike =
  | 'sheet'
  | 'doc'
  | 'slides'
  | 'pdf'
  | 'note'
  | 'image'
  | 'board'
  | 'file'
  | 'form';

export const YORKIE_DOC_KEY_PREFIXES = {
  sheet: 'sheet-',
  doc: 'doc-',
  slides: 'slides-',
  pdf: 'pdf-',
  note: 'note-',
  image: 'image-',
  board: 'board-',
  // Reserved only — nothing attaches a `file-<id>` document. The prefix exists
  // so the "unknown type throws" guard never fires for a file document, and so
  // comments can be added later without a schema change.
  file: 'file-',
  form: 'form-',
} as const;

/**
 * Document types whose editor attaches a Yorkie document under the prefix
 * above (the frontend's `docKey` sites; pdf via
 * `app/files/pdf-collab.tsx`). `image` and `file` are blob viewers that
 * attach nothing, so Yorkie never holds a document — or a presence — for
 * them, and asking for one is wasted admin work.
 */
const YORKIE_ATTACHED: Record<keyof typeof YORKIE_DOC_KEY_PREFIXES, boolean> = {
  sheet: true,
  doc: true,
  slides: true,
  pdf: true,
  note: true,
  board: true,
  form: true,
  image: false,
  file: false,
};

// Typed against the prefix table above, so a new document type fails to
// compile until someone decides whether its editor attaches.
const YORKIE_ATTACHED_PREFIXES: ReadonlyArray<string> = (
  Object.keys(YORKIE_ATTACHED) as Array<keyof typeof YORKIE_DOC_KEY_PREFIXES>
)
  .filter((type) => YORKIE_ATTACHED[type])
  .map((type) => YORKIE_DOC_KEY_PREFIXES[type]);

/** Whether a client ever attaches the Yorkie document named by `key`. */
export function isAttachedYorkieDocKey(key: string): boolean {
  return YORKIE_ATTACHED_PREFIXES.some(
    (prefix) => key.startsWith(prefix) && key.length > prefix.length,
  );
}

export function yorkieDocKeyPrefix(type: string): string {
  switch (type) {
    case 'sheet':
      return YORKIE_DOC_KEY_PREFIXES.sheet;
    case 'doc':
      return YORKIE_DOC_KEY_PREFIXES.doc;
    case 'slides':
      return YORKIE_DOC_KEY_PREFIXES.slides;
    case 'pdf':
      return YORKIE_DOC_KEY_PREFIXES.pdf;
    case 'note':
      return YORKIE_DOC_KEY_PREFIXES.note;
    case 'image':
      return YORKIE_DOC_KEY_PREFIXES.image;
    case 'board':
      return YORKIE_DOC_KEY_PREFIXES.board;
    case 'file':
      return YORKIE_DOC_KEY_PREFIXES.file;
    case 'form':
      return YORKIE_DOC_KEY_PREFIXES.form;
    default:
      throw new Error(`Unknown document type: ${type}`);
  }
}

export function yorkieDocKey(type: string, id: string): string {
  return `${yorkieDocKeyPrefix(type)}${id}`;
}

/**
 * Inverse of {@link yorkieDocKey}: split a Yorkie document key back into its
 * `{ type, id }`. Returns `null` for keys whose prefix matches no known
 * document type, so callers (e.g. the event webhook) can safely ignore
 * unrecognized keys instead of throwing on external input.
 */
export function parseYorkieDocKey(
  key: string,
): { type: DocumentTypeLike; id: string } | null {
  for (const [type, prefix] of Object.entries(YORKIE_DOC_KEY_PREFIXES)) {
    if (key.startsWith(prefix) && key.length > prefix.length) {
      return { type: type as DocumentTypeLike, id: key.slice(prefix.length) };
    }
  }
  return null;
}
