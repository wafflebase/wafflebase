import { useId, type ReactNode } from "react";
import {
  IconArrowBackUp,
  IconChevronDown,
  IconEye,
  IconKeyboard,
  IconLoader2,
  IconPalette,
  IconRefresh,
  IconSend,
  IconUserPlus,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHeaderPlacement } from "@/components/header-placement";
import { cn } from "@/lib/utils";
import { formsMessages } from "./messages";
import { formPublishMessages } from "./publish.messages";
import { SendFormPanel, type SendFormInfo } from "./send-form-popover";
import { formShortcutsMessages } from "./form-shortcuts.messages";

/**
 * Wraps a menu row's action that opens a dialog or sheet so it runs once the
 * menu has closed. A Radix menu and a dialog opened from its row in the same
 * tick both lock `body`'s pointer events; the dialog then records the menu's
 * lock as the state to restore and leaves the page unclickable after it
 * closes (the Discard toast's Undo could not be pressed).
 */
function afterMenuCloses(action: () => void): () => void {
  return () => {
    window.setTimeout(action, 0);
  };
}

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
  /** Opens a closed live form again, from the Send popover's warning. */
  onReopen?: () => void;
  reopening?: boolean;
  /** Takes the author from Send's audience line to the Settings tab. */
  onChangeAudience?: () => void;
  /**
   * What changed since the last publish, for the Publish changes tooltip;
   * absent falls back to the generic hint.
   */
  changesSummary?: string | null;
  /** Opens the keyboard-shortcut sheet from the More options menu. */
  onShortcuts?: () => void;
  /**
   * Asks to throw the draft away for the published version; passed while
   * there are draft changes. The caller confirms first.
   */
  onDiscard?: () => void;
  /** Opens the collaborator dialog from the phone's More menu. */
  onAddEditors?: () => void;
  /**
   * Opens the theme panel. Passed only while the docked preview (which has
   * its own Theme toggle) is off screen.
   */
  onTheme?: () => void;
};

/**
 * The form's own header controls in the `primary` slot.
 *
 * Before the first publish: Preview, Theme and Publish. Once published, a
 * quiet status chip ("Published · Live" or "· Closed") sits first, beside
 * the save state, and Send is the one primary button; a small More options
 * menu after it holds Publish again and Keyboard shortcuts. With draft
 * changes the chip shrinks to "Closed" (only while closed), Publish changes
 * takes the primary role, Send turns outline, and the menu offers Discard
 * changes instead. While the form is closed Send is outline too: sending a
 * link to a closed form is not the next step, Reopen (inside Send) is.
 *
 * Preview always opens the in-app preview of the draft; the live page is
 * one step away in Send ("Open the form in a new tab").
 *
 * Unpublishing is deliberately absent: turning off Accepting responses
 * (Settings, or Reopen's inverse) closes the live form without losing its
 * link or answers, which is what authors reach for "unpublish" to do.
 *
 * On a phone one control stays in the row: Publish / Publish changes while
 * there is something to publish, else Send. The rest (Preview, Theme, Send
 * when it is not in the row, Add editors, the published state, Publish
 * again, Discard changes) moves to the header's More menu, and Send opens as
 * a bottom sheet rather than a popover.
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
  onReopen,
  reopening = false,
  onChangeAudience,
  changesSummary,
  onShortcuts,
  onDiscard,
  onAddEditors,
  onTheme,
}: FormHeaderActionsProps) {
  const placement = useHeaderPlacement();
  const header = formsMessages().header;
  const t = formPublishMessages();
  const titleId = useId();
  const published = publishState !== "unpublished" && !!sendInfo;
  const closed = !!sendInfo && !sendInfo.accepting;
  const inSync = publishState === "published";
  // Phone: Send takes the row once nothing waits to be published.
  const sendInRow = inSync && !publishing;
  // Send leads only while the live form matches the draft and takes answers.
  const sendPrimary = inSync && !closed;

  if (placement === "menu") {
    return (
      <>
        <DropdownMenuItem className="cursor-pointer" onSelect={afterMenuCloses(onPreview)}>
          <IconEye aria-hidden />
          {header.preview}
        </DropdownMenuItem>
        {onTheme && (
          <DropdownMenuItem className="cursor-pointer" onSelect={onTheme}>
            <IconPalette aria-hidden />
            {formsMessages().preview.theme}
          </DropdownMenuItem>
        )}
        {sendInfo && !sendInRow && (
          <DropdownMenuItem
            className="cursor-pointer"
            onSelect={afterMenuCloses(() => onSendOpenChange(true))}
          >
            <IconSend aria-hidden />
            {t.send}
          </DropdownMenuItem>
        )}
        {onAddEditors && (
          <DropdownMenuItem className="cursor-pointer" onSelect={afterMenuCloses(onAddEditors)}>
            <IconUserPlus aria-hidden />
            {t.addEditors}
          </DropdownMenuItem>
        )}
        {published && (
          <>
            <DropdownMenuSeparator />
            <PublishedStatus closed={closed} variant="menu" />
            <PublishMenuItems
              inSync={inSync}
              disabled={!canPublish || publishing}
              onPublish={onPublish}
              onDiscard={onDiscard}
            />
          </>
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
        onReopen={onReopen}
        reopening={reopening}
        onChangeAudience={onChangeAudience}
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
      changesSummary={changesSummary}
    />
  );

  if (compact) {
    return (
      <>
        {sendInfo && sendInRow ? (
          <Button
            size="sm"
            variant={sendPrimary ? "default" : "outline"}
            className="pointer-coarse:h-11"
            onClick={() => onSendOpenChange(true)}
            aria-haspopup="dialog"
          >
            <IconSend aria-hidden />
            {t.send}
          </Button>
        ) : (
          publishControl
        )}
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
      {published && (inSync || closed) && (
        <PublishedStatus closed={closed} variant={inSync ? "full" : "closed"} />
      )}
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
            <Button variant={sendPrimary ? "default" : "outline"} size="sm" className="ml-1">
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
      {(!inSync || publishing) && <span className="ml-1">{publishControl}</span>}
      {(published || onShortcuts) && (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-6 text-muted-foreground"
                  aria-label={t.moreMenu}
                >
                  <IconChevronDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{t.moreMenu}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="min-w-48">
            {published && (
              <PublishMenuItems
                inSync={inSync}
                disabled={!canPublish || publishing}
                onPublish={onPublish}
                onDiscard={onDiscard}
              />
            )}
            {onShortcuts && (
              <>
                {published && <DropdownMenuSeparator className="first:hidden" />}
                <DropdownMenuItem className="cursor-pointer" onSelect={afterMenuCloses(onShortcuts)}>
                  <IconKeyboard aria-hidden />
                  {formShortcutsMessages().menuItem}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/**
 * The publish menu's rows: Publish again while the live form matches the
 * draft, Discard changes while it does not.
 */
function PublishMenuItems({
  inSync,
  disabled,
  onPublish,
  onDiscard,
}: {
  inSync: boolean;
  disabled: boolean;
  onPublish: () => void;
  onDiscard?: () => void;
}) {
  const t = formPublishMessages();
  if (inSync) {
    return (
      <DropdownMenuItem className="cursor-pointer" disabled={disabled} onSelect={onPublish}>
        <IconRefresh aria-hidden />
        {t.publishAgain}
      </DropdownMenuItem>
    );
  }
  if (!onDiscard) return null;
  return (
    <DropdownMenuItem
      className="cursor-pointer"
      disabled={disabled}
      onSelect={afterMenuCloses(onDiscard)}
    >
      <IconArrowBackUp aria-hidden />
      {t.discardChanges}
    </DropdownMenuItem>
  );
}

/**
 * Where the live form stands, as quiet text rather than a control: the
 * header's "Published · Live" / "Published · Closed" chip beside the save
 * state, a bare "Closed" while draft changes wait, or a menu label on a
 * phone. Styled after the sync chip, and focusable like it so the tooltip
 * is reachable from the keyboard.
 */
function PublishedStatus({
  closed,
  variant,
}: {
  closed: boolean;
  variant: "full" | "closed" | "menu";
}) {
  const t = formPublishMessages();
  const label = variant === "closed" ? t.closed : closed ? t.statusClosed : t.statusLive;
  const dot = (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full",
        closed ? "border border-warning" : "bg-primary",
      )}
    />
  );
  if (variant === "menu") {
    return (
      <DropdownMenuLabel className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
        <span className="flex size-4 items-center justify-center">{dot}</span>
        {label}
      </DropdownMenuLabel>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className={cn(
            "mr-1 flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-xs whitespace-nowrap focus-ring",
            closed ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {dot}
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent>{closed ? t.closedHint : t.publishedHint}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The publish control while there is something to publish: Publish before
 * the first publish, Publish changes after. Once the live form matches the
 * draft the header drops it for the status chip and Send.
 *
 * On a phone "Publish changes" shortens to Publish with a dot, so the title
 * keeps its room.
 */
function PublishButton({
  state,
  publishing,
  disabled,
  compact,
  onPublish,
  changesSummary,
}: {
  state: PublishState;
  publishing: boolean;
  disabled: boolean;
  compact: boolean;
  onPublish: () => void;
  changesSummary?: string | null;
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

  const changes = state === "changes";
  const button = (
    <Button
      size="sm"
      onClick={onPublish}
      disabled={disabled}
      aria-label={changes ? t.publishChanges : undefined}
      className={cn("relative", compact && "pointer-coarse:h-11")}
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
      <TooltipContent className="max-w-72">
        {changesSummary ? `${changesSummary} ${t.changesHint}` : t.changesHint}
      </TooltipContent>
    </Tooltip>
  );
}
