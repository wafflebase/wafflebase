import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { AccountSettingsPanel } from "./account-settings-panel";
import {
  DEFAULT_SETTINGS_SECTION,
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
  /** `"default"` opens on the default category. */
  section: SettingsSectionId | "default";
  onSectionChange: (section: SettingsSectionId) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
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
          section={section === "default" ? DEFAULT_SETTINGS_SECTION : section}
          onSectionChange={onSectionChange}
          title={<DialogTitle className="leading-7">Settings</DialogTitle>}
          className="flex-1"
        />
      </DialogContent>
    </Dialog>
  );
}
