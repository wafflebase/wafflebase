import type { TemplateSeed } from '../types';
import {
  encodePackage,
  formSeed,
  isFormSlug,
  packageHash,
  packageProblems,
  type FormPackage,
} from './form-package';
import type { FormStore } from './form-store';

/**
 * The official forms in object storage.
 *
 *   form-templates/packages/<sha256>.json   one package; never changed
 *   form-templates/current/<slug>.json      { "sha256": … }, the one in use
 *
 * A revision is a new package and a pointer moved to it, so every revision
 * stays readable and a half-finished push changes nothing.
 */
const PACKAGES = 'form-templates/packages/';
const CURRENT = 'form-templates/current/';

export interface FormFailure {
  slug: string;
  problems: string[];
}

/** The package `slug` points at, or null. */
async function currentHash(
  store: FormStore,
  slug: string,
): Promise<string | null> {
  const bytes = await store.get(`${CURRENT}${slug}.json`);
  if (!bytes) return null;
  const { sha256 } = JSON.parse(Buffer.from(bytes).toString('utf8')) as {
    sha256?: unknown;
  };
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('its pointer names no package');
  }
  return sha256;
}

/**
 * Store each form and point its slug at it. Nothing is stored unless all of
 * them pass and none is a form the store has under another slug.
 */
export async function pushForms(
  store: FormStore,
  forms: readonly FormPackage[],
  report: (slug: string, result: 'stored' | 'unchanged') => void = () => {},
): Promise<void> {
  const problems = forms.flatMap((form) =>
    packageProblems(form).map((problem) => `${form.slug}: ${problem}`),
  );
  if (problems.length > 0) throw new Error(problems.join('\n'));

  const pushed = new Set(forms.map((form) => form.slug));
  const { seeds } = await loadForms(store);
  const byLaw = new Map<string, string>();
  for (const { slug, provenance } of [
    ...seeds.filter((seed) => !pushed.has(seed.slug)),
    ...forms,
  ]) {
    const law = provenance!.form.law;
    const other = byLaw.get(law);
    if (other) throw new Error(`${slug}: ${other} is the same form (${law})`);
    byLaw.set(law, slug);
  }
  for (const form of forms) report(form.slug, await storeForm(store, form));
}

/** Compared by bytes, so that pushing again repairs a damaged object. */
async function storeForm(
  store: FormStore,
  form: FormPackage,
): Promise<'stored' | 'unchanged'> {
  const { bytes, sha256 } = encodePackage(form);
  // The pointer goes last: it must never name a package that is not there.
  const objects: [string, Buffer][] = [
    [`${PACKAGES}${sha256}.json`, bytes],
    [`${CURRENT}${form.slug}.json`, Buffer.from(JSON.stringify({ sha256 }))],
  ];
  let result: 'stored' | 'unchanged' = 'unchanged';
  for (const [key, wanted] of objects) {
    const stored = await store.get(key);
    if (stored && wanted.equals(stored)) continue;
    await store.put(key, wanted);
    result = 'stored';
  }
  return result;
}

async function readForm(store: FormStore, slug: string): Promise<FormPackage> {
  if (!isFormSlug(slug)) throw new Error('not a form slug');
  const sha256 = await currentHash(store, slug);
  const bytes = sha256 && (await store.get(`${PACKAGES}${sha256}.json`));
  if (!bytes) throw new Error('its package is missing');
  if (packageHash(bytes) !== sha256) {
    throw new Error('its package does not match its hash');
  }
  const form = JSON.parse(Buffer.from(bytes).toString('utf8')) as FormPackage;
  if (form.slug !== slug) throw new Error(`its package is for ${form.slug}`);
  const problems = packageProblems(form);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return form;
}

/**
 * Every form in the store as a seed. One that cannot be used is a failure of
 * its own and does not stop the others; a store that does not answer throws.
 */
export async function loadForms(
  store: FormStore,
): Promise<{ seeds: TemplateSeed[]; failures: FormFailure[] }> {
  const seeds: TemplateSeed[] = [];
  const failures: FormFailure[] = [];
  const byLaw = new Map<string, string>();
  for (const key of await store.list(CURRENT)) {
    const slug = key.slice(CURRENT.length).replace(/\.json$/, '');
    try {
      const form = await readForm(store, slug);
      const { law } = form.provenance.form;
      const other = byLaw.get(law);
      if (other) throw new Error(`${other} is the same form (${law})`);
      byLaw.set(law, slug);
      seeds.push(formSeed(form));
    } catch (err) {
      failures.push({
        slug,
        problems: (err instanceof Error ? err.message : String(err)).split(
          '\n',
        ),
      });
    }
  }
  return { seeds, failures };
}

/**
 * The templates in the code followed by the forms in the store. The store is
 * not read when every slug asked for is in the code, so working on one of
 * those needs no storage.
 */
export async function loadCatalog(
  authored: readonly TemplateSeed[],
  openStore: () => FormStore,
  slugs: readonly string[] = [],
): Promise<{ catalog: TemplateSeed[]; failures: FormFailure[] }> {
  const taken = new Set(authored.map((seed) => seed.slug));
  if (slugs.length > 0 && slugs.every((slug) => taken.has(slug))) {
    return { catalog: [...authored], failures: [] };
  }
  const { seeds, failures } = await loadForms(openStore());
  const forms = seeds.filter((seed) => {
    if (!taken.has(seed.slug)) return true;
    failures.push({
      slug: seed.slug,
      problems: ['a template in the code has this slug'],
    });
    return false;
  });
  const wanted = failures.filter(
    ({ slug }) => slugs.length === 0 || slugs.includes(slug),
  );
  return { catalog: [...authored, ...forms], failures: wanted };
}
