/**
 * The docs landing's four entry points, one per audience, shared by
 * `components/AudienceCards.vue` (the page) and `../llms.mjs` (the landing's
 * Markdown copy). Hrefs are built paths (`.html`, trailing `/` for a section
 * index) because the site runs without cleanUrls and VitePress does not
 * rewrite hrefs inside a component.
 *
 * @type {{ title: string, href: string, summary: string,
 *   links: { text: string, href: string }[] }[]}
 */
export const AUDIENCE_PATHS = [
  {
    title: "Edit documents",
    href: "/start/getting-started.html",
    summary:
      "Write, calculate, present, and collect answers with your team in the browser.",
    links: [
      { text: "Getting started", href: "/start/getting-started.html" },
      { text: "Share a document", href: "/collaborate/share.html" },
      { text: "Import and export files", href: "/files/import-export.html" },
    ],
  },
  {
    title: "Work with an AI agent",
    href: "/agents/",
    summary:
      "Connect Claude, ChatGPT, or Claude Code to a workspace, then review what it changed.",
    links: [
      { text: "Connect an AI agent", href: "/agents/connect.html" },
      { text: "Recipes for AI agents", href: "/agents/recipes.html" },
      { text: "Review what an agent changed", href: "/agents/review.html" },
    ],
  },
  {
    title: "Build an integration",
    href: "/developers/",
    summary:
      "Script documents from a terminal, call the REST API, or react to changes with webhooks.",
    links: [
      { text: "Choose an integration", href: "/developers/" },
      { text: "Make your first API call", href: "/developers/api/quickstart.html" },
      { text: "Install the CLI", href: "/developers/cli/" },
    ],
  },
  {
    title: "Run your own server",
    href: "/developers/self-hosting/",
    summary:
      "Host Wafflebase on your infrastructure so documents, accounts, and files stay with you.",
    links: [
      { text: "Deploy to production", href: "/developers/self-hosting/deploy.html" },
      { text: "Configuration", href: "/developers/self-hosting/configuration.html" },
      { text: "Sign-in providers", href: "/developers/self-hosting/sign-in.html" },
    ],
  },
];

