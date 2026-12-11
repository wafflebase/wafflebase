// @vitest-environment dom-free
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');

/**
 * Every editor's detail header names its way back, so a phone shows Back
 * in place of the sidebar trigger (`SiteHeader` `backTo`). A layout that
 * forgot the prop would keep the trigger with a green suite, and one that
 * resolved the list without the folder would drop the user at the workspace
 * root — so both are checked on each layout's source. Rendering these
 * layouts takes a live Yorkie document; `FileShell`, whose viewers need
 * none, is covered end to end in `files/__tests__/file-detail.test.tsx`.
 */
const LAYOUTS = [
  'documents/document-detail.tsx',
  'docs/docs-detail.tsx',
  'slides/slides-detail.tsx',
  'notes/notes-detail.tsx',
  'board/board-detail.tsx',
];

const count = (source: string, pattern: RegExp) =>
  (source.match(pattern) ?? []).length;

describe('detail layout Back wiring', () => {
  it.each(LAYOUTS)('%s passes backTo on every SiteHeader', (file) => {
    const source = readFileSync(path.join(appDir, file), 'utf8');
    const headers = count(source, /<SiteHeader\b/g);

    expect(headers, `${file} renders no SiteHeader`).toBeGreaterThan(0);
    expect(count(source, /\bbackTo=\{documentsPath\}/g)).toBe(headers);
  });

  // `useDocumentListPath` carries the folder, and names no list until the
  // document has loaded (use-documents-path.test.tsx).
  it.each(LAYOUTS)('%s resolves the list from the loaded document', (file) => {
    const source = readFileSync(path.join(appDir, file), 'utf8');

    expect(source).toMatch(
      /const documentsPath = useDocumentListPath\(documentData\)/,
    );
  });
});
