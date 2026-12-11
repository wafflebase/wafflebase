import { useState } from "react";
import { AccountSettingsPanel } from "./account-settings-panel";

// The dialog loads through this module (see account-settings-host.tsx), so
// the page, the dialog and the panel they share are one lazy chunk.
export { default as AccountSettingsDialog } from "./account-settings-dialog";
import {
  DEFAULT_SETTINGS_SECTION,
  type SettingsSectionId,
} from "./settings-sections";

/**
 * The `/settings` page: the same panel the account settings dialog shows,
 * for a link straight to the account's settings and for the workspace-less
 * sidebar, whose Settings entry points here. Inside the app the account
 * menu opens the dialog instead, over the page you are on.
 */
export default function Settings() {
  const [section, setSection] = useState<SettingsSectionId>(
    DEFAULT_SETTINGS_SECTION,
  );
  return (
    <AccountSettingsPanel
      section={section}
      onSectionChange={setSection}
      className="max-w-3xl flex-1"
    />
  );
}
