'use strict';

// Downloads the Korean fonts the server lays documents out and writes PDFs
// with (src/docs-render/pdf-font-files.ts) into a directory: at image build
// time, or once by hand on a developer's machine. A running server then never
// asks a font CDN for anything.
//
// The files are the ones the browser's PDF export uses, by the same tagged
// URLs (packages/docs/src/export/pdf-fonts.ts). Each is checked against its
// SHA-256 before it is put in place, and a file already there with the right
// one is not downloaded again. Licence: SIL OFL 1.1.
//
// Usage: node scripts/bundle-pdf-fonts.cjs [directory]

const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const NOTO_CJK = 'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk';

const FONTS = [
  {
    url: `${NOTO_CJK}@Sans2.004/Sans/SubsetOTF/KR/NotoSansKR-Regular.otf`,
    sha256: '69975a0ac8472717870aefeab0a4d52739308d90856b9955313b2ad5e0148d68',
  },
  {
    url: `${NOTO_CJK}@Sans2.004/Sans/SubsetOTF/KR/NotoSansKR-Bold.otf`,
    sha256: '5a6ceb287ed2fc6cfc6213144ebea68cbd94b20fc9eb873d8486493bf02d9bda',
  },
  {
    url: `${NOTO_CJK}@Serif2.003/Serif/SubsetOTF/KR/NotoSerifKR-Regular.otf`,
    sha256: '5ea012e15cb7eacc1f680aee1703f3b164791b1443ea3e52b65080cca5d179cf',
  },
  {
    url: `${NOTO_CJK}@Serif2.003/Serif/SubsetOTF/KR/NotoSerifKR-Bold.otf`,
    sha256: '263408609ef416d597718ea91055379867d3e7086fa32f049996995d4e715e55',
  },
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function bundle(
  directory,
  { fonts = FONTS, fetch = globalThis.fetch } = {},
) {
  await fs.mkdir(directory, { recursive: true });
  for (const font of fonts) {
    const file = path.join(directory, path.basename(font.url));
    const present = await fs.readFile(file).catch(() => null);
    if (present && sha256(present) === font.sha256) continue;

    const res = await fetch(font.url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`${font.url} answered ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const actual = sha256(bytes);
    if (actual !== font.sha256) {
      throw new Error(`${font.url} has SHA-256 ${actual}, not ${font.sha256}`);
    }
    // Renamed into place, so an interrupted run leaves no half a font.
    await fs.writeFile(`${file}.part`, bytes);
    await fs.rename(`${file}.part`, file);
  }
}

module.exports = { bundle, FONTS };

if (require.main === module) {
  const directory =
    process.argv[2] ||
    process.env.PDF_FONT_DIR ||
    path.join(__dirname, '../.pdf-fonts');
  bundle(directory).then(
    () => process.stdout.write(`PDF fonts are in ${directory}\n`),
    (error) => {
      process.stderr.write(`Failed to bundle PDF fonts: ${error.message}\n`);
      process.exitCode = 1;
    },
  );
}
