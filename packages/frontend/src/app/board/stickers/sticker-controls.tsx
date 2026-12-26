import { useEffect, useRef, useState } from "react";
import { IconSticker } from "@tabler/icons-react";
import { Toggle } from "@/components/ui/toggle";
import { useOverflowEdges } from "@/components/ui/use-overflow-edges";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  BOARD_STICKERS,
  STICKER_CATEGORIES,
  stickerPath,
  type BoardSticker,
  type StickerCategory,
} from "./catalog";
import { stickersMessages } from "./messages";
import type { StickerTool } from "./sticker-tool";
import { useStickerTool } from "./use-sticker-tool";

interface StickerControlProps {
  tool: StickerTool | null;
  disabled?: boolean;
}

function stickerLabel(sticker: BoardSticker): string {
  const names: Partial<Record<string, string>> = stickersMessages().names;
  return names[sticker.id] ?? sticker.name;
}

function categoryLabel(category: StickerCategory): string {
  const categories: Partial<Record<string, string>> = stickersMessages().categories;
  return categories[category] ?? category;
}

/**
 * The dock's Sticker tool: arms with the last sticker used. Its choices are
 * in `BoardStickerTray`, which the dock shows above it while it is armed.
 */
export function BoardStickerTool({ tool, disabled }: StickerControlProps) {
  const state = useStickerTool(tool);
  if (!tool || !state) return null;
  const label = stickersMessages().sticker;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={state.armed}
          onPressedChange={(pressed) => tool.set(pressed)}
          aria-label={label}
          disabled={disabled}
        >
          <IconSticker size={16} />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The Sticker tool's tray: a row of categories over the chosen one's
 * stickers. Both are pressed buttons rather than tabs, because the tray is
 * already a toolbar whose arrow keys walk every button in it; a tablist
 * inside would claim the same keys.
 */
export function BoardStickerTray({ tool, disabled }: StickerControlProps) {
  const state = useStickerTool(tool);
  const [category, setCategory] = useState<StickerCategory>(
    () => state?.sticker.category ?? STICKER_CATEGORIES[0],
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const tabsRef = useOverflowEdges<HTMLDivElement>();

  // The current sticker and its category may start scrolled out of view.
  // Optional call: jsdom has no scrollIntoView.
  useEffect(() => {
    rootRef.current
      ?.querySelectorAll('[aria-pressed="true"]')
      .forEach((el) => el.scrollIntoView?.({ block: "nearest", inline: "nearest" }));
  }, []);

  if (!tool || !state) return null;
  return (
    // Eight 48px columns plus a scrollbar; a narrower dock fits fewer. The
    // width and the grid's height are fixed so that changing category never
    // resizes the tray. The 4px paddings keep focus rings from being clipped.
    <div ref={rootRef} className="flex w-[26.5rem] max-w-full min-w-0 flex-col">
      <div
        ref={tabsRef}
        role="group"
        aria-label={stickersMessages().stickers}
        className="flex shrink-0 gap-0.5 overflow-x-auto p-1 [scrollbar-width:none] data-[overflow=both]:[mask-image:linear-gradient(to_right,transparent,#000_24px,#000_calc(100%-24px),transparent)] data-[overflow=end]:[mask-image:linear-gradient(to_right,#000_calc(100%-24px),transparent)] data-[overflow=start]:[mask-image:linear-gradient(to_left,#000_calc(100%-24px),transparent)]"
      >
        {STICKER_CATEGORIES.map((c) => (
          <Toggle
            key={c}
            size="sm"
            pressed={c === category}
            onPressedChange={() => setCategory(c)}
            disabled={disabled}
            className="shrink-0 px-2 text-xs"
          >
            {categoryLabel(c)}
          </Toggle>
        ))}
      </div>
      <div
        // Keyed so a new category starts scrolled to its top.
        key={category}
        role="group"
        aria-label={categoryLabel(category)}
        // Two rows; on a phone, half of a third to show that it scrolls.
        className="grid h-[106px] grid-cols-[repeat(auto-fill,3rem)] content-start gap-0.5 overflow-y-auto overscroll-contain p-1 max-md:h-[132px]"
      >
        {BOARD_STICKERS.filter((s) => s.category === category).map((s) => {
          const label = stickerLabel(s);
          return (
            <Toggle
              key={s.id}
              pressed={s.id === state.sticker.id}
              // Not a toggle-off: the current sticker stays chosen.
              onPressedChange={() => tool.pick(s)}
              aria-label={label}
              title={label}
              disabled={disabled}
              className="size-12 p-1"
            >
              <img
                src={stickerPath(s.id)}
                alt=""
                loading="lazy"
                draggable={false}
                className="size-10 object-contain"
              />
            </Toggle>
          );
        })}
      </div>
    </div>
  );
}
