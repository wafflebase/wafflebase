import type { CompetitorSlug } from "./pages";

/**
 * The comparison tables as data: which rows each page shows, the verdict in
 * each cell, and the pages every competitor claim was checked against. The
 * words (row labels, notes) live in `compare.messages.ts`, keyed by the same
 * ids, so a verdict and its note cannot drift apart between languages.
 *
 * A row appears on a competitor's page only when its claim was verified on
 * that competitor's own site. Anything we could not verify is left out,
 * not marked "No" (docs/tasks: 20261221-homepage-docs-audiences).
 */
/**
 * The month every claim on the pages was last checked, as a `<time>`
 * dateTime. The visible "Last checked" line in `compare.messages.ts` names
 * the same month in words: change them together when the pages are re-checked.
 */
export const LAST_CHECKED = "2027-01";

export type Verdict = "yes" | "no" | "partial" | "info";

export type RowId =
  | "selfHost"
  | "license"
  | "admin"
  | "sheets"
  | "docs"
  | "slides"
  | "notes"
  | "wiki"
  | "board"
  | "forms"
  | "officeFiles"
  | "hangul"
  | "coediting"
  | "chat"
  | "offline"
  | "mcp"
  | "builtinAi"
  | "api"
  | "apps"
  | "mailCalendar";

export type GroupId = "ownership" | "editors" | "together" | "agents" | "apps";

/** Wafflebase's own verdict per row, the same on every page. */
export const WAFFLEBASE_VERDICTS: Record<RowId, Verdict> = {
  selfHost: "yes",
  license: "info",
  admin: "partial",
  sheets: "yes",
  docs: "yes",
  slides: "yes",
  notes: "yes",
  wiki: "partial",
  board: "yes",
  forms: "yes",
  officeFiles: "partial",
  hangul: "partial",
  coediting: "yes",
  chat: "yes",
  offline: "no",
  mcp: "yes",
  builtinAi: "no",
  api: "yes",
  apps: "partial",
  mailCalendar: "no",
};

export type Source = { label: string; url: string };

export type Comparison = {
  groups: { id: GroupId; rows: { id: RowId; them: Verdict }[] }[];
  /** Checked January 2027. Labels stay in English, as the pages are. */
  sources: Source[];
};

export const COMPARISONS: Record<CompetitorSlug, Comparison> = {
  "google-workspace": {
    groups: [
      {
        id: "ownership",
        rows: [
          { id: "selfHost", them: "no" },
          { id: "license", them: "info" },
          { id: "admin", them: "yes" },
        ],
      },
      {
        id: "editors",
        rows: [
          { id: "sheets", them: "yes" },
          { id: "docs", them: "yes" },
          { id: "slides", them: "yes" },
          { id: "notes", them: "yes" },
          { id: "board", them: "no" },
          { id: "forms", them: "yes" },
          { id: "officeFiles", them: "yes" },
        ],
      },
      {
        id: "together",
        rows: [
          { id: "coediting", them: "yes" },
          { id: "chat", them: "yes" },
          { id: "offline", them: "yes" },
        ],
      },
      {
        id: "agents",
        rows: [
          { id: "mcp", them: "yes" },
          { id: "builtinAi", them: "partial" },
          { id: "api", them: "yes" },
        ],
      },
      {
        id: "apps",
        rows: [
          { id: "apps", them: "partial" },
          { id: "mailCalendar", them: "yes" },
        ],
      },
    ],
    sources: [
      {
        label: "Google Workspace pricing",
        url: "https://workspace.google.com/pricing",
      },
      {
        label: "Data regions for Google Workspace data",
        url: "https://knowledge.workspace.google.com/admin/compliance/choose-a-geographic-location-for-your-data",
      },
      {
        label: "Google Docs product page",
        url: "https://workspace.google.com/intl/en/products/docs/",
      },
      {
        label: "Configure the Google Workspace MCP servers",
        url: "https://developers.google.com/workspace/guides/configure-mcp-servers",
      },
      {
        label: "Drive API push notifications",
        url: "https://developers.google.com/workspace/drive/api/guides/push",
      },
      {
        label: "Apps Script overview",
        url: "https://developers.google.com/apps-script/overview",
      },
      {
        label: "Work on Google Docs, Sheets and Slides offline",
        url: "https://support.google.com/docs/answer/6388102",
      },
      {
        label: "Work with Microsoft Office files",
        url: "https://support.google.com/docs/answer/6055139",
      },
      {
        label: "View and edit Markdown files in Google Docs",
        url: "https://support.google.com/docs/answer/18289341",
      },
      {
        label: "Use Markdown in Google Docs",
        url: "https://support.google.com/docs/answer/12014036",
      },
      {
        label: "System requirements and browsers",
        url: "https://support.google.com/docs/answer/2375082",
      },
      {
        label: "Single sign-on with a third-party provider",
        url: "https://knowledge.workspace.google.com/admin/support/troubleshooting/troubleshoot-single-sign-on-sso",
      },
      {
        label: "Compare Google Workspace Business editions",
        url: "https://knowledge.workspace.google.com/admin/getting-started/editions/compare-business-editions",
      },
      {
        label: "Google Chat product page",
        url: "https://workspace.google.com/intl/en/products/chat/",
      },
      {
        label: "The next phase of digital whiteboarding (Jamboard wind-down)",
        url: "https://workspaceupdates.googleblog.com/2023/09/the-next-phase-of-digital-whiteboarding-for-google-workspace.html",
      },
    ],
  },
  onlyoffice: {
    groups: [
      {
        id: "ownership",
        rows: [
          { id: "selfHost", them: "yes" },
          { id: "license", them: "info" },
          { id: "admin", them: "yes" },
        ],
      },
      {
        id: "editors",
        rows: [
          { id: "sheets", them: "yes" },
          { id: "docs", them: "yes" },
          { id: "slides", them: "yes" },
          { id: "forms", them: "yes" },
          { id: "officeFiles", them: "yes" },
          { id: "hangul", them: "partial" },
        ],
      },
      {
        id: "together",
        rows: [
          { id: "coediting", them: "yes" },
          { id: "chat", them: "yes" },
          { id: "offline", them: "yes" },
        ],
      },
      {
        id: "agents",
        rows: [
          { id: "mcp", them: "yes" },
          { id: "builtinAi", them: "yes" },
          { id: "api", them: "yes" },
        ],
      },
      {
        id: "apps",
        rows: [{ id: "apps", them: "yes" }],
      },
    ],
    sources: [
      {
        label: "ONLYOFFICE DocumentServer on GitHub (license, features)",
        url: "https://github.com/ONLYOFFICE/DocumentServer",
      },
      {
        label: "Compare ONLYOFFICE Docs editions",
        url: "https://www.onlyoffice.com/compare-editions",
      },
      {
        label: "ONLYOFFICE Docs Enterprise",
        url: "https://www.onlyoffice.com/docs-enterprise",
      },
      {
        label: "ONLYOFFICE Spreadsheet Editor",
        url: "https://www.onlyoffice.com/sheets",
      },
      {
        label: "ONLYOFFICE Desktop Editors",
        url: "https://www.onlyoffice.com/desktop",
      },
      {
        label: "ONLYOFFICE for Android",
        url: "https://www.onlyoffice.com/office-for-android",
      },
      {
        label: "ONLYOFFICE for iOS",
        url: "https://www.onlyoffice.com/office-for-ios",
      },
      {
        label: "Collaborative editing (Help Center)",
        url: "https://helpcenter.onlyoffice.com/docs/userguides/document-editor/collaboration/collaborative-editing",
      },
      {
        label: "ONLYOFFICE AI",
        url: "https://www.onlyoffice.com/ai-assistants",
      },
      {
        label: "ONLYOFFICE MCP server",
        url: "https://www.onlyoffice.com/mcp-server",
      },
      {
        label: "ONLYOFFICE Rooms (single sign-on, audit logs)",
        url: "https://www.onlyoffice.com/rooms",
      },
      {
        label: "Supported formats of the document editor (Help Center)",
        url: "https://helpcenter.onlyoffice.com/docs/userguides/document-editor/helpful-hints/supported-formats",
      },
      {
        label: "ONLYOFFICE Docs API: WOPI",
        url: "https://api.onlyoffice.com/docs/docs-api/using-wopi/overview",
      },
    ],
  },
  notion: {
    groups: [
      {
        id: "ownership",
        rows: [
          { id: "selfHost", them: "no" },
          { id: "license", them: "info" },
          { id: "admin", them: "partial" },
        ],
      },
      {
        id: "editors",
        rows: [
          { id: "sheets", them: "partial" },
          { id: "slides", them: "partial" },
          { id: "wiki", them: "yes" },
          { id: "forms", them: "yes" },
          { id: "officeFiles", them: "partial" },
          { id: "hangul", them: "no" },
        ],
      },
      {
        id: "together",
        rows: [
          { id: "coediting", them: "yes" },
          { id: "offline", them: "partial" },
        ],
      },
      {
        id: "agents",
        rows: [
          { id: "mcp", them: "yes" },
          { id: "builtinAi", them: "partial" },
          { id: "api", them: "yes" },
        ],
      },
      {
        id: "apps",
        rows: [
          { id: "apps", them: "yes" },
          { id: "mailCalendar", them: "partial" },
        ],
      },
    ],
    sources: [
      { label: "Notion pricing", url: "https://www.notion.com/pricing" },
      {
        label: "Data residency",
        url: "https://www.notion.com/help/data-residency",
      },
      {
        label: "Views, filters and sorts",
        url: "https://www.notion.com/help/views-filters-and-sorts",
      },
      { label: "Formulas", url: "https://www.notion.com/help/formulas" },
      {
        label: "Presentation Mode",
        url: "https://www.notion.com/help/presentation-mode",
      },
      { label: "Notion Forms", url: "https://www.notion.com/product/forms" },
      {
        label: "Use pages offline",
        url: "https://www.notion.com/help/use-pages-offline",
      },
      {
        label: "Get started with Notion MCP",
        url: "https://developers.notion.com/guides/mcp/get-started-with-mcp",
      },
      {
        label: "Notion API webhooks",
        url: "https://developers.notion.com/reference/webhooks",
      },
      {
        label: "Collaborate with people",
        url: "https://www.notion.com/help/collaborate-with-people",
      },
      {
        label: "Page history",
        url: "https://www.notion.com/help/duplicate-delete-and-restore-content",
      },
      {
        label: "Import data into Notion",
        url: "https://www.notion.com/help/import-data-into-notion",
      },
      { label: "Notion Calendar", url: "https://www.notion.com/product/calendar" },
      {
        label: "Notion Mail shutdown notice",
        url: "https://mail.notion.com/",
      },
      {
        label: "SAML SSO",
        url: "https://www.notion.com/help/saml-sso-configuration",
      },
      {
        label: "Workspace audit log",
        url: "https://www.notion.com/help/audit-log",
      },
      { label: "Notion desktop apps", url: "https://www.notion.com/desktop" },
      { label: "Notion mobile apps", url: "https://www.notion.com/mobile" },
    ],
  },
};
