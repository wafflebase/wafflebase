import { useId, type ReactNode } from "react";
import {
  IconCheck,
  IconEye,
  IconLoader2,
  IconPalette,
  IconSend,
  IconUserPlus,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHeaderPlacement } from "@/components/header-placement";
import { cn } from "@/lib/utils";
import { formsMessages } from "./messages";
import { formPublishMessages } from "./publish.messages";
import { SendFormPanel, type SendFormInfo } from "./send-form-popover";

/** Where the form stands against its publication. */
export type PublishState = "unpublished" | "changes" | "published";

type FormHeaderActionsProps = {
  publishState: PublishState;
  publishing: boolean;
  canPublish: boolean;
  onPublish: () => void;
  onPreview: () => void;
  /** What the Send popover shows; null until the form is published. */
  sendInfo: SendFormInfo | null;
  sendOpen: boolean;
  onSendOpenChange: (open: boolean) => void;
  onCopyLink: () => void;
  /** Opens the collaborator dialog from the phone's More menu. */
  onAddEditors?: () => void;
  /**
   * Opens the theme panel. Passed only while the docked preview (which has
   * its own Theme toggle) is off screen.
   */
  onTheme?: () => void;
};

/**
 * The form's own header controls in the `primary` slot: Preview and Theme
 * (ghost), Send once published, and the publish control, which names where
 * the form stands — Publish, Publish changes, or a quiet Published. One of
 * them is primary at a time: Publish while there is something to publish,
 * else Send.
 *
 * On a phone only the publish control stays in the row; Preview, Theme,
 * Send and Add editors move to the header's More menu, and Send opens as a
 * bottom sheet rather than a popover.
 */
export function FormHeaderActions({
  publishState,
  publishing,
  canPublish,
  onPublish,
  onPreview,
  sendInfo,
  sendOpen,
  onSendOpenChange,
  onCopyLink,
  onAddEditors,
  onTheme,
}: FormHeaderActionsProps) {
  const placement = useHeaderPlacement();
  const header = formsMessages().header;
  const t = formPublishMessages();
  const titleId = useId();

  if (placement === "menu") {
    return (
      <>
        <DropdownMenuItem className="cursor-pointer" onSelect={onPreview}>
          <IconEye aria-hidden />
          {header.preview}
        </DropdownMenuItem>
        {onTheme && (
          <DropdownMenuItem className="cursor-pointer" onSelect={onTheme}>
            <IconPalette aria-hidden />
            {formsMessages().preview.theme}
          </DropdownMenuItem>
        )}
        {sendInfo && (
          <DropdownMenuItem className="cursor-pointer" onSelect={() => onSendOpenChange(true)}>
            <IconSend aria-hidden />
            {t.send}
          </DropdownMenuItem>
        )}
        {onAddEditors && (
          <DropdownMenuItem className="cursor-pointer" onSelect={onAddEditors}>
            <IconUserPlus aria-hidden />
            {t.addEditors}
          </DropdownMenuItem>
        )}
      </>
    );
  }

  const compact = placement === "compact";
  const panel = (renderTitle?: (text: string) => ReactNode) =>
    sendInfo && (
      <SendFormPanel
        info={sendInfo}
        onCopy={onCopyLink}
        titleId={titleId}
        renderTitle={renderTitle}
      />
    );

  const publishControl = (
    <PublishButton
      state={publishState}
      publishing={publishing}
      disabled={!canPublish}
      compact={compact}
      onPublish={onPublish}
    />
  );

  if (compact) {
    return (
      <>
        {publishControl}
        {sendInfo && (
          <Sheet open={sendOpen} onOpenChange={onSendOpenChange}>
            <SheetContent side="bottom" className="gap-0 rounded-t-xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {panel((text) => (
                <SheetTitle className="text-sm font-medium">{text}</SheetTitle>
              ))}
            </SheetContent>
          </Sheet>
        )}
      </>
    );
  }

  return (
    <div className="flex items-center gap-1">
      {/* Labels give way to icons below 1280px so the document title keeps
          its room; the accessible name stays the label. */}
      <Button variant="ghost" size="sm" onClick={onPreview} aria-label={header.preview} title={header.preview}>
        <IconEye aria-hidden />
        <span className="hidden xl:inline">{header.preview}</span>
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
      {sendInfo && (
        <Popover open={sendOpen} onOpenChange={onSendOpenChange}>
          <PopoverTrigger asChild>
            <Button
              variant={publishState === "published" ? "default" : "outline"}
              size="sm"
              className="ml-1"
            >
              <IconSend aria-hidden />
              {t.send}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            aria-labelledby={titleId}
            className="w-[22rem] max-w-[calc(100vw-2rem)]"
          >
            {panel()}
          </PopoverContent>
        </Popover>
      )}
      <span className="ml-1">{publishControl}</span>
    </div>
  );
}

/**
 * The state-aware publish control. Primary while there is something to
 * publish; once the live form matches the draft it turns quiet and inert
 * (`aria-disabled`, so it keeps focus and its tooltip says why).
 *
 * On a phone "Publish changes" shortens to Publish with a dot, and
 * Published to its check, so the title keeps its room.
 */
function PublishButton({
  state,
  publishing,
  disabled,
  compact,
  onPublish,
}: {
  state: PublishState;
  publishing: boolean;
  disabled: boolean;
  compact: boolean;
  onPublish: () => void;
}) {
  const t = formPublishMessages();
  const header = formsMessages().header;

  if (publishing) {
    return (
      <Button size="sm" disabled aria-busy>
        <IconLoader2 className="animate-spin" aria-hidden />
        {header.publishing}
      </Button>
    );
  }

  if (state === "published") {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size={compact ? "icon" : "sm"}
            aria-disabled
            aria-label={t.published}
            className={cn(
              "cursor-default bg-transparent text-muted-foreground shadow-none hover:bg-transparent hover:text-muted-foreground dark:bg-transparent dark:hover:bg-transparent",
              compact && "size-8 pointer-coarse:size-11",
            )}
            onClick={(event) => event.preventDefault()}
          >
            <IconCheck aria-hidden />
            {!compact && t.published}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t.publishedHint}</TooltipContent>
      </Tooltip>
    );
  }

  const changes = state === "changes";
  const button = (
    <Button
      size="sm"
      onClick={onPublish}
      disabled={disabled}
      aria-label={changes ? t.publishChanges : undefined}
      className="relative"
    >
      {changes && !compact ? t.publishChanges : t.publish}
      {changes && compact && (
        <span
          aria-hidden
          className="absolute -top-1 -right-1 size-3 rounded-full border-2 border-background bg-wb-butter"
        />
      )}
    </Button>
  );
  if (!changes) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{t.changesHint}</TooltipContent>
    </Tooltip>
  );
}
