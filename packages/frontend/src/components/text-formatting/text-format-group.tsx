/**
 * Shared text-format controls: Bold / Italic / Underline / Strikethrough,
 * Text color, Highlight color, Link. Shared between the docs toolbar and
 * the slides text-edit state toolbar.
 */

import { useCallback, useState } from "react";
import type { InlineStyle } from "@wafflebase/docs";
import { useMenuCloseHandlers } from "@/components/menu-focus";
import type { TextFormattingEditor } from "./types";
import { isStyleOn } from "./style-summary";
import { Toggle } from "@/components/ui/toggle";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ToolbarButton } from "@/components/ui/toolbar";
import {
  IconBold,
  IconItalic,
  IconUnderline,
  IconStrikethrough,
  IconTypography,
  IconHighlight,
  IconClearFormatting,
  IconUnlink,
} from "@tabler/icons-react";
import { TEXT_COLORS, BG_COLORS } from "@/components/formatting-colors";
import { ColorPickerGrid } from "@/components/color-picker-grid";
import { ColorSwatchButton } from "@/components/color-swatch-button";
import { InsertLinkButton } from "./insert-link-button";
import { ariaKeyShortcuts, withShortcut } from "@wafflebase/core/keymap";
import { docsKeyCombos, docsShortcut } from "@wafflebase/docs";
import { textFormattingMessages } from "./messages";

interface TextFormatGroupProps {
  editor: TextFormattingEditor | null;
  disabled?: boolean;
  /**
   * Whether to render the Strikethrough toggle. Defaults to `true` for
   * surfaces that want the full B/I/U/S quartet. Both the Docs body
   * toolbar and the Slides text-edit toolbar opt out by passing `false`
   * to keep the inline-format row compact (B/I/U is the primary trio
   * there; strike is rarely a first-class need on either surface).
   */
  showStrikethrough?: boolean;
  /**
   * Whether to render the Insert link button. Defaults to `true` so the
   * slides text-edit toolbar (a single Format cluster) keeps it. The
   * Docs toolbar opts out by passing `false` and places its own
   * `InsertLinkButton` in the Insert group beside Image/Table.
   */
  showLink?: boolean;
  /**
   * Whether to render the Remove-link button beside Insert link.
   * Defaults to `false`: the Docs surface offers Remove link from its
   * link popover (`docs-link-popover.tsx`), so a toolbar duplicate would
   * be redundant there.
   *
   * The Slides text-edit toolbar opts in. It has no link popover (the
   * canvas text-box editor never wires `onLinkRequest`), yet its runs can
   * still acquire an `href` — autolink-on-space in the shared
   * `TextEditor`, or a PPTX import. Clear formatting used to be the only
   * reachable way to drop one, and since issue #1051 it deliberately
   * preserves hyperlinks, so without this button Slides would have no way
   * at all.
   */
  showRemoveLink?: boolean;
  /**
   * Whether to render the Highlight (background color) swatch. Defaults
   * to `true`. The slides text-edit toolbar opts out by passing `false`
   * — highlight backgrounds rarely read against themed slide
   * backgrounds and the inline-format cluster stays compact without
   * them.
   */
  showHighlight?: boolean;
  /**
   * CSS color string used by the Text color swatch when the current
   * selection has no explicit `color`. Lets docs preview the rendered
   * default (e.g. `var(--wb-ink)` which flips between light and dark
   * themes). Undefined keeps the outlined "no value" slot — appropriate
   * for slides text-boxes where the rendered default comes from the
   * theme, not from a stable CSS variable.
   */
  defaultTextColor?: string;
  /**
   * CSS color string used by the Highlight swatch when no background
   * color is set. See `defaultTextColor`.
   */
  defaultHighlightColor?: string;
}

export function TextFormatGroup({
  editor,
  disabled = false,
  showStrikethrough = true,
  showLink = true,
  showRemoveLink = false,
  showHighlight = true,
  defaultTextColor,
  defaultHighlightColor,
}: TextFormatGroupProps) {
  const selectionStyle = editor?.getSelectionStyle();
  // The four B/I/U/S toggles read the range summary, not the caret style:
  // a backward selection leaves the caret at the range's start, where
  // `getSelectionStyle()` reports the *preceding* run and the toggle inverts
  // the wrong value (issue #715). The color swatches below still read the
  // caret style — they set a value rather than invert one.
  const styleSummary = editor?.getRangeStyleSummary();

  const toggleBold = useCallback(() => {
    if (!editor) return;
    editor.applyStyle({ bold: !isStyleOn(editor.getRangeStyleSummary().bold) });
  }, [editor]);

  const toggleItalic = useCallback(() => {
    if (!editor) return;
    editor.applyStyle({
      italic: !isStyleOn(editor.getRangeStyleSummary().italic),
    });
  }, [editor]);

  const toggleUnderline = useCallback(() => {
    if (!editor) return;
    editor.applyStyle({
      underline: !isStyleOn(editor.getRangeStyleSummary().underline),
    });
  }, [editor]);

  const toggleStrike = useCallback(() => {
    if (!editor) return;
    editor.applyStyle({
      strikethrough: !isStyleOn(editor.getRangeStyleSummary().strikethrough),
    });
  }, [editor]);

  // Controlled open state so the swatch click closes the palette — the
  // color swatches are plain <button>s, not DropdownMenuItem.
  const [textColorOpen, setTextColorOpen] = useState(false);

  // Refocus the editor caret only when the palette was closed by a swatch
  // click. Outside-click / Esc fall through, so they don't steal focus
  // from wherever the user actually clicked next.
  const textColorMenu = useMenuCloseHandlers(() => editor?.focus());

  // `undefined` — not `""` — clears the color: the store turns an
  // explicitly-undefined key into an attribute removal, while an empty
  // string would be stored as a real (invalid) color. See issue #728.
  const handleTextColor = useCallback(
    (color: string | undefined) => {
      if (!editor) return;
      editor.applyStyle({ color });
      textColorMenu.markSwatchClicked();
      setTextColorOpen(false);
    },
    [editor, textColorMenu]
  );

  const handleInsertLink = useCallback(() => {
    if (!editor) return;
    editor.requestLink();
  }, [editor]);

  // Always enabled while an editor is mounted, rather than gated on
  // `getLinkAtCursor()`. The toolbar re-renders on element selection and
  // text-edit transitions but not on every caret move, so a gate read at
  // render time would go stale the moment the caret entered a link —
  // exactly when the button is wanted. `removeLink()` is a no-op off a
  // link, so an over-eager click costs nothing.
  const handleRemoveLink = useCallback(() => {
    if (!editor) return;
    editor.removeLink?.();
    editor.focus();
  }, [editor]);

  const handleClearFormatting = useCallback(() => {
    if (!editor) return;
    editor.clearInlineFormatting();
    editor.focus();
  }, [editor]);

  const isDisabled = disabled || !editor;

  const t = textFormattingMessages();
  return (
    <>
      {/* Bold */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={isStyleOn(styleSummary?.bold)}
            onPressedChange={toggleBold}
            onMouseDown={(e) => e.preventDefault()}
            className="h-7 w-7 cursor-pointer"
            aria-label={t.bold}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("bold"))}
            disabled={isDisabled}
          >
            <IconBold size={16} />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>{withShortcut(t.bold, docsShortcut("bold"))}</TooltipContent>
      </Tooltip>

      {/* Italic */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={isStyleOn(styleSummary?.italic)}
            onPressedChange={toggleItalic}
            onMouseDown={(e) => e.preventDefault()}
            className="h-7 w-7 cursor-pointer"
            aria-label={t.italic}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("italic"))}
            disabled={isDisabled}
          >
            <IconItalic size={16} />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>{withShortcut(t.italic, docsShortcut("italic"))}</TooltipContent>
      </Tooltip>

      {/* Underline */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={isStyleOn(styleSummary?.underline)}
            onPressedChange={toggleUnderline}
            onMouseDown={(e) => e.preventDefault()}
            className="h-7 w-7 cursor-pointer"
            aria-label={t.underline}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("underline"))}
            disabled={isDisabled}
          >
            <IconUnderline size={16} />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>
          {withShortcut(t.underline, docsShortcut("underline"))}
        </TooltipContent>
      </Tooltip>

      {/* Strikethrough */}
      {showStrikethrough && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              pressed={isStyleOn(styleSummary?.strikethrough)}
              onPressedChange={toggleStrike}
              onMouseDown={(e) => e.preventDefault()}
              className="h-7 w-7 cursor-pointer"
              aria-label={t.strikethrough}
              aria-keyshortcuts={ariaKeyShortcuts(docsKeyCombos("strikethrough"))}
              disabled={isDisabled}
            >
              <IconStrikethrough size={16} />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>
            {withShortcut(t.strikethrough, docsShortcut("strikethrough"))}
          </TooltipContent>
        </Tooltip>
      )}

      {/* Text color */}
      <Popover modal open={textColorOpen} onOpenChange={setTextColorOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <ColorSwatchButton
                icon={<IconTypography size={14} />}
                color={selectionStyle?.color || defaultTextColor}
                label={t.textColor}
                disabled={isDisabled}
                data-text-edit-keepalive
              />
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{t.textColor}</TooltipContent>
        </Tooltip>
        <PopoverContent
          align="start"
          className="w-auto p-2"
          data-text-edit-keepalive
          onCloseAutoFocus={textColorMenu.onCloseAutoFocus}
        >
          <ColorPickerGrid
            colors={TEXT_COLORS}
            colorKind={t.textColorKind}
            onSelect={handleTextColor}
            onReset={() => handleTextColor(undefined)}
          />
        </PopoverContent>
      </Popover>

      {/* Highlight color — sub-component so its state + close-handler
          hook are only allocated when the swatch is actually rendered. */}
      {showHighlight && (
        <HighlightSwatch
          editor={editor}
          disabled={isDisabled}
          currentColor={selectionStyle?.backgroundColor}
          defaultColor={defaultHighlightColor}
        />
      )}

      {/* Link */}
      {showLink && (
        <InsertLinkButton onClick={handleInsertLink} disabled={isDisabled} />
      )}
      {showRemoveLink && (
        <Tooltip>
          <TooltipTrigger asChild>
            <ToolbarButton
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleRemoveLink}
              aria-label={t.removeLink}
              disabled={isDisabled}
              data-text-edit-keepalive
            >
              <IconUnlink size={16} />
            </ToolbarButton>
          </TooltipTrigger>
          <TooltipContent>{t.removeLink}</TooltipContent>
        </Tooltip>
      )}

      {/* Clear formatting */}
      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleClearFormatting}
            aria-label={t.clearFormatting}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("clearFormatting"))}
            disabled={isDisabled}
            data-text-edit-keepalive
          >
            <IconClearFormatting size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>
          {withShortcut(t.clearFormatting, docsShortcut("clearFormatting"))}
        </TooltipContent>
      </Tooltip>
    </>
  );
}

/**
 * Highlight (background color) swatch — extracted so its `useState` and
 * `useMenuCloseHandlers` allocations only happen when the parent renders
 * it. Call sites that pass `showHighlight={false}` (slides text-edit
 * toolbar, both desktop and mobile) pay zero hook cost for the absent
 * swatch.
 */
function HighlightSwatch({
  editor,
  disabled,
  currentColor,
  defaultColor,
}: {
  editor: TextFormattingEditor | null;
  disabled: boolean;
  currentColor: InlineStyle["backgroundColor"] | undefined;
  defaultColor: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const menu = useMenuCloseHandlers(() => editor?.focus());
  const t = textFormattingMessages();
  const handleColor = useCallback(
    (backgroundColor: string | undefined) => {
      if (!editor) return;
      editor.applyStyle({ backgroundColor });
      menu.markSwatchClicked();
      setOpen(false);
    },
    [editor, menu],
  );
  return (
    <Popover modal open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <ColorSwatchButton
              icon={<IconHighlight size={14} />}
              color={currentColor || defaultColor}
              label={t.highlightColor}
              disabled={disabled}
              data-text-edit-keepalive
            />
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t.highlightColor}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="start"
        className="w-auto p-2"
        data-text-edit-keepalive
        onCloseAutoFocus={menu.onCloseAutoFocus}
      >
        <ColorPickerGrid
          colors={BG_COLORS}
          colorKind={t.highlightColorKind}
          onSelect={handleColor}
          onReset={() => handleColor(undefined)}
          noneLabel={t.none}
        />
      </PopoverContent>
    </Popover>
  );
}
