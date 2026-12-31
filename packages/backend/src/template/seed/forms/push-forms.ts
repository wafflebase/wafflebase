import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import * as path from 'node:path';
import { fileConfig } from '../../../file/file.config';
import { pushForm } from './form-catalog';
import { packageProblems, readFormDirectory } from './form-package';
import { createFormStore } from './form-store';

/**
 * Check the forms in a directory and store them for `sync:templates`.
 *
 *   pnpm backend forms:push <dir> [--check]
 *
 * `<dir>` holds one directory per form (seed/catalog/README.md, "Official
 * forms"). Nothing is stored unless every form in it passes. `--check` stops
 * after the checks. A form missing from `<dir>` keeps what is stored.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const [root, ...rest] = args.filter((arg) => arg !== '--check');
  if (!root || rest.length > 0 || root.startsWith('--')) {
    throw new Error('Usage: pnpm backend forms:push <dir> [--check]');
  }
  const dir = path.resolve(process.env.INIT_CWD ?? process.cwd(), root);
  const slugs = (await readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
  if (slugs.length === 0) throw new Error(`No forms in ${dir}`);

  const forms = [];
  for (const slug of slugs) {
    const form = await readFormDirectory(path.join(dir, slug));
    const problems = packageProblems(form);
    for (const problem of problems) console.error(`${slug}: ${problem}`);
    if (problems.length > 0) process.exitCode = 1;
    forms.push(form);
  }
  if (process.exitCode) throw new Error('Nothing was stored.');
  if (check) {
    console.log(`${forms.length} form(s) pass.`);
    return;
  }

  if (existsSync('.env')) process.loadEnvFile('.env');
  const store = createFormStore(fileConfig());
  for (const form of forms) {
    console.log(`${form.slug}: ${await pushForm(store, form)}`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
