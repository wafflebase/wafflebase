/**
 * Same-kind template pairs the near-duplicate gate (`near-duplicate.spec.ts`)
 * accepts although they score above both thresholds (structure > 0.8 and
 * title/tag text > 0.5). Order inside a pair does not matter.
 *
 * An entry must say why both templates earn a place in the gallery — e.g.
 * the same skeleton serving a clearly different audience. "Looks different
 * in the thumbnail" is not a reason the structural gate can check; if that is
 * the only difference, drop one of the two. An entry that no longer trips the
 * gate fails the spec, so the list cannot rot.
 *
 * A Korean variant and its English template (`<slug>` / `<slug>.ko`, or a
 * shared `familyKey`) are never compared and need no entry here.
 */
export type NearDuplicateAllowEntry = {
  a: string;
  b: string;
  reason: string;
};

export const NEAR_DUPLICATE_ALLOW: NearDuplicateAllowEntry[] = [];
