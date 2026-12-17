import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { palette } from '../src/tokens/palette';
import { semantic } from '../src/tokens/semantic';
import { radius } from '../src/tokens/radius';
import { typography } from '../src/tokens/typography';
import { colorThemes, type SidebarTokens } from '../src/tokens/themes';

// Map of CSS variable name -> value, in deterministic emission order.
type Block = Array<[string, string]>;

/**
 * The four token sources this generator reads.
 *
 * Parameterized so a caller (and the tests) can render `tokens.css` from
 * PATCHED sources without writing them to disk, through the same emitter the
 * build uses rather than a second implementation of its mode-conditional logic.
 *
 * `renderTokensCss()` keeps the module's own imports as the sources, so the CLI
 * path and every existing caller are byte-for-byte unchanged.
 */
export interface TokenSources {
  palette: typeof palette;
  semantic: typeof semantic;
  radius: typeof radius;
  typography: typeof typography;
  /** Optional so existing callers keep working; defaults to `colorThemes`. */
  colorThemes?: typeof colorThemes;
}

/** `SidebarTokens` key -> CSS variable, in emission order. */
const SIDEBAR_VARS: Array<[keyof SidebarTokens, string]> = [
  ['sidebar', '--sidebar'],
  ['sidebarForeground', '--sidebar-foreground'],
  ['sidebarMutedForeground', '--sidebar-muted-foreground'],
  ['sidebarHover', '--sidebar-hover'],
  ['sidebarPrimary', '--sidebar-primary'],
  ['sidebarPrimaryForeground', '--sidebar-primary-foreground'],
  ['sidebarAccent', '--sidebar-accent'],
  ['sidebarAccentForeground', '--sidebar-accent-foreground'],
  ['sidebarBorder', '--sidebar-border'],
  ['sidebarRing', '--sidebar-ring'],
  ['sidebarMark', '--sidebar-mark'],
];

function sidebarBlock(tokens: SidebarTokens): Block {
  return SIDEBAR_VARS.map(([key, name]) => [name, tokens[key]]);
}

function paletteBlock(src: TokenSources, mode: 'light' | 'dark'): Block {
  const { palette } = src;
  const n =
    mode === 'light' ? palette.brandNeutrals.light : palette.brandNeutrals.dark;
  const syrupForMode = mode === 'light' ? palette.syrup : palette.syrupBright;
  const berryForMode = mode === 'light' ? palette.berry : palette.berryBright;
  const leafForMode = mode === 'light' ? palette.leaf : palette.leafBright;
  return [
    ['--wb-bg', n.bg],
    ['--wb-paper', n.paper],
    ['--wb-ink', n.ink],
    ['--wb-sub', n.sub],
    ['--wb-rule', n.rule],
    ['--wb-wash', n.wash],
    ['--wb-syrup', syrupForMode],
    // Dark mode's deep syrup is bright syrup, not butter: on the neutral
    // charcoal a yellow headline line read as a second accent.
    ['--wb-syrup-deep', mode === 'light' ? palette.syrupDeep : palette.syrupBright],
    ['--wb-butter', palette.butter],
    ['--wb-berry', berryForMode],
    ['--wb-leaf', leafForMode],
  ];
}

function semanticBlock(src: TokenSources, mode: 'light' | 'dark'): Block {
  const m = src.semantic[mode];
  return [
    ['--background', m.background],
    ['--foreground', m.foreground],
    ['--card', m.card],
    ['--card-foreground', m.cardForeground],
    ['--popover', m.popover],
    ['--popover-foreground', m.popoverForeground],
    ['--primary', m.primary],
    ['--primary-foreground', m.primaryForeground],
    ['--primary-hover', m.primaryHover],
    ['--secondary', m.secondary],
    ['--secondary-foreground', m.secondaryForeground],
    ['--muted', m.muted],
    ['--muted-foreground', m.mutedForeground],
    ['--accent', m.accent],
    ['--accent-foreground', m.accentForeground],
    ['--destructive', m.destructive],
    ['--warning', m.warning],
    ['--success', m.success],
    ['--border', m.border],
    ['--input', m.input],
    ['--input-border', m.inputBorder],
    ['--ring', m.ring],
    ['--link', m.link],
    ['--selected', m.selected],
    ['--selected-foreground', m.selectedForeground],
    ['--chart-1', m.chart1],
    ['--chart-2', m.chart2],
    ['--chart-3', m.chart3],
    ['--chart-4', m.chart4],
    ['--chart-5', m.chart5],
    ['--sidebar', m.sidebar],
    ['--sidebar-foreground', m.sidebarForeground],
    ['--sidebar-muted-foreground', m.sidebarMutedForeground],
    ['--sidebar-hover', m.sidebarHover],
    ['--sidebar-primary', m.sidebarPrimary],
    ['--sidebar-primary-foreground', m.sidebarPrimaryForeground],
    ['--sidebar-accent', m.sidebarAccent],
    ['--sidebar-accent-foreground', m.sidebarAccentForeground],
    ['--sidebar-border', m.sidebarBorder],
    ['--sidebar-ring', m.sidebarRing],
    ['--sidebar-mark', m.sidebarMark],
    ['--type-sheet', m.typeSheet],
    ['--type-doc', m.typeDoc],
    ['--type-note', m.typeNote],
    ['--type-slides', m.typeSlides],
    ['--type-pdf', m.typePdf],
    ['--type-image', m.typeImage],
    ['--type-board', m.typeBoard],
    ['--type-form', m.typeForm],
    ['--type-file', m.typeFile],
  ];
}

function rootOnlyBlock(src: TokenSources): Block {
  return [
    ['--radius', src.radius.base],
    // Terminal palette is locked across both modes (matches existing index.css).
    ['--wb-terminal-bg', src.palette.terminal.bg],
    ['--wb-terminal-fg', src.palette.terminal.fg],
    ['--wb-terminal-keyword', src.palette.terminal.keyword],
    ['--wb-terminal-flag', src.palette.terminal.flag],
    // Font families — listed once, do not change between modes.
    ['--font-display', src.typography.display],
    ['--font-body', src.typography.body],
    ['--font-code', src.typography.code],
  ];
}

function format(block: Block, selector: string): string {
  const lines = block.map(([k, v]) => `  ${k}: ${v};`).join('\n');
  return `${selector} {\n${lines}\n}`;
}

/** The `:root` / `.dark` variable blocks, as ordered `[name, value]` pairs. */
export function tokenBlocks(src: TokenSources): { light: Block; dark: Block } {
  return {
    light: [...rootOnlyBlock(src), ...paletteBlock(src, 'light'), ...semanticBlock(src, 'light')],
    dark: [...paletteBlock(src, 'dark'), ...semanticBlock(src, 'dark')],
  };
}

/** Render `tokens.css` from explicit sources. */
export function renderTokensCssFrom(src: TokenSources): string {
  const { light, dark } = tokenBlocks(src);
  // One block per non-Maple theme per mode, after `:root` / `.dark` so the
  // attribute selector wins on specificity. Maple is the `:root` / `.dark`
  // sidebar itself and emits nothing extra.
  const themeBlocks = (src.colorThemes ?? colorThemes)
    .filter((t) => t.id !== 'maple')
    .flatMap((t) => [
      format(sidebarBlock(t.light), `[data-color-theme="${t.id}"]`),
      format(sidebarBlock(t.dark), `.dark[data-color-theme="${t.id}"]`),
    ]);
  return [
    '/* AUTOGENERATED by packages/core/scripts/build-css.ts — do not edit. */',
    format(light, ':root'),
    format(dark, '.dark'),
    ...themeBlocks,
    '',
  ].join('\n\n');
}

export function renderTokensCss(): string {
  return renderTokensCssFrom({ palette, semantic, radius, typography });
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const outPath = resolve(dirname(fileURLToPath(import.meta.url)), '../dist/tokens.css');
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, renderTokensCss(), 'utf8');
  console.log(`wrote ${outPath}`);
}
