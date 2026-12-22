import { VALID_IMAGE_ID_PATTERN } from './image.constants';

/** Longest image `src` considered at all; longer ones are refused. */
export const MAX_IMAGE_SRC_LENGTH = 2048;

/**
 * What an image `src` found in document content (or in Markdown an agent
 * sends) is, relative to one workspace:
 *
 * - `stored` — an image held in our storage that this workspace may read:
 *   `/api/v1/workspaces/:ws/images/:id` for this workspace (what
 *   `upload_image` returns), or the editor's public `/images/:id` route.
 *   `path` is the canonical relative path (query and fragment dropped, the
 *   workspace id re-encoded) and `key` the storage object key.
 * - `refused` — a path on our own origin that is not one of those: another
 *   workspace's image, a malformed id or percent-escape, a non-image API
 *   path, an over-long or protocol-relative/backslash src.
 * - `external` — anything not on our origin (another host, `data:`, ...).
 *   Callers decide whether such a src may be hotlinked; nothing here fetches.
 */
export type WorkspaceImageSrc =
  | { kind: 'stored'; path: string; key: string }
  | { kind: 'refused' }
  | { kind: 'external' };

const WORKSPACE_IMAGE = /^\/api\/v1\/workspaces\/([^/]+)\/images\/([^/]+)$/;
const PUBLIC_IMAGE = /^\/images\/([^/]+)$/;

/**
 * Classify `src` for `workspaceId`. Our origin is a root-relative path, or
 * an absolute URL under `publicApi` (`configuredPublicApiUrl()`, where the
 * editor's `resolveImageUrl` puts uploads when the frontend is another
 * origin). With no public API URL only relative paths are ours.
 *
 * Never throws: the src comes from stored, collaborator-written content.
 */
export function classifyWorkspaceImageSrc(
  src: string,
  workspaceId: string,
  publicApi: string | null,
): WorkspaceImageSrc {
  if (typeof src !== 'string' || src.length > MAX_IMAGE_SRC_LENGTH) {
    return { kind: 'refused' };
  }
  let path: string;
  if (src.startsWith('/')) {
    // `//host` is protocol-relative and `/\host` is read as one by browsers.
    if (/^\/[/\\]/.test(src) || src.includes('\\')) return { kind: 'refused' };
    path = src;
  } else if (publicApi && src.startsWith(`${publicApi}/`)) {
    path = src.slice(publicApi.length);
  } else {
    return { kind: 'external' };
  }
  path = path.split(/[?#]/)[0];

  const ws = WORKSPACE_IMAGE.exec(path);
  if (ws) {
    const [, rawWs, id] = ws;
    if (safeDecode(rawWs) !== workspaceId) return { kind: 'refused' };
    if (!VALID_IMAGE_ID_PATTERN.test(id)) return { kind: 'refused' };
    return {
      kind: 'stored',
      path: `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/images/${id}`,
      key: `${workspaceId}/${id}`,
    };
  }
  const pub = PUBLIC_IMAGE.exec(path);
  if (pub && VALID_IMAGE_ID_PATTERN.test(pub[1])) {
    return { kind: 'stored', path: `/images/${pub[1]}`, key: pub[1] };
  }
  return { kind: 'refused' };
}

/** `decodeURIComponent`, or undefined for a malformed escape. */
function safeDecode(s: string): string | undefined {
  try {
    return decodeURIComponent(s);
  } catch {
    return undefined;
  }
}
