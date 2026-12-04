import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

import {
  DEFAULT_SETTINGS_SECTION,
  isSettingsSection,
  type SettingsSectionId,
} from "./settings-sections";

/**
 * The search param that opens the account settings over the current page:
 * `?settings=<section>`. Keeping it in the URL means Back closes the
 * settings, a link can open a section, and the page under it — an open
 * document included — never unmounts. The navigation guard only weighs
 * pathname changes, so toggling it never prompts about unpushed edits.
 */
export const SETTINGS_PARAM = "settings";

/**
 * The open section, or `null` while the settings are closed, and the three
 * moves on it. Opening pushes a history entry, so Back closes the settings;
 * switching sections and closing replace it, so Back never steps through
 * every category the user looked at.
 */
export function useAccountSettings() {
  const [params, setParams] = useSearchParams();
  const raw = params.get(SETTINGS_PARAM);
  const section: SettingsSectionId | null = isSettingsSection(raw)
    ? raw
    : null;

  const write = useCallback(
    (next: SettingsSectionId | null, replace: boolean) =>
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          if (next) out.set(SETTINGS_PARAM, next);
          else out.delete(SETTINGS_PARAM);
          return out;
        },
        { replace },
      ),
    [setParams],
  );

  const open = useCallback(
    (next: SettingsSectionId = DEFAULT_SETTINGS_SECTION) => write(next, false),
    [write],
  );
  const show = useCallback(
    (next: SettingsSectionId) => write(next, true),
    [write],
  );
  const close = useCallback(() => write(null, true), [write]);

  return { section, open, show, close };
}
