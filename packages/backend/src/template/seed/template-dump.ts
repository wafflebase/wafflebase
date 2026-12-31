import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileConfig } from '../../file/file.config';
import { TEMPLATE_CATALOG } from './catalog';
import { loadCatalog } from './forms/form-catalog';
import { createFormStore } from './forms/form-store';
import { seedContentHash } from './seed-hash';
import { selectSeeds } from './sync-run';
import type { SeedContent, TemplateSeed } from './types';

/**
 * Write the seed catalogue as JSON, for the offline thumbnail renderer
 * (docs/design/template-catalog-scaling.md §3).
 *
 *   pnpm backend template:dump [slug...] --out <file> [--no-forms]
 *
 * `--no-forms` leaves the official forms out and needs no storage.
 *
 * No Nest context and no database: the templates are plain TypeScript and the
 * official forms are read from object storage (`FILE_STORAGE_*`), and the
 * consumer is `pnpm frontend render:thumbnails`, which has no backend either.
 * Each entry carries its `contentHash` so the renderer can echo it into its
 * manifest, and `sync:templates` can refuse a thumbnail of stale content.
 */

/** One catalogue entry, as `render:thumbnails` reads it. */
export interface DumpedSeed {
  slug: string;
  type: SeedContent['kind'];
  contentHash: string;
  content: SeedContent;
}

export interface TemplateDump {
  version: 1;
  seeds: DumpedSeed[];
}

/** Pure, so a test can assert the shape without touching the filesystem. */
export function dumpCatalog(
  catalog: readonly TemplateSeed[],
  slugs: readonly string[] = [],
  failed: readonly string[] = [],
): TemplateDump {
  const picked = selectSeeds(catalog, slugs, failed);
  return {
    version: 1,
    seeds: picked.map((seed) => ({
      slug: seed.slug,
      type: seed.content.kind,
      contentHash: seedContentHash(seed.content, seed.fieldList),
      content: seed.content,
    })),
  };
}

function parseArgs(argv: string[]): {
  out: string;
  slugs: string[];
  forms: boolean;
} {
  let out: string | undefined;
  let forms = true;
  const slugs: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') out = argv[++i];
    else if (a === '--no-forms') forms = false;
    else if (!a.startsWith('--')) slugs.push(a);
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!out) {
    throw new Error(
      'Usage: pnpm backend template:dump [slug...] --out <file> [--no-forms]',
    );
  }
  return { out, slugs, forms };
}

async function main(): Promise<void> {
  const { out, slugs, forms } = parseArgs(process.argv.slice(2));
  const openStore = () => {
    if (existsSync('.env')) process.loadEnvFile('.env');
    return createFormStore(fileConfig());
  };
  const { catalog, failures } = forms
    ? await loadCatalog(TEMPLATE_CATALOG, openStore, slugs)
    : { catalog: TEMPLATE_CATALOG, failures: [] };
  for (const { slug, problems } of failures) {
    console.error(`${slug}: left out: ${problems.join('; ')}`);
    process.exitCode = 1;
  }
  const dump = dumpCatalog(
    catalog,
    slugs,
    failures.map((failure) => failure.slug),
  );
  // `pnpm --filter` runs this from the package directory; resolve against
  // where the operator actually typed the command.
  const file = path.resolve(process.env.INIT_CWD ?? process.cwd(), out);
  await writeFile(file, `${JSON.stringify(dump)}\n`);
  console.log(`${dump.seeds.length} seed(s) → ${file}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
