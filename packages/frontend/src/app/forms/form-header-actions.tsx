import { IconEye, IconLink, IconLoader2, IconPalette } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHeaderPlacement } from "@/components/header-placement";
import { formsMessages } from "./messages";

type FormHeaderActionsProps = {
  published: boolean;
  /** The live definition differs from the published one. */
  draft: boolean;
  publishing: boolean;
  canPublish: boolean;
  onPublish: () => void;
  onPreview: () => void;
  onCopyLink: () => void;
  /**
   * Opens the theme panel. Passed only while the docked preview (which has
   * its own Theme toggle) is off screen: below 1280px and on phones.
   */
  onTheme?: () => void;
};

/**
 * The form's own header controls in the `primary` slot: Preview (ghost),
 * the "Draft changes" marker, copy-link once published, and Publish, the one
 * primary button. On a phone only Publish stays in the row; Preview and copy
 * link move to the header's More menu.
 */
export function FormHeaderActions({
  published,
  draft,
  publishing,
  canPublish,
  onPublish,
  onPreview,
  onCopyLink,
  onTheme,
}: FormHeaderActionsProps) {
  const placement = useHeaderPlacement();
  const t = formsMessages().header;

  const publishButton = (
    <Button
      size="sm"
      onClick={onPublish}
      disabled={!canPublish || publishing}
      aria-busy={publishing || undefined}
    >
      {publishing && <IconLoader2 className="animate-spin" aria-hidden />}
      {publishing ? t.publishing : t.publish}
    </Button>
  );

  if (placement === "menu") {
    return (
      <>
        <DropdownMenuItem className="cursor-pointer" onSelect={onPreview}>
          <IconEye aria-hidden />
          {t.preview}
        </DropdownMenuItem>
        {onTheme && (
          <DropdownMenuItem className="cursor-pointer" onSelect={onTheme}>
            <IconPalette aria-hidden />
            {formsMessages().preview.theme}
          </DropdownMenuItem>
        )}
        {published && (
          <DropdownMenuItem className="cursor-pointer" onSelect={onCopyLink}>
            <IconLink aria-hidden />
            {t.copyLink}
          </DropdownMenuItem>
        )}
      </>
    );
  }

  if (placement === "compact") return publishButton;

  return (
    <div className="flex items-center gap-1">
      {/* Labels give way to icons below 1280px so the document title keeps
          its room; the accessible name stays the label. */}
      <Button variant="ghost" size="sm" onClick={onPreview} aria-label={t.preview} title={t.preview}>
        <IconEye aria-hidden />
        <span className="hidden xl:inline">{t.preview}</span>
      </Button>
      {onTheme && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onTheme}
          aria-label={formsMessages().preview.theme}
          title={formsMessages().preview.theme}
        >
          <IconPalette aria-hidden />
          <span className="hidden xl:inline">{formsMessages().preview.theme}</span>
        </Button>
      )}
      {published && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8" aria-label={t.copyLink} onClick={onCopyLink}>
              <IconLink size={16} aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t.copyLink}</TooltipContent>
        </Tooltip>
      )}
      {draft && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              className="ml-1 rounded-sm px-1.5 text-xs text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {t.draftChanges}
            </span>
          </TooltipTrigger>
          <TooltipContent>{t.draftChangesHint}</TooltipContent>
        </Tooltip>
      )}
      <span className="ml-1">{publishButton}</span>
    </div>
  );
}
