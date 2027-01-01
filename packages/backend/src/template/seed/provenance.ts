import { createHash } from 'node:crypto';
import type { ImportedProvenance, SeedAsset, TemplateSeed } from './types';

/**
 * Provenance for template seeds (docs/design/template-catalog-scaling.md §5).
 *
 * A seed's content may reference nothing outside this repository unless the
 * seed records where that thing came from and under which licence, in
 * `TemplateSeed.assets`. This module finds the references and judges the
 * records; `provenance.spec.ts` runs it over the whole catalogue.
 *
 * Pure and dependency-free on purpose: the decision worth testing is which
 * strings count as external and which licences pass, and both are plain data.
 */

/**
 * Licences the catalogue may redistribute an asset under. ISC is here for
 * Lucide icons; the `LicenseRef-*` ids name the Unsplash / Pexels licences
 * (which have no SPDX id) and public-domain works.
 * `LicenseRef-KR-Copyright-Act-Art7` is for forms printed in Korean laws and
 * rules, which Article 7 of the Korean Copyright Act leaves unprotected. No
 * ruling says that it covers a rule's attached forms, so a maintainer accepts
 * each one before it is stored.
 */
export const ALLOWED_LICENSES: ReadonlySet<string> = new Set([
  'CC0-1.0',
  'CC-BY-4.0',
  'MIT',
  'Apache-2.0',
  'ISC',
  'OFL-1.1',
  'LicenseRef-Unsplash',
  'LicenseRef-Pexels',
  'LicenseRef-PD',
  'LicenseRef-KR-Copyright-Act-Art7',
]);

/** Licences whose credit line is a condition of use, so `attribution` is required. */
export const ATTRIBUTION_REQUIRED: ReadonlySet<string> = new Set(['CC-BY-4.0']);

/**
 * Share-alike / copyleft families. Not allowed in Phase 1: a template copied
 * into a user's workspace would carry the obligation into their document.
 */
const COPYLEFT = /^(?:CC-BY-SA-|GPL-|LGPL-|AGPL-|MPL-|EPL-|CDDL-|GFDL-)/;

export type LicenseVerdict =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'non-commercial'
        | 'no-derivatives'
        | 'copyleft'
        | 'no-assertion'
        | 'unknown';
    };

/** Judge one licence id against the policy above. */
export function classifyLicense(license: string): LicenseVerdict {
  if (ALLOWED_LICENSES.has(license)) return { ok: true };
  if (/-NC(?:-|$)/.test(license))
    return { ok: false, reason: 'non-commercial' };
  if (/-ND(?:-|$)/.test(license))
    return { ok: false, reason: 'no-derivatives' };
  if (COPYLEFT.test(license)) return { ok: false, reason: 'copyleft' };
  if (license === 'NOASSERTION' || license === 'NONE') {
    return { ok: false, reason: 'no-assertion' };
  }
  return { ok: false, reason: 'unknown' };
}

/** One external reference found in a seed's content. */
export interface ExternalRef {
  /** The key an `assets` entry must carry: see {@link refKey}. */
  ref: string;
  /** Where it was found, e.g. `document.slides[2].elements[0].data.src`. */
  path: string;
}

/**
 * The `SeedAsset.ref` a reference is matched by: the string itself, except a
 * `data:` URI, which is keyed by the SHA-256 of the whole URI so an asset list
 * never has to repeat a payload of kilobytes.
 */
export function refKey(value: string): string {
  if (value.startsWith('data:')) {
    return `data:sha256-${createHash('sha256').update(value).digest('hex')}`;
  }
  return value;
}

/**
 * Keys whose string value is a *source*, whatever it looks like: an image
 * element's / background image's / docs inline image's `src`, and a link's
 * `href`. A relative path or a bare file name there is still a reference.
 */
const SOURCE_KEYS = new Set(['src', 'href']);

/** A whole string that is a reference by its scheme alone. */
const REF_PREFIX = /^(?:https?:\/\/|\/\/|data:|asset:|blob:|file:)/i;

/**
 * References embedded in prose: markdown in a note, a URL typed into a sheet
 * cell or a paragraph, a `HYPERLINK("…")` formula. Each alternative starts at
 * a word boundary so `metadata:` or `Raw data: 12` are not references, and a
 * `data:` URI must name a media type. A `blob:` URL is caught by its inner
 * http(s) URL; a protocol-relative `//host` is only recognised as a whole
 * string, since `//` in prose is too often a comment or a path.
 */
const EMBEDDED_REF =
  /(?<![A-Za-z0-9])(?:https?:\/\/[^\s<>"'`()[\]{}]+|file:\/\/[^\s<>"'`()[\]{}]+|asset:[A-Za-z0-9._-]+|data:[a-z]+\/[A-Za-z0-9.+-]+[;,][^\s<>"'`()[\]{}]*)/g;

/** Punctuation that ends a sentence rather than a URL. */
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

/** Depth ceiling; seed content is acyclic JSON, so this only bounds a mistake. */
const MAX_DEPTH = 64;

/**
 * Every external reference in `content`, by a generic deep walk of the JSON
 * rather than a list of known image fields — a new element kind with an image
 * in it is covered without anyone remembering this file. Deduplicated by
 * `ref`; the first path found is kept.
 *
 * `printedText` leaves out the text of a document's inlines. An official form
 * may print the address of a site to visit; it is part of the form, and nothing
 * is loaded from it. A link or an image in the same place still counts.
 */
export function collectExternalRefs(
  content: unknown,
  { printedText = false }: { printedText?: boolean } = {},
): ExternalRef[] {
  const found = new Map<string, ExternalRef>();
  const add = (value: string, path: string) => {
    const ref = refKey(value);
    if (!found.has(ref)) found.set(ref, { ref, path });
  };

  const visit = (
    node: unknown,
    path: string,
    key: string | null,
    depth: number,
  ) => {
    if (depth > MAX_DEPTH) {
      throw new Error(
        `provenance: content nested deeper than ${MAX_DEPTH} at ${path}`,
      );
    }
    if (typeof node === 'string') {
      if (node.length === 0) return;
      if (key !== null && SOURCE_KEYS.has(key)) {
        // An in-document anchor (`#heading`) points at nothing external.
        if (!node.startsWith('#')) add(node, path);
        return;
      }
      if (REF_PREFIX.test(node) && !/\s/.test(node)) {
        add(node, path);
        return;
      }
      for (const match of node.matchAll(EMBEDDED_REF)) {
        add(match[0].replace(TRAILING_PUNCTUATION, ''), path);
      }
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, i) => visit(item, `${path}[${i}]`, null, depth + 1));
      return;
    }
    if (node !== null && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (printedText && k === 'text' && typeof v === 'string') continue;
        visit(v, path ? `${path}.${k}` : k, k, depth + 1);
      }
    }
  };

  visit(content, '', null, 0);
  return [...found.values()];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Problems with one asset record on its own, regardless of the content. */
export function validateAsset(asset: SeedAsset): string[] {
  const problems: string[] = [];
  const label = `asset "${asset.ref}"`;
  if (!asset.ref?.trim()) problems.push('asset with an empty ref');
  if (!/^https?:\/\//.test(asset.sourceUrl ?? '')) {
    problems.push(`${label}: sourceUrl must be an http(s) URL`);
  }
  if (!asset.author?.trim()) problems.push(`${label}: author is empty`);
  if (!ISO_DATE.test(asset.retrievedAt ?? '')) {
    problems.push(`${label}: retrievedAt must be YYYY-MM-DD`);
  }
  const verdict = classifyLicense(asset.license ?? '');
  if (!verdict.ok) {
    problems.push(
      `${label}: licence "${asset.license}" rejected (${verdict.reason})`,
    );
  }
  if (ATTRIBUTION_REQUIRED.has(asset.license) && !asset.attribution?.trim()) {
    problems.push(
      `${label}: ${asset.license} requires a non-empty attribution`,
    );
  }
  return problems;
}

/** Problems with the record of an imported template. */
export function validateImported(p: ImportedProvenance): string[] {
  const problems: string[] = [];
  const verdict = classifyLicense(p.license ?? '');
  if (!verdict.ok) {
    problems.push(`licence "${p.license}" rejected (${verdict.reason})`);
  }
  if (ATTRIBUTION_REQUIRED.has(p.license) && !p.attribution?.trim()) {
    problems.push(`${p.license} requires a non-empty attribution`);
  }
  if (!/^https:\/\//.test(p.source?.url ?? '')) {
    problems.push('source.url must be an https URL');
  }
  if (!/^[0-9a-f]{64}$/.test(p.source?.sha256 ?? '')) {
    problems.push('source.sha256 must be a SHA-256');
  }
  const text = {
    'source.author': p.source?.author,
    'form.name': p.form?.name,
    'form.law': p.form?.law,
    'currency.note': p.currency?.note,
    checkedBy: p.checkedBy,
  };
  for (const [key, value] of Object.entries(text)) {
    if (!value?.trim()) problems.push(`${key} is empty`);
  }
  const dates = {
    'source.retrievedAt': p.source?.retrievedAt,
    'form.revised': p.form?.revised,
    'currency.checkedAt': p.currency?.checkedAt,
    checkedAt: p.checkedAt,
  };
  for (const [key, value] of Object.entries(dates)) {
    if (!ISO_DATE.test(value ?? '')) problems.push(`${key} must be YYYY-MM-DD`);
  }
  if (p.form?.undated !== undefined && p.form.undated !== true) {
    problems.push('form.undated must be true or left out');
  }
  if (!['confirmed', 'unconfirmed'].includes(p.currency?.status)) {
    problems.push('currency.status must be confirmed or unconfirmed');
  }
  if (!Array.isArray(p.modifications)) {
    problems.push('modifications must be a list');
  }
  return problems;
}

/**
 * Every provenance problem in one seed: a reference with no asset entry, a
 * reference with more than one, an entry that matches no reference (stale),
 * and every entry's own problems. Empty means the seed passes.
 */
export function validateSeedProvenance(seed: TemplateSeed): string[] {
  const problems: string[] = [];
  const assets = seed.assets ?? [];
  const refs = collectExternalRefs(seed.content, {
    printedText: seed.provenance !== undefined,
  });
  const referenced = new Set(refs.map((r) => r.ref));

  for (const { ref, path } of refs) {
    const matches = assets.filter((a) => a.ref === ref).length;
    if (matches === 0) {
      problems.push(`"${ref}" at ${path} has no assets entry`);
    } else if (matches > 1) {
      problems.push(
        `"${ref}" at ${path} has ${matches} assets entries; expected one`,
      );
    }
  }
  for (const asset of assets) {
    if (!referenced.has(asset.ref)) {
      problems.push(
        `asset "${asset.ref}" matches nothing in the content (stale)`,
      );
    }
    problems.push(...validateAsset(asset));
  }
  if (seed.provenance) problems.push(...validateImported(seed.provenance));
  return problems.map((p) => `${seed.slug}: ${p}`);
}

/** What the README's Attribution section says when no seed has an asset. */
export const NO_ATTRIBUTION =
  'None: everything here is original to this repository.';

/**
 * The body of the catalogue README's `## Attribution` section, one line per
 * asset in catalogue order. `provenance.spec.ts` asserts the README carries
 * exactly this, so an asset added without its credit fails the test.
 */
export function renderAttribution(catalog: readonly TemplateSeed[]): string {
  const lines: string[] = [];
  for (const seed of catalog) {
    for (const asset of seed.assets ?? []) {
      const credit =
        asset.attribution?.trim() || `${asset.author}, ${asset.license}`;
      const changed = asset.modifications?.trim()
        ? ` Modified: ${asset.modifications.trim()}`
        : '';
      lines.push(
        `- \`${seed.slug}\`: ${credit} (${asset.sourceUrl}).${changed}`,
      );
    }
  }
  return lines.length > 0 ? lines.join('\n') : NO_ATTRIBUTION;
}
