/**
 * The account settings categories, in the order the panel lists them, under
 * their group headings. Every one is personal — none depends on the
 * workspace — which is why the settings open over whatever page you are on
 * rather than replacing it.
 */
export const SETTINGS_GROUPS = [
  {
    label: "Account",
    sections: [
      { id: "account", label: "Account" },
      { id: "connected-apps", label: "Connected apps" },
      { id: "privacy", label: "Privacy" },
    ],
  },
  {
    label: "App",
    sections: [
      { id: "appearance", label: "Appearance" },
      { id: "dates", label: "Dates" },
    ],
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
