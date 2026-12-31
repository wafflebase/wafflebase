import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import type { PdfFontKey, PdfFontsOptions } from '@wafflebase/docs';

/**
 * The font files the server lays documents out and writes PDFs with. They are
 * on disk because a request must not depend on a font CDN, nor tell one that
 * somebody exports.
 *
 * The Korean faces are too large for the repository: `bundle-pdf-fonts.cjs`
 * downloads them, pinned by checksum, when the image is built. The symbol
 * faces are npm dependencies the preview uses too.
 */
const KOREAN_FILES = {
  'kr-sans-regular': 'NotoSansKR-Regular.otf',
  'kr-sans-bold': 'NotoSansKR-Bold.otf',
  'kr-serif-regular': 'NotoSerifKR-Regular.otf',
  'kr-serif-bold': 'NotoSerifKR-Bold.otf',
} as const satisfies Partial<Record<PdfFontKey, string>>;

const SYMBOL_FILES = {
  'symbols-2':
    '@expo-google-fonts/noto-sans-symbols-2/400Regular/NotoSansSymbols2_400Regular.ttf',
  symbols:
    '@expo-google-fonts/noto-sans-symbols/400Regular/NotoSansSymbols_400Regular.ttf',
  math: '@expo-google-fonts/noto-sans-math/400Regular/NotoSansMath_400Regular.ttf',
} as const satisfies Partial<Record<PdfFontKey, string>>;

/**
 * `PDF_FONT_DIR`, or where the bundle script puts the files by default. The
 * path is the same from `src/` and `dist/`.
 */
export function pdfFontDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.PDF_FONT_DIR?.trim() || path.join(__dirname, '../../.pdf-fonts');
}

/** The Korean faces that are not in `dir`. */
export function missingPdfFonts(dir: string): string[] {
  return Object.values(KOREAN_FILES).filter(
    (file) => !existsSync(path.join(dir, file)),
  );
}

export function pdfFontSources(
  dir: string,
): NonNullable<PdfFontsOptions['sources']> {
  const { resolve } = createRequire(__filename);
  const sources: NonNullable<PdfFontsOptions['sources']> = {};
  for (const [key, file] of Object.entries(KOREAN_FILES)) {
    sources[key as PdfFontKey] = () => read(path.join(dir, file));
  }
  for (const [key, file] of Object.entries(SYMBOL_FILES)) {
    sources[key as PdfFontKey] = () => read(resolve(file));
  }
  return sources;
}

async function read(file: string): Promise<ArrayBuffer> {
  // A copy: a small file's Buffer is a view into Node's shared pool.
  return new Uint8Array(await readFile(file)).buffer;
}
