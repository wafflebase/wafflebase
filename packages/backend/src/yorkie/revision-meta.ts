/**
 * The `description` JSON wafflebase writes onto the Yorkie revisions it
 * creates (docs/design/revision-history.md § 1). Kept byte-compatible with
 * the frontend's `components/history/revision-meta.ts`, which classifies a
 * revision from this payload alone: `{"v":1,"by":<userId>,"kind":…}`.
 *
 * The API adds two optional fields. `note` is a caller's free-text
 * description. `via` names the OAuth app the caller came through (an MCP
 * client such as Claude), so the panel can say "By you via Claude". The
 * frontend reader ignores unknown keys, so a revision made through the API
 * still shows in the history panel as a named version rather than an
 * automatic one — which a bare string in `description` would not.
 */

const META_VERSION = 1;

export type RevisionKind = 'named' | 'safety' | 'automatic';

/** The app a revision was made through. Absent for the editor and API keys. */
export interface RevisionVia {
  kind: 'oauth';
  clientId: string;
  clientName: string;
}

/** The label the history panel gives the revision taken before a restore. */
export const SAFETY_LABEL = 'Before restore';

export function writeRevisionMeta(
  kind: 'named' | 'safety',
  by: number,
  note?: string,
  via?: RevisionVia,
): string {
  return JSON.stringify({
    v: META_VERSION,
    by,
    kind,
    ...(note ? { note } : {}),
    ...(via ? { via } : {}),
  });
}

/**
 * Classify a stored description. Anything that is not our payload — every
 * revision Yorkie writes on its own has an empty one — is automatic; a
 * non-empty foreign description is passed through as its note.
 */
export function readRevisionMeta(description: string | undefined): {
  kind: RevisionKind;
  by?: number;
  note?: string;
  via?: RevisionVia;
} {
  if (!description) return { kind: 'automatic' };
  let raw: unknown;
  try {
    raw = JSON.parse(description);
  } catch {
    return { kind: 'automatic', note: description };
  }
  if (typeof raw !== 'object' || raw === null) {
    return { kind: 'automatic', note: description };
  }
  const { v, kind, by, note, via } = raw as Record<string, unknown>;
  if (v !== META_VERSION || (kind !== 'named' && kind !== 'safety')) {
    return { kind: 'automatic' };
  }
  const parsedVia = parseVia(via);
  return {
    kind,
    ...(typeof by === 'number' && { by }),
    ...(typeof note === 'string' && note !== '' && { note }),
    ...(parsedVia && { via: parsedVia }),
  };
}

function parseVia(raw: unknown): RevisionVia | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { kind, clientId, clientName } = raw as Record<string, unknown>;
  if (
    kind !== 'oauth' ||
    typeof clientId !== 'string' ||
    typeof clientName !== 'string' ||
    clientName === ''
  ) {
    return undefined;
  }
  return { kind, clientId, clientName };
}
