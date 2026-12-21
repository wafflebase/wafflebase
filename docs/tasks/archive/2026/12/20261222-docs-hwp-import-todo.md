# Docs HWP / HWPX Import — Todo

Design: [docs-hwp-import.md](../../design/docs/docs-hwp-import.md)

Single PR on `feat/docs-hwp-import`, built by parallel agents against a
contract that lands first.

## Contract (lead)
- [x] `ir.ts` — format-neutral IR
- [x] `limits.ts` — safety caps, `HwpImportError`, read context
- [x] `report.ts` — lossy-conversion counters
- [x] `hwp5/records.ts` — record header parser, tag ids, `ByteReader`
- [x] `index.ts` — sniffing, `HwpImporter` orchestration, stubs
- [x] Exports from `src/index.ts` and `src/node.ts`; `cfb` dependency
- [x] Fetch references: Hancom specs, rhwp (MIT) source + sample corpus

## Parallel workstreams
- [x] HWPX reader (`hwpx/**`)
- [x] HWP5 container + DocInfo + distribution decryption
- [x] HWP5 BodyText + controls
- [x] HWP3 reader
- [x] IR → Document mapper, images, fonts, report messages
- [x] Frontend + CLI + docs site + skills

## Integration (lead)
- [x] Whole-pipeline corpus run (HwpImporter over every sample): no-throw %,
      PrvText containment, timing
- [x] Fix cross-module mismatches
- [x] Fidelity pass against rhwp SVG renders (strikeout, cell padding,
      paragraph units, justify, table-cell letter spacing, deflate tails)
- [x] WMF/EMF rasterizer (charts)
- [x] Equation script → linear Unicode text
- [x] `pnpm --filter @wafflebase/docs build`, slides/frontend/cli typecheck
- [x] Bundle check: HWP code stays in the lazy import chunk
- [x] `pnpm verify:fast`, `/self-review` (3 rounds) and `/code-review high`
- [x] PR #1351

## Review

- Corpus (rhwp samples, Node): hwp5 1151/1152, hwpx 1279/1281, hwp3 32/33;
  every failure is an encrypted file or a hostile-size table (limit).
  Browser: all 33 HWP 3.x files import (1 encrypted rejected).
- Side-by-side against rhwp's SVG export found and fixed: HWPX
  `strikeout shape="3D"` striking whole documents, cell padding ignoring
  "안 여백 지정", 2× paragraph units, justify stretching inside words,
  table-cell letter spacing, and Chrome `DecompressionStream` dropping the
  deflate tail (all HWP 3.x pictures lost in the browser).
- Added WMF/EMF playback (charts render) and equation → linear Unicode
  text (59k corpus equations, no fallbacks).
- Bundle: importer in a lazy `hwp-actions` chunk via the
  `@wafflebase/docs/hwp` subpath; largest chunk 1901 kB (< 2000 kB).
- Known gaps: multi-column, floating objects and text boxes flatten into
  the flow; first-page / hidden headers have no model equivalent; char
  width ratio (장평) dropped; all reported to the user per import.
