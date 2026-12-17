import type { SlidesEditor } from '@wafflebase/slides';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ToolbarButton } from '@/components/ui/toolbar';
import {
  IconChevronDown,
  IconLayoutAlignBottom,
  IconLayoutAlignCenter,
  IconLayoutAlignLeft,
  IconLayoutAlignMiddle,
  IconLayoutAlignRight,
  IconLayoutAlignTop,
  IconLayoutDistributeHorizontal,
  IconLayoutDistributeVertical,
  IconStack2,
} from '@tabler/icons-react';
import { modKey } from '@/components/text-formatting/platform';
import { toolbarMessages } from './messages';

export interface ArrangeMenuProps {
  editor: SlidesEditor | null;
  /** Number of LIVE selected elements (matches what align/distribute acts on). */
  selectionSize: number;
  /** Whether a single group element is currently selected (enables Ungroup). */
  canUngroup?: boolean;
  /**
   * Minimum selection size for Align to be enabled. Defaults to 1,
   * which is the slides behavior: `editor.align()` aligns a lone
   * element to the 1920x1080 slide canvas. A board is an unbounded
   * plane with no such rect, so a board mount passes 2 and only ever
   * reaches `align()`'s selection-bounding-box branch.
   */
  minAlignSelection?: number;
  /**
   * Host action that lays the selection out in an even grid ("Tidy up",
   * FigJam). Listed under Distribute when supplied; omitted on slides.
   */
  onTidyUp?: () => void;
  /** Shortcut hint shown beside "Tidy up". */
  tidyUpShortcut?: string;
}

/**
 * Arrange dropdown — collapses z-order, align, distribute, and rotate
 * actions into a single menu button. Rendered only in the object-selected
 * toolbar states (shape / image / text-element / mixed).
 */
export function ArrangeMenu({
  editor,
  selectionSize,
  canUngroup = false,
  minAlignSelection = 1,
  onTidyUp,
  tidyUpShortcut,
}: ArrangeMenuProps) {
  const t = toolbarMessages().arrange;
  const canAlign = !!editor && selectionSize >= minAlignSelection;
  // Rotation turns the selection about its own centre, so unlike Align it
  // needs no reference rect and stays available for a lone element — a
  // board raising `minAlignSelection` must not disable it.
  const canRotate = !!editor && selectionSize >= 1;
  const canDistribute = !!editor && selectionSize >= 3;
  const canGroup = !!editor && selectionSize >= 2;

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <ToolbarButton variant="menu" aria-label={t.label} disabled={!editor}>
              <IconStack2 size={16} />
              <IconChevronDown size={12} className="ml-0.5 opacity-50" />
            </ToolbarButton>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{t.label}</TooltipContent>
      </Tooltip>

      <DropdownMenuContent align="start">
        {/* Group / Ungroup */}
        <DropdownMenuItem disabled={!canGroup} onClick={() => editor?.group()}>
          {t.group}
          <Shortcut>{modKey}⌥G</Shortcut>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!canUngroup} onClick={() => editor?.ungroup()}>
          {t.ungroup}
          <Shortcut>{modKey}⇧⌥G</Shortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />

        {/* Z-order */}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{t.order}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem onClick={() => editor?.bringToFront()}>
              {t.bringToFront}
              <Shortcut>{modKey}⇧↑</Shortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => editor?.bringForward()}>
              {t.bringForward}
              <Shortcut>{modKey}↑</Shortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => editor?.sendBackward()}>
              {t.sendBackward}
              <Shortcut>{modKey}↓</Shortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => editor?.sendToBack()}>
              {t.sendToBack}
              <Shortcut>{modKey}⇧↓</Shortcut>
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        {/* Align */}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!canAlign}>{t.align}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem disabled={!canAlign} onClick={() => editor?.align('left')}>
              <IconLayoutAlignLeft size={16} className="mr-2" />
              {t.left}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!canAlign} onClick={() => editor?.align('center-h')}>
              <IconLayoutAlignCenter size={16} className="mr-2" />
              {t.center}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!canAlign} onClick={() => editor?.align('right')}>
              <IconLayoutAlignRight size={16} className="mr-2" />
              {t.right}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!canAlign} onClick={() => editor?.align('top')}>
              <IconLayoutAlignTop size={16} className="mr-2" />
              {t.top}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!canAlign} onClick={() => editor?.align('center-v')}>
              <IconLayoutAlignMiddle size={16} className="mr-2" />
              {t.middle}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!canAlign} onClick={() => editor?.align('bottom')}>
              <IconLayoutAlignBottom size={16} className="mr-2" />
              {t.bottom}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        {/* Distribute */}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={!canDistribute}>{t.distribute}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem
              disabled={!canDistribute}
              onClick={() => editor?.distribute('horizontal')}
            >
              <IconLayoutDistributeHorizontal size={16} className="mr-2" />
              {t.horizontally}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!canDistribute}
              onClick={() => editor?.distribute('vertical')}
            >
              <IconLayoutDistributeVertical size={16} className="mr-2" />
              {t.vertically}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {onTidyUp && (
          <DropdownMenuItem disabled={!canGroup} onClick={onTidyUp}>
            {t.tidyUp}
            {tidyUpShortcut && <Shortcut>{tidyUpShortcut}</Shortcut>}
          </DropdownMenuItem>
        )}

        <DropdownMenuSeparator />

        {/* Rotate */}
        <DropdownMenuItem
          disabled={!canRotate}
          onClick={() => editor?.rotateBy(Math.PI / 2)}
        >
          {t.rotateClockwise}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canRotate}
          onClick={() => editor?.rotateBy(-Math.PI / 2)}
        >
          {t.rotateCounterClockwise}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Keyboard shortcut label displayed on the right side of a menu item. */
function Shortcut({ children }: { children: React.ReactNode }) {
  return (
    <span className="ml-auto text-xs text-muted-foreground">{children}</span>
  );
}
