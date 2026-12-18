import { IconDeviceDesktop, IconDeviceMobile, IconPalette, IconX } from "@tabler/icons-react";
import type { FormDefinition } from "@wafflebase/core/forms";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { FormRenderer } from "./renderer/form-renderer";
import { formsMessages } from "./messages";

export type PreviewDevice = "phone" | "desktop";

type FormPreviewProps = {
  definition: FormDefinition;
  activeQuestionId: string | null;
  device: PreviewDevice;
  onDeviceChange: (device: PreviewDevice) => void;
  workspaceName?: string;
  /** Docked pane: the Theme button swaps the inspector for the theme panel. */
  themeOpen?: boolean;
  onThemeToggle?: () => void;
  /** Overlay form (narrow viewports): a close button instead of Theme. */
  onClose?: () => void;
  /** Leaves room on the right for a host's own close button (the sheet's). */
  headerInset?: boolean;
  className?: string;
};

/**
 * The respondent page as it will look, with the form's theme. The theme
 * colors live only inside the frame; the pane around it is editor chrome.
 */
export function FormPreview({
  definition,
  activeQuestionId,
  device,
  onDeviceChange,
  workspaceName,
  themeOpen,
  onThemeToggle,
  onClose,
  headerInset = false,
  className,
}: FormPreviewProps) {
  const t = formsMessages().preview;
  return (
    <section
      aria-label={t.label}
      className={cn("flex min-h-0 flex-col items-center bg-muted/60", className)}
    >
      <div className={cn("flex h-12 w-full shrink-0 items-center gap-2 px-4", headerInset && "pr-12")}>
        <span className="text-xs font-medium text-muted-foreground">
          {t.label} · {device === "phone" ? t.phone : t.desktop}
        </span>
        <div
          role="group"
          aria-label={t.device}
          className="ml-auto flex rounded-md border bg-background p-0.5"
        >
          <Toggle
            size="sm"
            pressed={device === "phone"}
            onPressedChange={() => onDeviceChange("phone")}
            aria-label={t.phone}
            className="h-7 px-2"
          >
            <IconDeviceMobile aria-hidden />
          </Toggle>
          <Toggle
            size="sm"
            pressed={device === "desktop"}
            onPressedChange={() => onDeviceChange("desktop")}
            aria-label={t.desktop}
            className="h-7 px-2"
          >
            <IconDeviceDesktop aria-hidden />
          </Toggle>
        </div>
        {onThemeToggle && (
          <Toggle
            size="sm"
            pressed={!!themeOpen}
            onPressedChange={onThemeToggle}
            className="h-8 px-2"
          >
            <IconPalette aria-hidden />
            {t.theme}
          </Toggle>
        )}
        {onClose && (
          <Button variant="ghost" size="icon" className="size-8" aria-label={t.close} onClick={onClose}>
            <IconX size={16} aria-hidden />
          </Button>
        )}
      </div>
      <div className="flex min-h-0 w-full flex-1 justify-center overflow-hidden px-4 pb-4">
        <div
          className={cn(
            "flex min-h-0 flex-col overflow-hidden border bg-background",
            device === "phone"
              ? "h-full max-h-[740px] w-full max-w-[360px] rounded-[24px]"
              : "h-full w-full rounded-lg",
          )}
        >
          <div className="min-h-0 flex-1 overflow-y-auto">
            <FormRenderer
              definition={definition}
              mode="preview"
              workspaceName={workspaceName}
              activeQuestionId={activeQuestionId}
              device={device}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
