/**
 * Shared paragraph controls: Alignment dropdown, Numbered/Bulleted list,
 * Indent decrease / increase. Shared between the docs toolbar and the
 * slides text-edit state toolbar.
 */

import { useCallback, useRef } from "react";
import type { TextFormattingEditor } from "./types";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import { ToolbarButton } from "@/components/ui/toolbar";
import {
  IconAlignLeft,
  IconAlignCenter,
  IconAlignRight,
  IconAlignJustified,
  IconChevronDown,
  IconList,
  IconListNumbers,
  IconIndentDecrease,
  IconIndentIncrease,
} from "@tabler/icons-react";
import { ariaKeyShortcuts, formatCombo, withShortcut } from "@wafflebase/core/keymap";
import { docsShortcut } from "@wafflebase/docs";
import { textFormattingMessages } from "./messages";

interface TextParagraphGroupProps {
  editor: TextFormattingEditor | null;
  disabled?: boolean;
}

export function TextParagraphGroup({ editor, disabled = false }: TextParagraphGroupProps) {
  const handleAlign = useCallback(
    (alignment: "left" | "center" | "right" | "justify") => {
      if (!editor) return;
      editor.applyBlockStyle({ alignment });
      editor.focus();
    },
    [editor]
  );

  // Same deferral pattern as FontFamilyPicker: stash the pick on click,
  // replay it from `onCloseAutoFocus` so the caller's `editor.focus()`
  // runs after Radix's FocusScope teardown and sticks.
  const pendingAlignRef = useRef<
    "left" | "center" | "right" | "justify" | null
  >(null);

  const isDisabled = disabled || !editor;

  // Mirror the current paragraph alignment on the trigger icon so the
  // toolbar reads the user's state at a glance. Falls back to Left when
  // unset — matches the renderer's default.
  const alignment = editor?.getBlockStyle?.()?.alignment ?? "left";
  const AlignIcon =
    alignment === "center"
      ? IconAlignCenter
      : alignment === "right"
        ? IconAlignRight
        : alignment === "justify"
          ? IconAlignJustified
          : IconAlignLeft;

  const t = textFormattingMessages();
  return (
    <>
      {/* Alignment dropdown */}
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <ToolbarButton
                variant="menu"
                aria-label={t.textAlignment}
                disabled={isDisabled}
                data-text-edit-keepalive
              >
                <AlignIcon size={16} />
                <IconChevronDown size={12} className="ml-0.5 opacity-50" />
              </ToolbarButton>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{t.textAlignment}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent
          className="w-[200px]"
          data-text-edit-keepalive
          onCloseAutoFocus={(e) => {
            const pick = pendingAlignRef.current;
            if (pick === null) {
              // No pick — let Radix restore focus to the trigger so
              // Esc / outside-click dismiss does not strand focus on
              // <body>.
              return;
            }
            e.preventDefault();
            pendingAlignRef.current = null;
            handleAlign(pick);
          }}
        >
          <DropdownMenuCheckboxItem
            checked={alignment === "left"}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("alignLeft"))}
            className="flex items-center justify-between"
            onClick={() => {
              pendingAlignRef.current = "left";
            }}
          >
            <span className="flex items-center">
              <IconAlignLeft size={16} className="mr-2" />
              {t.align.left}
            </span>
            <span className="text-xs text-muted-foreground">
              {formatCombo(docsShortcut("alignLeft"))}
            </span>
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={alignment === "center"}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("alignCenter"))}
            className="flex items-center justify-between"
            onClick={() => {
              pendingAlignRef.current = "center";
            }}
          >
            <span className="flex items-center">
              <IconAlignCenter size={16} className="mr-2" />
              {t.align.center}
            </span>
            <span className="text-xs text-muted-foreground">
              {formatCombo(docsShortcut("alignCenter"))}
            </span>
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={alignment === "right"}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("alignRight"))}
            className="flex items-center justify-between"
            onClick={() => {
              pendingAlignRef.current = "right";
            }}
          >
            <span className="flex items-center">
              <IconAlignRight size={16} className="mr-2" />
              {t.align.right}
            </span>
            <span className="text-xs text-muted-foreground">
              {formatCombo(docsShortcut("alignRight"))}
            </span>
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={alignment === "justify"}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("justify"))}
            className="flex items-center justify-between"
            onClick={() => {
              pendingAlignRef.current = "justify";
            }}
          >
            <span className="flex items-center">
              <IconAlignJustified size={16} className="mr-2" />
              {t.align.justify}
            </span>
            <span className="text-xs text-muted-foreground">
              {formatCombo(docsShortcut("justify"))}
            </span>
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Numbered list */}
      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              editor?.toggleList("ordered");
              editor?.focus();
            }}
            aria-label={t.numberedList}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("orderedList"))}
            disabled={isDisabled}
          >
            <IconListNumbers size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>
          {withShortcut(t.numberedList, docsShortcut("orderedList"))}
        </TooltipContent>
      </Tooltip>

      {/* Bulleted list */}
      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              editor?.toggleList("unordered");
              editor?.focus();
            }}
            aria-label={t.bulletedList}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("unorderedList"))}
            disabled={isDisabled}
          >
            <IconList size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>
          {withShortcut(t.bulletedList, docsShortcut("unorderedList"))}
        </TooltipContent>
      </Tooltip>

      {/* Decrease indent */}
      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              editor?.outdent();
              editor?.focus();
            }}
            aria-label={t.decreaseIndent}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("outdent"))}
            disabled={isDisabled}
          >
            <IconIndentDecrease size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>
          {withShortcut(t.decreaseIndent, docsShortcut("outdent"))}
        </TooltipContent>
      </Tooltip>

      {/* Increase indent */}
      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              editor?.indent();
              editor?.focus();
            }}
            aria-label={t.increaseIndent}
            aria-keyshortcuts={ariaKeyShortcuts(docsShortcut("indent"))}
            disabled={isDisabled}
          >
            <IconIndentIncrease size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>
          {withShortcut(t.increaseIndent, docsShortcut("indent"))}
        </TooltipContent>
      </Tooltip>
    </>
  );
}
