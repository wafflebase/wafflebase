import { XIcon } from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { AccountSettingsPanel } from "./account-settings-panel";
import { settingsMessages } from "./messages";
import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_SECTIONS,
  type SettingsSectionId,
} from "./settings-sections";

/**
 * The account settings over the current page, Discord-style: a wide dialog
 * with the titled category list beside the open category, at a fixed height so
 * switching categories never resizes it. A phone gets the whole screen,
 * inset by the safe area.
 */
export default function AccountSettingsDialog({
  section,
  onSectionChange,
  onClose,
}: {
  /**
   * `"default"` opens on the default category. Read back from a history
   * entry, so a category that no longer exists falls back to it too.
   */
  section: SettingsSectionId | "default";
  onSectionChange: (section: SettingsSectionId) => void;
  onClose: () => void;
}) {
  const t = settingsMessages();
  const known = (SETTINGS_SECTIONS as readonly { id: string }[]).some(
    ({ id }) => id === section,
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        // The close button lives in the title row instead (below).
        showCloseButton={false}
        // Focus the dialog itself rather than its first control, the active
        // category: focus-visible would ring it on top of its selected fill
        // every time the settings open. Tab still lands on that category.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        className="flex outline-none h-[min(640px,calc(100dvh-2rem-var(--safe-top)-var(--safe-bottom)))] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl max-md:inset-0 max-md:h-dvh max-md:max-h-none max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0 max-md:pt-[var(--safe-top)] max-md:pb-[var(--safe-bottom)]"
      >
        {/* The title heads the category column rather than a bar across
            the whole dialog, so the open category's own heading is the only
            heading over the content. */}
        <AccountSettingsPanel
          section={known ? (section as SettingsSectionId) : DEFAULT_SETTINGS_SECTION}
          onSectionChange={onSectionChange}
          title={
            <div className="flex items-center justify-between gap-2">
              <DialogTitle className="leading-7">{t.title}</DialogTitle>
              <DialogClose
                aria-label={t.close}
                className={cn(
                  // A phone: in flow at the end of the title row, so it
                  // sits under the safe area. The shared corner ✕ is placed
                  // against the dialog box, which there is the whole screen,
                  // and lands under the status bar. Negative margins keep
                  // the 36/44px target from growing the 28px title line.
                  "-my-1 -mr-2 inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden transition-[color,box-shadow] hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:-my-2 pointer-coarse:size-11 [&_svg]:size-5",
                  // From md the dialog floats, and the close is the shared
                  // dialog's own: 24px (44px coarse) in the top-right corner.
                  "md:absolute md:top-3 md:right-3 md:m-0 md:size-6 md:rounded-xs md:text-foreground md:opacity-70 md:hover:bg-transparent md:hover:opacity-100 md:focus-visible:opacity-100 md:pointer-coarse:top-0.5 md:pointer-coarse:right-0.5 md:pointer-coarse:m-0 md:pointer-coarse:size-11 md:[&_svg]:size-4",
                )}
              >
                <XIcon aria-hidden="true" />
              </DialogClose>
            </div>
          }
          className="flex-1"
        />
      </DialogContent>
    </Dialog>
  );
}
