import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  Spreadsheet,
  BorderPreset,
  CellStyle,
  VerticalAlign,
  NumberFormatPreset,
  NumberFormatPresetId,
} from "@wafflebase/sheets";
import {
  activeNumberFormatPreset,
  buildNumberFormatPresets,
} from "@wafflebase/sheets";
import { Toggle } from "@/components/ui/toggle";
import { Toolbar, ToolbarSeparator, ToolbarButton } from "@/components/ui/toolbar";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { BG_COLORS, TEXT_COLORS } from "@/components/formatting-colors";
import { ColorPickerGrid } from "@/components/color-picker-grid";
import { ColorSwatchButton } from "@/components/color-swatch-button";
import { toolbarMessages } from "@/components/toolbar.messages";
import { useIsMobile } from "@/hooks/use-mobile";
import { ZoomControl } from "@/app/shared/zoom/zoom-control";
import type { ZoomController } from "@/app/shared/zoom/zoom-controller";
import {
  IconBold,
  IconItalic,
  IconStrikethrough,
  IconAlignLeft,
  IconAlignCenter,
  IconAlignRight,
  IconAlignBoxTopCenter,
  IconAlignBoxCenterMiddle,
  IconAlignBoxBottomCenter,
  IconTypography,
  IconDropletHalf2Filled,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconCurrency,
  IconCurrencyDollar,
  IconCurrencyDollarAustralian,
  IconCurrencyDollarCanadian,
  IconCurrencyDollarSingapore,
  IconCurrencyEuro,
  IconCurrencyPound,
  IconCurrencyYen,
  IconCurrencyYuan,
  IconCurrencyWon,
  IconCurrencyRupee,
  IconCurrencyReal,
  IconCurrencyRubel,
  IconCurrencyLira,
  IconCurrencyShekel,
  IconCurrencyFrank,
  IconCurrencyZloty,
  IconCurrencyBaht,
  IconCurrencyDong,
  IconCurrencyNaira,
  IconCurrencyHryvnia,
  IconCurrencyPeso,
  IconPercentage,
  IconDecimal,
  IconChevronDown,
  IconHash,
  IconAbc,
  IconCalendar,
  IconNumber123,
  IconUnderline,
  IconTableAlias,
  IconFilter,
  IconMathFunction,
  IconChartBar,
  IconBorderAll,
  IconBorderOuter,
  IconBorderInner,
  IconBorderTop,
  IconBorderBottom,
  IconBorderLeft,
  IconBorderRight,
  IconBorderNone,
  IconDotsVertical,
  IconPaint,
  IconPalette,
  IconPhoto,
  IconListCheck,
} from "@tabler/icons-react";

const ALIGN_ICONS = {
  left: IconAlignLeft,
  center: IconAlignCenter,
  right: IconAlignRight,
} as const;

const VALIGN_ICONS = {
  top: IconAlignBoxTopCenter,
  middle: IconAlignBoxCenterMiddle,
  bottom: IconAlignBoxBottomCenter,
} as const;

/**
 * The currency button draws the symbol of the currency it applies, so a
 * button that writes ₩ never shows a $. Currencies without a drawn symbol in
 * the icon set fall back to the generic currency sign (¤).
 */
const CURRENCY_ICONS: Record<string, typeof IconCurrency> = {
  USD: IconCurrencyDollar,
  HKD: IconCurrencyDollar,
  NZD: IconCurrencyDollar,
  TWD: IconCurrencyDollar,
  AUD: IconCurrencyDollarAustralian,
  CAD: IconCurrencyDollarCanadian,
  SGD: IconCurrencyDollarSingapore,
  EUR: IconCurrencyEuro,
  GBP: IconCurrencyPound,
  JPY: IconCurrencyYen,
  CNY: IconCurrencyYuan,
  KRW: IconCurrencyWon,
  INR: IconCurrencyRupee,
  PKR: IconCurrencyRupee,
  BRL: IconCurrencyReal,
  RUB: IconCurrencyRubel,
  TRY: IconCurrencyLira,
  ILS: IconCurrencyShekel,
  CHF: IconCurrencyFrank,
  PLN: IconCurrencyZloty,
  THB: IconCurrencyBaht,
  VND: IconCurrencyDong,
  NGN: IconCurrencyNaira,
  UAH: IconCurrencyHryvnia,
  MXN: IconCurrencyPeso,
  ARS: IconCurrencyPeso,
  CLP: IconCurrencyPeso,
  COP: IconCurrencyPeso,
  PHP: IconCurrencyPeso,
};

function currencyIcon(code: string | undefined) {
  return (code && CURRENCY_ICONS[code]) || IconCurrency;
}

/** "More formats" groups, separated the way Google Sheets separates them. */
const FORMAT_GROUPS: NumberFormatPresetId[][] = [
  ["plain", "number", "percent", "scientific"],
  ["accounting", "financial", "currency", "currencyRounded", "currencyUSD"],
  ["date", "time", "datetime"],
];

const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
const modKey = isMac ? "⌘" : "Ctrl";

interface FormattingToolbarProps {
  spreadsheet: Spreadsheet | undefined;
  onInsertChart?: () => void;
  onOpenDataValidation?: () => void;
  onInsertImage?: (file: File) => void;
  onOpenConditionalFormat?: () => void;
  onTogglePaintFormat?: () => void;
  paintFormatActive?: boolean;
  isPivotTab?: boolean;
  /** The sheet's zoom; the view zone shows its dropdown when given. */
  zoomController?: ZoomController | null;
}

/**
 * Renders the FormattingToolbar component.
 */
export function FormattingToolbar({
  spreadsheet,
  onInsertChart,
  onOpenDataValidation,
  onInsertImage,
  onOpenConditionalFormat,
  onTogglePaintFormat,
  paintFormatActive = false,
  isPivotTab = false,
  zoomController,
}: FormattingToolbarProps) {
  const imageInputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();
  const [style, setStyle] = useState<CellStyle | undefined>(undefined);
  const [effectiveAlign, setEffectiveAlign] = useState<"left" | "center" | "right">("left");
  const [selectionMerged, setSelectionMerged] = useState(false);
  const [canMerge, setCanMerge] = useState(false);
  const [hasFilter, setHasFilter] = useState(false);
  const [dataValidationActive, setDataValidationActive] = useState(false);
  // Controlled open state for color palettes — the swatches are plain
  // <button>s (not DropdownMenuItem), so Radix can't auto-close them.
  const [textColorOpen, setTextColorOpen] = useState(false);
  const [bgColorOpen, setBgColorOpen] = useState(false);
  const presets: NumberFormatPreset[] = useMemo(
    () => buildNumberFormatPresets(),
    [],
  );
  const presetById = useMemo(
    () => new Map(presets.map((preset) => [preset.id, preset])),
    [presets],
  );
  const activePreset = activeNumberFormatPreset(style, presets);
  const localCurrency = presetById.get("currency")?.style.cu;
  const CurrencyIcon = currencyIcon(localCurrency);
  const t = toolbarMessages();
  const currencyLabel = t.formatAsCurrency(localCurrency ?? "");

  const refreshStyle = useCallback(async () => {
    if (!spreadsheet) return;
    const [s, align] = await Promise.all([
      spreadsheet.getActiveStyle(),
      spreadsheet.getActiveEffectiveAlign(),
    ]);
    setStyle(s);
    setEffectiveAlign(align);
    setSelectionMerged(spreadsheet.isSelectionMerged());
    setCanMerge(spreadsheet.canMergeSelection());
    setHasFilter(spreadsheet.hasFilter());
    setDataValidationActive(
      spreadsheet.isCheckboxActive() || spreadsheet.isListActive(),
    );
  }, [spreadsheet]);

  useEffect(() => {
    if (!spreadsheet) return;
    refreshStyle();
    return spreadsheet.onSelectionChange(refreshStyle);
  }, [spreadsheet, refreshStyle]);

  const handleToggle = useCallback(
    (prop: "b" | "i" | "u" | "st") => {
      spreadsheet?.toggleStyle(prop);
    },
    [spreadsheet],
  );

  const handleAlign = useCallback(
    (align: "left" | "center" | "right") => {
      spreadsheet?.applyStyle({ al: align });
    },
    [spreadsheet],
  );

  const handleVerticalAlign = useCallback(
    (va: VerticalAlign) => {
      spreadsheet?.applyStyle({ va });
    },
    [spreadsheet],
  );

  const handleTextColor = useCallback(
    (color: string) => {
      spreadsheet?.applyStyle({ tc: color });
      setTextColorOpen(false);
    },
    [spreadsheet],
  );

  const handleResetTextColor = useCallback(() => {
    spreadsheet?.applyStyle({ tc: "" });
    setTextColorOpen(false);
  }, [spreadsheet]);

  const handleBgColor = useCallback(
    (color: string) => {
      spreadsheet?.applyStyle({ bg: color });
      setBgColorOpen(false);
    },
    [spreadsheet],
  );

  const handleResetBgColor = useCallback(() => {
    spreadsheet?.applyStyle({ bg: "" });
    setBgColorOpen(false);
  }, [spreadsheet]);

  const handleUndo = useCallback(() => {
    spreadsheet?.undo();
  }, [spreadsheet]);

  const handleRedo = useCallback(() => {
    spreadsheet?.redo();
  }, [spreadsheet]);

  const handleToggleFunctionBrowser = useCallback(() => {
    spreadsheet?.toggleFunctionBrowser();
  }, [spreadsheet]);

  const handleInsertChart = useCallback(() => {
    onInsertChart?.();
  }, [onInsertChart]);

  const handleOpenConditionalFormat = useCallback(() => {
    onOpenConditionalFormat?.();
  }, [onOpenConditionalFormat]);

  const handleTogglePaintFormat = useCallback(() => {
    onTogglePaintFormat?.();
  }, [onTogglePaintFormat]);

  const handleNumberFormat = useCallback(
    (id: NumberFormatPresetId) => {
      const preset = presetById.get(id);
      if (preset) spreadsheet?.applyStyle({ ...preset.style });
    },
    [presetById, spreadsheet],
  );

  const handleIncreaseDecimals = useCallback(() => {
    spreadsheet?.increaseDecimals();
  }, [spreadsheet]);

  const handleDecreaseDecimals = useCallback(() => {
    spreadsheet?.decreaseDecimals();
  }, [spreadsheet]);

  const handleToggleMerge = useCallback(() => {
    spreadsheet?.toggleMergeCells();
  }, [spreadsheet]);

  const handleToggleFilter = useCallback(async () => {
    if (!spreadsheet) return;
    if (spreadsheet.hasFilter()) {
      await spreadsheet.clearFilter();
    } else {
      await spreadsheet.createFilterFromSelection();
    }
    await refreshStyle();
  }, [refreshStyle, spreadsheet]);

  const handleBorders = useCallback(
    (preset: BorderPreset) => {
      spreadsheet?.applyBorders(preset);
    },
    [spreadsheet],
  );

  const currentAlign = effectiveAlign;
  const CurrentAlignIcon = ALIGN_ICONS[currentAlign];
  const currentVAlign = style?.va || "top";
  const CurrentVAlignIcon = VALIGN_ICONS[currentVAlign];

  const toolbar = (
    <Toolbar className={isMobile ? "min-w-0 flex-1 border-b-0" : undefined}>
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onInsertImage?.(file);
          e.target.value = "";
        }}
      />
      {/* Undo / Redo */}
      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton onClick={handleUndo} aria-label={t.undo}>
            <IconArrowBackUp size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>{t.undoTip(modKey)}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton onClick={handleRedo} aria-label={t.redo}>
            <IconArrowForwardUp size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>
          {t.redoTip(`${modKey}+${isMac ? "⇧Z" : "Y"}`)}
        </TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton
            className={paintFormatActive ? "bg-muted" : ""}
            onClick={handleTogglePaintFormat}
            aria-label={paintFormatActive ? t.cancelPaintFormat : t.paintFormat}
          >
            <IconPaint size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>
          {paintFormatActive ? t.cancelPaintFormat : t.paintFormat}
        </TooltipContent>
      </Tooltip>

      {/* View zone: how the grid is shown, ahead of what it holds. A phone
          shows it too, where a pinch is otherwise the only way to read or
          reset the level, but last in the strip (below) so it never pushes
          Bold and Italic off screen. */}
      {zoomController && !isMobile && (
        <>
          <ToolbarSeparator />
          <ZoomControl controller={zoomController} />
        </>
      )}

      <ToolbarSeparator />

      {!isMobile && (
        <>
          {/* Currency shortcut */}
          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                onClick={() => handleNumberFormat("currency")}
                aria-label={currencyLabel}
              >
                <CurrencyIcon size={16} />
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>{currencyLabel}</TooltipContent>
          </Tooltip>

          {/* Percent shortcut */}
          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                onClick={() => handleNumberFormat("percent")}
                aria-label={t.formatAsPercent}
              >
                <IconPercentage size={16} />
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>{t.formatAsPercent}</TooltipContent>
          </Tooltip>

          {/* Decrease decimals */}
          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                onClick={handleDecreaseDecimals}
                aria-label={t.decreaseDecimalPlaces}
              >
                <IconDecimal size={16} />
                <span className="absolute mt-3.5 ml-3 text-2xs font-bold leading-none">
                  -
                </span>
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>{t.decreaseDecimalPlaces}</TooltipContent>
          </Tooltip>

          {/* Increase decimals */}
          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                onClick={handleIncreaseDecimals}
                aria-label={t.increaseDecimalPlaces}
              >
                <IconDecimal size={16} />
                <span className="absolute mt-3.5 ml-3 text-2xs font-bold leading-none">
                  +
                </span>
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>{t.increaseDecimalPlaces}</TooltipContent>
          </Tooltip>

          {/* More Format Dropdown */}
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <ToolbarButton variant="menu" aria-label={t.moreFormats}>
                    <IconNumber123 size={16} />
                    <IconChevronDown size={12} className="ml-0.5 opacity-50" />
                  </ToolbarButton>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{t.moreFormats}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent className="min-w-64">
              {FORMAT_GROUPS.map((group, index) => {
                const items = group.flatMap((id) => {
                  const preset = presetById.get(id);
                  return preset ? [preset] : [];
                });
                return (
                  <Fragment key={group[0]}>
                    {index > 0 && <DropdownMenuSeparator />}
                    <DropdownMenuGroup>
                      {items.map((preset) => (
                        <DropdownMenuCheckboxItem
                          key={preset.id}
                          checked={activePreset === preset.id}
                          onClick={() => handleNumberFormat(preset.id)}
                        >
                          {preset.label}
                          {preset.preview && (
                            <DropdownMenuShortcut className="tracking-normal tabular-nums">
                              {preset.preview}
                            </DropdownMenuShortcut>
                          )}
                        </DropdownMenuCheckboxItem>
                      ))}
                    </DropdownMenuGroup>
                  </Fragment>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>

          <ToolbarSeparator />
        </>
      )}

      {/* Text Style */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={style?.b || false}
            onPressedChange={() => handleToggle("b")}
            className="h-7 w-7 cursor-pointer"
            aria-label={t.bold}
          >
            <IconBold size={16} />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>{t.withShortcut(t.bold, `${modKey}+B`)}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            size="sm"
            pressed={style?.i || false}
            onPressedChange={() => handleToggle("i")}
            className="h-7 w-7 cursor-pointer"
            aria-label={t.italic}
          >
            <IconItalic size={16} />
          </Toggle>
        </TooltipTrigger>
        <TooltipContent>{t.withShortcut(t.italic, `${modKey}+I`)}</TooltipContent>
      </Tooltip>

      {!isMobile && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              pressed={style?.u || false}
              onPressedChange={() => handleToggle("u")}
              className="h-7 w-7 cursor-pointer"
              aria-label={t.underline}
            >
              <IconUnderline size={16} />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>
            {t.withShortcut(t.underline, `${modKey}+U`)}
          </TooltipContent>
        </Tooltip>
      )}

      {!isMobile && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              pressed={style?.st || false}
              onPressedChange={() => handleToggle("st")}
              className="h-7 w-7 cursor-pointer"
              aria-label={t.strikethrough}
            >
              <IconStrikethrough size={16} />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>
            {t.withShortcut(t.strikethrough, `${modKey}+Shift+S`)}
          </TooltipContent>
        </Tooltip>
      )}

      {/* Text Color */}
      <Popover modal open={textColorOpen} onOpenChange={setTextColorOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <ColorSwatchButton
                icon={<IconTypography size={14} />}
                color={style?.tc || "var(--foreground)"}
                label={t.textColor}
              />
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{t.textColor}</TooltipContent>
        </Tooltip>
        <PopoverContent align="start" className="w-auto p-2">
          <ColorPickerGrid
            colors={TEXT_COLORS}
            colorKind={t.textColorKind}
            onSelect={handleTextColor}
            onReset={handleResetTextColor}
          />
        </PopoverContent>
      </Popover>

      <ToolbarSeparator />

      {/* Background Color */}
      <Popover modal open={bgColorOpen} onOpenChange={setBgColorOpen}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <ColorSwatchButton
                icon={<IconDropletHalf2Filled size={14} />}
                color={style?.bg || "var(--background)"}
                label={t.fillColor}
              />
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{t.fillColor}</TooltipContent>
        </Tooltip>
        <PopoverContent align="start" className="w-auto p-2">
          <ColorPickerGrid
            colors={BG_COLORS}
            colorKind={t.fillColorKind}
            onSelect={handleBgColor}
            onReset={handleResetBgColor}
            noneLabel={t.none}
          />
        </PopoverContent>
      </Popover>

      {/* Borders */}
      {!isMobile && (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <ToolbarButton variant="menu" aria-label={t.cellBorders}>
                  <IconBorderAll size={14} />
                  <IconChevronDown size={12} className="ml-0.5 opacity-50" />
                </ToolbarButton>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{t.cellBorders}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent>
            <DropdownMenuItem onClick={() => handleBorders("all")}>
              <IconBorderAll size={14} className="mr-2" />
              {t.borders.all}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("outer")}>
              <IconBorderOuter size={14} className="mr-2" />
              {t.borders.outer}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("inner")}>
              <IconBorderInner size={14} className="mr-2" />
              {t.borders.inner}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => handleBorders("top")}>
              <IconBorderTop size={14} className="mr-2" />
              {t.borders.top}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("bottom")}>
              <IconBorderBottom size={14} className="mr-2" />
              {t.borders.bottom}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("left")}>
              <IconBorderLeft size={14} className="mr-2" />
              {t.borders.left}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("right")}>
              <IconBorderRight size={14} className="mr-2" />
              {t.borders.right}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => handleBorders("clear")}>
              <IconBorderNone size={14} className="mr-2" />
              {t.borders.clear}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <Tooltip>
        <TooltipTrigger asChild>
          <ToolbarButton
            className={selectionMerged ? "bg-muted" : ""}
            onClick={handleToggleMerge}
            disabled={isPivotTab || (!selectionMerged && !canMerge)}
            aria-label={selectionMerged ? t.unmergeCells : t.mergeCells}
          >
            <IconTableAlias size={16} />
          </ToolbarButton>
        </TooltipTrigger>
        <TooltipContent>
          {selectionMerged
            ? t.unmergeCells
            : t.withShortcut(t.mergeCells, `${modKey}+Shift+M`)}
        </TooltipContent>
      </Tooltip>

      {!isMobile && (
        <>
          <ToolbarSeparator />

          {/* Horizontal Alignment Dropdown */}
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <ToolbarButton variant="menu" aria-label={t.horizontalAlign}>
                    <CurrentAlignIcon size={16} />
                    <IconChevronDown size={12} className="ml-0.5 opacity-50" />
                  </ToolbarButton>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{t.horizontalAlign}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent>
              <DropdownMenuCheckboxItem
                checked={currentAlign === "left"}
                onClick={() => handleAlign("left")}
              >
                <IconAlignLeft size={16} className="mr-2" />
                {t.align.left}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={currentAlign === "center"}
                onClick={() => handleAlign("center")}
              >
                <IconAlignCenter size={16} className="mr-2" />
                {t.align.center}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={currentAlign === "right"}
                onClick={() => handleAlign("right")}
              >
                <IconAlignRight size={16} className="mr-2" />
                {t.align.right}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Vertical Alignment Dropdown */}
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <ToolbarButton variant="menu" aria-label={t.verticalAlign}>
                    <CurrentVAlignIcon size={16} />
                    <IconChevronDown size={12} className="ml-0.5 opacity-50" />
                  </ToolbarButton>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{t.verticalAlign}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent>
              <DropdownMenuCheckboxItem
                checked={currentVAlign === "top"}
                onClick={() => handleVerticalAlign("top")}
              >
                <IconAlignBoxTopCenter size={16} className="mr-2" />
                {t.align.top}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={currentVAlign === "middle"}
                onClick={() => handleVerticalAlign("middle")}
              >
                <IconAlignBoxCenterMiddle size={16} className="mr-2" />
                {t.align.middle}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={currentVAlign === "bottom"}
                onClick={() => handleVerticalAlign("bottom")}
              >
                <IconAlignBoxBottomCenter size={16} className="mr-2" />
                {t.align.bottom}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <ToolbarSeparator />

          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                onClick={handleToggleFunctionBrowser}
                aria-label={t.functions}
              >
                <IconMathFunction size={16} className="mr-2" />
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>{t.functions}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                className={hasFilter ? "bg-muted" : ""}
                onClick={() => {
                  void handleToggleFilter();
                }}
                aria-label={hasFilter ? t.clearFilter : t.createFilter}
              >
                <IconFilter size={16} />
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>
              {hasFilter ? t.clearFilter : t.createFilterFromSelection}
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                onClick={handleInsertChart}
                aria-label={t.insertChart}
              >
                <IconChartBar size={16} />
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>{t.insertChart}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                onClick={() => imageInputRef.current?.click()}
                aria-label={t.insertImage}
              >
                <IconPhoto size={16} />
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>{t.insertImage}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                className={dataValidationActive ? "bg-muted" : ""}
                onClick={onOpenDataValidation}
                aria-pressed={dataValidationActive}
                aria-label={t.dataValidation}
              >
                <IconListCheck size={16} />
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>{t.dataValidation}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <ToolbarButton
                onClick={handleOpenConditionalFormat}
                aria-label={t.conditionalFormatting}
              >
                <IconPalette size={16} />
              </ToolbarButton>
            </TooltipTrigger>
            <TooltipContent>{t.conditionalFormatting}</TooltipContent>
          </Tooltip>
        </>
      )}

      {isMobile && zoomController && (
        <>
          <ToolbarSeparator />
          <ZoomControl controller={zoomController} />
        </>
      )}
    </Toolbar>
  );

  if (!isMobile) return toolbar;

  // On a phone the strip scrolls (507px of content in a 393px row), and
  // ⋮ is the only mobile entry to number formats, borders, alignment,
  // validation, conditional formatting and charts — so it is pinned
  // outside the scroller rather than being the last thing in it, where
  // it started 60px past the right edge.
  //
  // No rule of its own between the strip and ⋮: the strip's faded edge
  // already marks where it ends, and a full-height border there stood a
  // few pixels from the strip's own 20px separator after the text color,
  // which read as a double rule at rest.
  return (
    <div className="flex items-center border-b bg-background">
      {toolbar}
      <div className="flex shrink-0 items-center px-1 pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ToolbarButton aria-label={t.moreFormattingOptions}>
              <IconDotsVertical size={16} />
            </ToolbarButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" collisionPadding={8}>
            <DropdownMenuLabel>{t.format}</DropdownMenuLabel>
            <DropdownMenuItem onClick={() => handleNumberFormat("currency")}>
              <CurrencyIcon size={16} className="mr-2" />
              {currencyLabel}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleNumberFormat("percent")}>
              <IconPercentage size={16} className="mr-2" />
              {t.percent}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleDecreaseDecimals}>
              <IconDecimal size={16} className="mr-2" />
              {t.decreaseDecimals}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleIncreaseDecimals}>
              <IconDecimal size={16} className="mr-2" />
              {t.increaseDecimals}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => handleNumberFormat("plain")}>
              <IconAbc size={16} className="mr-2" />
              {t.plainText}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleNumberFormat("number")}>
              <IconHash size={16} className="mr-2" />
              {t.numberPreview(presetById.get("number")?.preview ?? "")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleNumberFormat("date")}>
              <IconCalendar size={16} className="mr-2" />
              {t.datePreview(presetById.get("date")?.preview ?? "")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                void handleToggleFilter();
              }}
            >
              <IconFilter size={16} className="mr-2" />
              {hasFilter ? t.clearFilter : t.createFilter}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t.alignLabel}</DropdownMenuLabel>
            <DropdownMenuItem onClick={() => handleAlign("left")}>
              <IconAlignLeft size={16} className="mr-2" />
              {t.align.left}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleAlign("center")}>
              <IconAlignCenter size={16} className="mr-2" />
              {t.align.center}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleAlign("right")}>
              <IconAlignRight size={16} className="mr-2" />
              {t.align.right}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleVerticalAlign("top")}>
              <IconAlignBoxTopCenter size={16} className="mr-2" />
              {t.align.top}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleVerticalAlign("middle")}>
              <IconAlignBoxCenterMiddle size={16} className="mr-2" />
              {t.align.middle}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleVerticalAlign("bottom")}>
              <IconAlignBoxBottomCenter size={16} className="mr-2" />
              {t.align.bottom}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t.bordersLabel}</DropdownMenuLabel>
            <DropdownMenuItem onClick={() => handleBorders("all")}>
              <IconBorderAll size={14} className="mr-2" />
              {t.borders.all}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("outer")}>
              <IconBorderOuter size={14} className="mr-2" />
              {t.borders.outer}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("inner")}>
              <IconBorderInner size={14} className="mr-2" />
              {t.borders.inner}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("top")}>
              <IconBorderTop size={14} className="mr-2" />
              {t.borders.top}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("bottom")}>
              <IconBorderBottom size={14} className="mr-2" />
              {t.borders.bottom}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("left")}>
              <IconBorderLeft size={14} className="mr-2" />
              {t.borders.left}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("right")}>
              <IconBorderRight size={14} className="mr-2" />
              {t.borders.right}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleBorders("clear")}>
              <IconBorderNone size={14} className="mr-2" />
              {t.borders.clear}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => handleToggle("u")}>
              <IconUnderline size={16} className="mr-2" />
              {t.underline}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => handleToggle("st")}>
              <IconStrikethrough size={16} className="mr-2" />
              {t.strikethrough}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleToggleFunctionBrowser}>
              <IconMathFunction size={16} className="mr-2" />
              {t.functions}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleInsertChart}>
              <IconChartBar size={16} className="mr-2" />
              {t.insertChart}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => imageInputRef.current?.click()}>
              <IconPhoto size={16} className="mr-2" />
              {t.insertImage}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onOpenDataValidation}>
              <IconListCheck size={16} className="mr-2" />
              {t.dataValidation}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleTogglePaintFormat}>
              <IconPaint size={16} className="mr-2" />
              {paintFormatActive ? t.cancelPaintFormat : t.paintFormat}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleOpenConditionalFormat}>
              <IconPalette size={16} className="mr-2" />
              {t.conditionalFormatting}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
