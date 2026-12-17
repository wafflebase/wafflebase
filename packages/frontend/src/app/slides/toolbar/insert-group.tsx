import { useEffect, useState } from 'react';
import type { InsertKind, SlidesEditor } from '@wafflebase/slides';
import { Toggle } from '@/components/ui/toggle';
import { ToolbarButton } from '@/components/ui/toolbar';
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from '@/components/ui/tooltip';
import { IconPointer, IconLetterT, IconPhoto } from '@tabler/icons-react';
import { ShapePicker } from '../shape-picker';
import { LinePicker } from '../line-picker';
import { isLineToolKind } from '../line-picker-helpers';
import { TablePicker } from '../table-picker';
import { toolbarMessages } from './messages';

export interface InsertGroupProps {
  editor: SlidesEditor | null;
  /** Parent opens file picker, then calls insertImageOnSlide. */
  onImagePick: () => void;
  disabled?: boolean;
}

/**
 * Insert group: Select / Text / Image / Shape ▾ / Line ▾
 *
 * Shared by the idle and object toolbar sections. The Image button
 * delegates to the parent via `onImagePick` so the toolbar stays
 * decoupled from the upload/insert path — the parent can choose its
 * own file-picker invocation and funnel through `insertImageOnSlide`.
 */
export function InsertGroup({ editor, onImagePick, disabled }: InsertGroupProps) {
  const t = toolbarMessages();
  const [insertMode, setInsertMode] = useState<InsertKind | null>(null);

  useEffect(() => {
    if (!editor) return;
    setInsertMode(editor.getInsertMode());
    return editor.onInsertModeChange(() => setInsertMode(editor.getInsertMode()));
  }, [editor]);

  return (
    <>
      {/* Select — pressed when insertMode === null (Esc/default state).
          onClick rather than onPressedChange so a second click while
          already in select mode is a no-op instead of toggling to undefined. */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={insertMode === null}
            onClick={() => editor?.setInsertMode(null)}
            aria-label={t.select}
            disabled={disabled || !editor}
          >
            <IconPointer size={16} />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>{t.selectTooltip}</TooltipContent>
      </Tooltip>

      {/* Text box */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={insertMode === 'text'}
            onPressedChange={(pressed) =>
              editor?.setInsertMode(pressed ? 'text' : null)
            }
            aria-label={t.textBox}
            disabled={disabled || !editor}
          >
            <IconLetterT size={16} />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>{t.textBox}</TooltipContent>
      </Tooltip>

      {/* Insert image — momentary button (not a toggle); no insert-mode state */}
      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton
            onClick={onImagePick}
            disabled={disabled || !editor}
            aria-label={t.insertImage}
          >
            <IconPhoto size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>{t.insertImage}</TooltipContent>
      </Tooltip>

      {/* Shape ▾ — active when insertMode is a ShapeKind (not text, and
          not a line-tool kind: connectors / scribble live in Line ▾) */}
      <ShapePicker
        activeKind={
          insertMode &&
          insertMode !== 'text' &&
          insertMode !== 'eraser' &&
          !isLineToolKind(insertMode)
            ? insertMode
            : null
        }
        onSelect={(kind) => editor?.setInsertMode(kind)}
        disabled={disabled || !editor}
      />

      {/* Line ▾ — connectors + the freehand scribble */}
      <LinePicker
        activeKind={isLineToolKind(insertMode) ? insertMode : null}
        onSelect={(kind) => editor?.setInsertMode(kind)}
        disabled={disabled || !editor}
      />

      {/* Table ▾ — Google-Slides-style grid picker; clicking a cell
          (rows, cols) inserts a default-sized table on the current
          slide and selects it. */}
      <TablePicker editor={editor} disabled={disabled} />
    </>
  );
}
