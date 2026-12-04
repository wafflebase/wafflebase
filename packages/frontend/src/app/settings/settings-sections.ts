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

export const SETTINGS_SECTIONS = SETTINGS_GROUPS.flatMap((g) => g.sections);

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

/**
 * Where the settings open: the everyday controls, not the danger zone that
 * heads the list.
 */
export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = "appearance";

export function isSettingsSection(
  value: string | null,
): value is SettingsSectionId {
  return SETTINGS_SECTIONS.some((s) => s.id === value);
}
