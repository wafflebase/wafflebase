/**
 * The `description` payload we write onto revisions we create.
 *
 * Yorkie's `RevisionSummary` has no author and no kind — only
 * `{id, label, description, snapshot, createdAt}` — so this is where
 * wafflebase records what a revision is and who made it. Revisions Yorkie
 * creates on its own (one per server snapshot) carry an empty description
 * and a `snapshot-<serverSeq>` label, which is why an absent or unreadable
 * description classifies as automatic.
 */

/** Payload schema version. Bump only on a breaking shape change. */
const META_VERSION = 1;

export type RevisionKind = 'named' | 'safety' | 'automatic';

/**
 * The app a revision was made through — an OAuth client such as Claude
 * acting for `by` (the backend's `/api/v1` revisions routes write it).
 * Absent for the editor, API keys, and every revision older than the field.
 */
export type RevisionVia = { kind: "oauth"; clientName: string };

export type RevisionMeta = {
  kind: RevisionKind;
  /** `User.id` of whoever created it. Absent on automatic revisions. */
  by?: number;
  via?: RevisionVia;
};

export function writeRevisionMeta(kind: 'named' | 'safety', by: number): string {
  return JSON.stringify({ v: META_VERSION, by, kind });
}

/**
 * Classify a revision from its `description` alone. The label is never
 * consulted, deliberately: a user is free to name a version `snapshot-503`,
 * so matching on the label prefix Yorkie happens to use would misclassify
 * that named version as automatic. Anything without a well-formed
 * description of ours — including every revision Yorkie wrote itself — is
 * automatic.
 */
export function readRevisionMeta(revision: {
  label: string;
  description?: string;
}): RevisionMeta {
  const parsed = parseDescription(revision.description);
  if (parsed) return parsed;
  return { kind: 'automatic' };
}

function parseDescription(description?: string): RevisionMeta | null {
  if (!description) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(description);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const { v, kind, by, via } = raw as Record<string, unknown>;
  if (v !== META_VERSION) return null;
  if (kind !== 'named' && kind !== 'safety') return null;
  const meta: RevisionMeta = { kind };
  if (typeof by === 'number') meta.by = by;
  const parsedVia = parseVia(via);
  if (parsedVia) meta.via = parsedVia;
  return meta;
}

function parseVia(raw: unknown): RevisionVia | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { kind, clientName } = raw as Record<string, unknown>;
  if (kind !== 'oauth' || typeof clientName !== 'string') return undefined;
  const name = clientName.trim();
  return name ? { kind, clientName: name } : undefined;
}
