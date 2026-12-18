import { useId, useRef, useState } from "react";
import { IconArrowLeft, IconCheck, IconPhoto, IconUpload } from "@tabler/icons-react";
import { toast } from "sonner";
import {
  FORM_ACCENTS,
  FORM_THEME_PRESETS,
  FORM_THEME_PRESET_IDS,
  resolveFormTheme,
  type FormFontPairing,
  type FormTheme,
} from "@wafflebase/core/forms";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { toggleVariants } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isAuthExpiredError } from "@/api/auth";
import { postSharedImage } from "@/api/images";
import { resolveImageUrl } from "@/app/spreadsheet/image-upload";
import type { FormStore } from "./form-store";
import { formsMessages } from "./messages";

const LABEL = "mb-2 block text-xs font-medium text-muted-foreground";
const FONT_PAIRINGS: readonly FormFontPairing[] = ["sans", "serif-title", "serif"];
/** The accent radio's value for "use the preset's accent" (no override). */
const PRESET_ACCENT = "preset";

type AccentName = keyof ReturnType<typeof formsMessages>["theme"]["accentNames"];
/** A name per `FORM_ACCENTS` entry, for labels and tooltips; hex means nothing to people. */
const ACCENT_NAMES: Record<string, AccentName> = {
  "#9E5614": "syrup",
  "#2F5D8A": "denim",
  "#4A6830": "leaf",
  "#A63B40": "berry",
  "#1F6F6B": "teal",
  "#27272A": "charcoal",
};

function accentName(hex: string): string {
  const key = ACCENT_NAMES[hex.toUpperCase()];
  return key ? formsMessages().theme.accentNames[key] : hex;
}

type FormThemePanelProps = {
  theme: FormTheme;
  store: FormStore;
  workspaceId?: string;
  readOnly?: boolean;
  /** Returns the center pane to the selected item (or the phone's outline). */
  onClose?: () => void;
};

/**
 * Presets plus the overrides the contract allows (header image, accent from
 * the contrast-checked list, font pairing, background). The swatches show
 * form-theme colors as content; the panel itself stays editor chrome.
 *
 * Every override sits in plain view under one "Customize" heading below the
 * presets, with no disclosure: the panel is short, and a fold that hid only
 * some overrides made the others look like part of the preset.
 */
export function FormThemePanel({ theme, store, workspaceId, readOnly, onClose }: FormThemePanelProps) {
  const t = formsMessages().theme;
  const resolved = resolveFormTheme(theme);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const fontsId = useId();
  const customizeId = useId();
  const presetsId = useId();
  const accentId = useId();
  const backgroundId = useId();

  const handleFile = async (file: File | undefined) => {
    if (!file || !workspaceId) return;
    setUploading(true);
    try {
      // The public image route, not the workspace one: anonymous respondents
      // to a `link` form have no session to read a workspace image with.
      const { id } = await postSharedImage(file, file.name);
      store.setTheme({ headerImage: `/images/${encodeURIComponent(id)}` });
    } catch (err) {
      if (!isAuthExpiredError(err)) {
        console.error("Form header image upload failed", err);
        toast.error(t.uploadFailed);
      }
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-6 py-8 md:px-12">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold">{t.title}</h2>
        {onClose && (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={onClose}>
            <IconArrowLeft aria-hidden />
            {formsMessages().preview.closeTheme}
          </Button>
        )}
      </div>

      {/* Preset, accent and background are each one choice of several: radio
          groups (one tab stop, arrow keys move and pick), not toggles. */}
      <div>
        <span id={presetsId} className={LABEL}>
          {t.presets}
        </span>
        <RadioGroupPrimitive.Root
          aria-labelledby={presetsId}
          value={resolved.preset}
          disabled={readOnly}
          onValueChange={(id) => store.applyPreset(id as (typeof FORM_THEME_PRESET_IDS)[number])}
          className="grid grid-cols-3 gap-3"
        >
          {FORM_THEME_PRESET_IDS.map((id) => {
            const preset = FORM_THEME_PRESETS[id];
            const selected = resolved.preset === id;
            return (
              <RadioGroupPrimitive.Item
                key={id}
                value={id}
                className={cn(
                  "group flex flex-col overflow-hidden rounded-lg border text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  selected ? "border-ring bg-selected" : "hover:bg-muted",
                )}
              >
                <span
                  className="flex h-10 items-end px-2 pb-1"
                  style={{ backgroundColor: preset.header }}
                >
                  <span className="h-1.5 w-8 rounded-full" style={{ backgroundColor: preset.onHeader, opacity: 0.85 }} />
                </span>
                <span className="flex h-6 items-center gap-1.5 px-2" style={{ backgroundColor: preset.tinted }}>
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: preset.accent }} />
                </span>
                <span
                  className={cn(
                    "flex items-center gap-1 px-2 py-1.5 text-xs font-medium",
                    selected && "text-selected-foreground",
                  )}
                >
                  {t.presetNames[id]}
                  {selected && <IconCheck size={14} className="ml-auto" aria-hidden />}
                </span>
              </RadioGroupPrimitive.Item>
            );
          })}
        </RadioGroupPrimitive.Root>
      </div>
      <section aria-labelledby={customizeId} className="flex flex-col gap-6 border-t pt-6">
        <h3 id={customizeId} className="text-sm font-semibold">
          {t.customize}
        </h3>
        <div>
          <span className={LABEL}>{t.headerImage}</span>
          {theme.headerImage ? (
            <div className="flex items-center gap-3">
              <img
                src={resolveImageUrl(theme.headerImage)}
                alt=""
                className="h-16 w-40 rounded-md border object-cover"
              />
              {!readOnly && (
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={uploading} onClick={() => fileRef.current?.click()}>
                    {uploading ? t.uploading : t.replaceImage}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => store.setTheme({ headerImage: null })}>
                    {t.removeImage}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={readOnly || uploading || !workspaceId}
              onClick={() => fileRef.current?.click()}
            >
              {uploading ? <IconPhoto aria-hidden /> : <IconUpload aria-hidden />}
              {uploading ? t.uploading : t.uploadImage}
            </Button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            className="hidden"
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
        </div>

        <div>
          <span id={accentId} className={LABEL}>
            {t.accent}
          </span>
          <RadioGroupPrimitive.Root
            aria-labelledby={accentId}
            value={theme.accent ? theme.accent.toUpperCase() : PRESET_ACCENT}
            disabled={readOnly}
            onValueChange={(v) => store.setTheme({ accent: v === PRESET_ACCENT ? null : v })}
            className="flex flex-wrap items-center gap-2"
          >
            <RadioGroupPrimitive.Item
              value={PRESET_ACCENT}
              className={cn(
                "h-8 rounded-md border px-2.5 text-xs font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                !theme.accent ? "border-ring bg-selected text-selected-foreground" : "hover:bg-muted",
              )}
            >
              {t.accentDefault}
            </RadioGroupPrimitive.Item>
            {FORM_ACCENTS.map((hex) => {
              const selected = theme.accent?.toUpperCase() === hex;
              const name = accentName(hex);
              return (
                <Tooltip key={hex}>
                  <TooltipTrigger asChild>
                    <RadioGroupPrimitive.Item
                      value={hex}
                      aria-label={t.accentSwatch(name)}
                      className={cn(
                        "grid size-8 place-items-center rounded-full outline-none ring-offset-2 ring-offset-background focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        selected && "ring-2 ring-ring",
                      )}
                      style={{ backgroundColor: hex }}
                    >
                      {selected && <IconCheck size={14} color="#FFFFFF" aria-hidden />}
                    </RadioGroupPrimitive.Item>
                  </TooltipTrigger>
                  <TooltipContent>{name}</TooltipContent>
                </Tooltip>
              );
            })}
          </RadioGroupPrimitive.Root>
        </div>

        {/* Fonts gets the full row: beside Background, "Serif title, sans
            body" truncates in a half-width trigger. */}
        <div className="flex flex-col gap-6">
          <div className="w-full sm:w-72">
            <label htmlFor={fontsId} className={LABEL}>
              {t.fonts}
            </label>
            <Select
              value={resolved.fonts}
              disabled={readOnly}
              onValueChange={(v) => store.setTheme({ fonts: v as FormFontPairing })}
            >
              <SelectTrigger id={fontsId} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FONT_PAIRINGS.map((f) => (
                  <SelectItem key={f} value={f}>
                    {t.fontNames[f]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <span id={backgroundId} className={LABEL}>
              {t.background}
            </span>
            <RadioGroupPrimitive.Root
              aria-labelledby={backgroundId}
              value={theme.background === "tinted" ? "tinted" : "plain"}
              disabled={readOnly}
              onValueChange={(v) => store.setTheme({ background: v === "tinted" ? "tinted" : null })}
              className="flex gap-1"
            >
              {(
                [
                  ["plain", t.backgroundPlain],
                  ["tinted", t.backgroundTinted],
                ] as const
              ).map(([value, label]) => (
                <RadioGroupPrimitive.Item key={value} value={value} className={cn(
                    toggleVariants({ variant: "outline" }),
                    "data-[state=checked]:bg-selected data-[state=checked]:text-selected-foreground",
                  )}>
                  {label}
                </RadioGroupPrimitive.Item>
              ))}
            </RadioGroupPrimitive.Root>
          </div>
        </div>
      </section>

      <p className="text-xs text-muted-foreground">{t.liveNote}</p>
    </div>
  );
}
