/**
 * Style option data and filtering utilities for the TextStyleGroup block-type
 * dropdown. Kept in a plain `.ts` module so it can be unit-tested without a
 * DOM / JSX environment.
 */

import type { BlockType, HeadingLevel, StyleId } from "@wafflebase/docs";
import { docsShortcut } from "@wafflebase/docs";
import { textFormattingMessages } from "./messages";

/** A single entry in the block-type dropdown. */
export interface StyleOption {
  /** Display name in the UI language, resolved each time it is read. */
  readonly label: string;
  type: BlockType;
  headingLevel?: HeadingLevel;
  /** The named style this option applies/redefines. */
  styleId: StyleId;
  className: string;
  /** A `@wafflebase/core/keymap` combo, e.g. `Mod+Alt+1`. */
  shortcut?: string;
}

/** The display name of a named style, in the current UI language. */
function styleLabel(styleId: StyleId): string {
  const t = textFormattingMessages().styleNames;
  if (styleId === "title") return t.title;
  if (styleId === "subtitle") return t.subtitle;
  const heading = /^heading-(\d)$/.exec(styleId);
  if (heading) return t.heading(Number(heading[1]));
  return t.normal;
}

/**
 * Full ordered list of block-type options (Google Docs style). Preview
 * classNames mirror the refreshed built-in look — non-bold headings with a
 * size + grayscale hierarchy (see `model/named-styles.ts`).
 */
export const STYLE_OPTIONS: StyleOption[] = [
  {
    get label() {
      return styleLabel("normal");
    },
    type: "paragraph",
    styleId: "normal",
    className: "text-[13px]",
    shortcut: docsShortcut("paragraph"),
  },
  {
    get label() {
      return styleLabel("title");
    },
    type: "title",
    styleId: "title",
    className: "text-[22px] leading-tight",
  },
  {
    get label() {
      return styleLabel("subtitle");
    },
    type: "subtitle",
    styleId: "subtitle",
    className: "text-[13px] text-muted-foreground",
  },
  {
    get label() {
      return styleLabel("heading-1");
    },
    type: "heading",
    headingLevel: 1,
    styleId: "heading-1",
    className: "text-[18px]",
    shortcut: docsShortcut("heading1"),
  },
  {
    get label() {
      return styleLabel("heading-2");
    },
    type: "heading",
    headingLevel: 2,
    styleId: "heading-2",
    className: "text-[15px]",
    shortcut: docsShortcut("heading2"),
  },
  {
    get label() {
      return styleLabel("heading-3");
    },
    type: "heading",
    headingLevel: 3,
    styleId: "heading-3",
    className: "text-[14px] text-muted-foreground",
    shortcut: docsShortcut("heading3"),
  },
  {
    get label() {
      return styleLabel("heading-4");
    },
    type: "heading",
    headingLevel: 4,
    styleId: "heading-4",
    className: "text-[13px] text-muted-foreground",
    shortcut: docsShortcut("heading4"),
  },
  {
    get label() {
      return styleLabel("heading-5");
    },
    type: "heading",
    headingLevel: 5,
    styleId: "heading-5",
    className: "text-[12px] text-muted-foreground",
    shortcut: docsShortcut("heading5"),
  },
  {
    get label() {
      return styleLabel("heading-6");
    },
    type: "heading",
    headingLevel: 6,
    styleId: "heading-6",
    className: "text-[12px] italic text-muted-foreground",
    shortcut: docsShortcut("heading6"),
  },
];

/**
 * Return the subset of `STYLE_OPTIONS` whose `type` is in `allowedBlockTypes`.
 * When `allowedBlockTypes` is undefined the full list is returned unchanged.
 */
export function getFilteredStyleOptions(
  allowedBlockTypes?: ReadonlyArray<BlockType>
): StyleOption[] {
  if (!allowedBlockTypes) return STYLE_OPTIONS;
  return STYLE_OPTIONS.filter((opt) => allowedBlockTypes.includes(opt.type));
}

export function getBlockLabel(
  type: BlockType,
  headingLevel?: HeadingLevel
): string {
  const t = textFormattingMessages().styleNames;
  if (type === "title") return t.title;
  if (type === "subtitle") return t.subtitle;
  if (type === "heading" && headingLevel) return t.heading(headingLevel);
  return t.normal;
}

/**
 * Map a block type (+ heading level) to the named `StyleId` that governs it.
 * Mirrors `blockStyleId` in `@wafflebase/docs` for non-block inputs the
 * toolbar deals in (paragraph / list-item / title / subtitle / heading).
 */
export function blockTypeToStyleId(
  type: BlockType,
  headingLevel?: HeadingLevel
): StyleId {
  if (type === "title") return "title";
  if (type === "subtitle") return "subtitle";
  if (type === "heading") return `heading-${headingLevel ?? 1}` as StyleId;
  return "normal";
}
