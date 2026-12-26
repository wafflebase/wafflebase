import { Fragment } from "react";
import {
  IconCalendar,
  IconExternalLink,
  IconLanguage,
  IconLock,
  IconPalette,
  IconPlugConnected,
  IconUser,
} from "@tabler/icons-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DOCUMENTATION_URL } from "@/app/home/site-pages";
import { cn } from "@/lib/utils";
import { AppearanceSection } from "./appearance-section";
import { ConnectedAppsSection } from "./connected-apps-section";
import { DatesSection } from "./dates-section";
import { DeleteAccountSection } from "./delete-account-section";
import { LanguageSection } from "./language-section";
import { PrivacySection } from "./privacy-section";
import { settingsMessages } from "./messages";
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  type SettingsSectionId,
} from "./settings-sections";

const CONTENT: Record<SettingsSectionId, () => React.ReactNode> = {
  account: () => <DeleteAccountSection />,
  "connected-apps": () => <ConnectedAppsSection />,
  privacy: () => <PrivacySection />,
  appearance: () => <AppearanceSection />,
  language: () => <LanguageSection />,
  dates: () => <DatesSection />,
};

const ICONS: Record<SettingsSectionId, React.ComponentType<{ className?: string }>> = {
  account: IconUser,
  "connected-apps": IconPlugConnected,
  privacy: IconLock,
  appearance: IconPalette,
  language: IconLanguage,
  dates: IconCalendar,
};

/**
 * Help, then legal. Anchors in a new tab: none is an app route, and leaving
 * the app for one would drop whatever is open under the settings. The legal
 * pages are the static files `SITE_PAGES` lists.
 */
const FOOTER_LINKS = [
  { key: "documentation", href: DOCUMENTATION_URL },
  { key: "support", href: "/support" },
  { key: "privacy", href: "/privacy" },
  { key: "terms", href: "/terms" },
] as const;

/**
 * The account settings, one category at a time. One grid holds four areas:
 * the title, the category list and the help/legal footer down a left
 * column on its own tonal step (the app sidebar's shape, so it reads as
 * navigation), and the open category beside them. On a phone the same
 * areas stack: title, the categories as a scrolling row, the category, and
 * the footer as a strip along the bottom. The dialog and the `/settings`
 * page both render this, so the two cannot drift apart.
 *
 * Left edges line up down the column: the title, each category's icon and
 * the footer links all start 20px in.
 *
 * Only the open category mounts, so a category that fetches (blocked users,
 * the account's owned workspaces) costs nothing until it is opened.
 */
export function AccountSettingsPanel({
  section,
  onSectionChange,
  title,
  className,
}: {
  section: SettingsSectionId;
  onSectionChange: (section: SettingsSectionId) => void;
  /** The dialog's title, placed at the head of the column. */
  title?: React.ReactNode;
  className?: string;
}) {
  const t = settingsMessages();
  return (
    <Tabs
      value={section}
      onValueChange={(value) => onSectionChange(value as SettingsSectionId)}
      orientation="vertical"
      className={cn(
        "grid min-h-0 gap-0",
        "grid-rows-[auto_auto_minmax(0,1fr)] [grid-template-areas:'title'_'nav'_'content']",
        "md:grid-cols-[13rem_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)_auto] md:[grid-template-areas:'title_content'_'nav_content'_'footer_content']",
        className,
      )}
    >
      {title && (
        <div className="border-b px-4 py-3 [grid-area:title] md:border-r md:border-b-0 md:bg-muted/60 md:dark:bg-muted/40 md:px-5 md:pt-6 md:pb-3">
          {title}
        </div>
      )}
      <TabsList
        aria-label={t.title}
        className={cn(
          "h-auto w-full justify-start gap-1 overflow-x-auto rounded-none border-b bg-transparent p-2 [grid-area:nav]",
          "md:flex-col md:items-stretch md:justify-start md:gap-0.5 md:overflow-x-visible md:overflow-y-auto md:border-r md:border-b-0 md:bg-muted/60 md:dark:bg-muted/40",
          !title && "md:pt-4",
        )}
      >
        {SETTINGS_GROUPS.map((group, i) => (
          <Fragment key={group.id}>
            {i > 0 && (
              // The groups part by a rule, not a heading: each tab already
              // names itself, and a tablist may hold only tabs.
              <hr aria-hidden="true" className="mx-3 my-1.5 max-md:hidden" />
            )}
            {group.sections.map(({ id }) => {
              const Icon = ICONS[id];
              return (
                <TabsTrigger
                  key={id}
                  value={id}
                  className={cn(
                    // The app sidebar's row: 32px, 8px gap, 16px icon.
                    "h-8 flex-none justify-start gap-2 border-0 px-3 font-normal text-foreground shadow-none pointer-coarse:min-h-11",
                    "hover:bg-accent hover:text-accent-foreground",
                    "data-[state=active]:bg-selected data-[state=active]:font-medium data-[state=active]:text-selected-foreground data-[state=active]:shadow-none",
                    "dark:text-foreground dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-selected dark:data-[state=active]:text-selected-foreground",
                  )}
                >
                  <Icon className="text-muted-foreground in-data-[state=active]:text-selected-foreground max-md:hidden" />
                  {t.sections[id]}
                </TabsTrigger>
              );
            })}
          </Fragment>
        ))}
      </TabsList>
      {SETTINGS_SECTIONS.map(({ id }) => (
        <TabsContent
          key={id}
          value={id}
          className="min-h-0 overflow-y-auto p-4 [grid-area:content] md:p-6"
        >
          {CONTENT[id]()}
          <SettingsFooter className="mt-8 border-t pt-3 md:[@media(min-height:501px)]:hidden" />
        </TabsContent>
      ))}
      <SettingsFooter className="hidden px-5 pt-3 pb-5 [grid-area:footer] md:[@media(min-height:501px)]:block md:[@media(min-height:501px)]:border-r md:[@media(min-height:501px)]:bg-muted/60 md:[@media(min-height:501px)]:dark:bg-muted/40" />
    </Tabs>
  );
}

/**
 * Drawn under the section column where there is room for it, and at the end
 * of the open section on a phone in either orientation: held in place there
 * it would leave large text no height to scroll in, on the very screen that
 * sets the text size back.
 */
function SettingsFooter({ className }: { className: string }) {
  const t = settingsMessages();
  return (
    <footer className={cn("text-xs text-muted-foreground", className)}>
      <nav
        aria-label={t.footer.label}
        className="flex flex-wrap gap-x-4 gap-y-1 md:[@media(min-height:501px)]:flex-col md:[@media(min-height:501px)]:gap-y-1.5"
      >
        {FOOTER_LINKS.map(({ key, href }) => (
          <a
            key={href}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="group inline-flex w-fit items-center gap-1 rounded-xs hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {t.footer[key]}
            <IconExternalLink
              aria-hidden="true"
              className="size-3 opacity-60 group-hover:opacity-100"
            />
          </a>
        ))}
      </nav>
      <p className="mt-1 tabular-nums md:mt-3">
        {t.footer.version(__APP_VERSION__)}
      </p>
      <p className="mt-1">{t.footer.hancomNotice}</p>
    </footer>
  );
}
