/**
 * The account settings categories, in the order the panel lists them, under
 * their group headings. Every one is personal — none depends on the
 * workspace — which is why the settings open over whatever page you are on
 * rather than replacing it.
 *
 * Ids only: labels come from `settingsMessages` at render time, keyed by the
 * same ids, so this module can be read before the locale is known.
 */
export const SETTINGS_GROUPS = [
  {
    id: "account",
    sections: [{ id: "account" }, { id: "connected-apps" }, { id: "privacy" }],
  },
  {
    id: "app",
    sections: [{ id: "appearance" }, { id: "language" }, { id: "dates" }],
  },
] as const;

type SettingsSection = (typeof SETTINGS_GROUPS)[number]["sections"][number];

// Typed by hand: `flatMap` cannot infer one element type from groups whose
// section tuples differ in length.
export const SETTINGS_SECTIONS: readonly SettingsSection[] =
  SETTINGS_GROUPS.flatMap((g): readonly SettingsSection[] => g.sections);

export type SettingsSectionId = SettingsSection["id"];

/**
 * Where the settings open: the everyday controls, not the danger zone that
 * heads the list.
 */
export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = "appearance";
