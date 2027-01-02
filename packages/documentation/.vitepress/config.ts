import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type DefaultTheme, type HeadConfig } from "vitepress";
import { KO_SEARCH, KO_THEME, localizeNav, localizeSidebar } from "./ko.mjs";
import { markdownAlternateHref, writeLlmsFiles } from "./llms.mjs";

const docsRoot = path.dirname(fileURLToPath(import.meta.url));
// vitepress build sets NODE_ENV="production" before evaluating this file;
// vitepress dev leaves it unset, so only treat an explicit "production"
// signal as production. Keeps `vitepress dev` out of the GA property.
const mode =
  process.env.NODE_ENV === "production" ? "production" : "development";
const env = loadEnv(mode, path.resolve(docsRoot, ".."), "VITE_");
const gaId = env.VITE_GA_ID;

// Public origin of the docs site. Link-preview crawlers (Facebook, Slack, X)
// need absolute URLs for og:url and og:image.
const siteOrigin = "https://wafflebase.io";
const siteTitle = "Wafflebase Docs";
const siteDescription =
  "How to use, automate, and self-host Wafflebase: sheets, docs, slides, notes, boards, forms, and chat, edited live by your team and its AI agents";
const koTitle = "Wafflebase 문서";
const koDescription =
  "Wafflebase를 사용하고, 자동화하고, 직접 호스팅하는 방법: 팀과 AI 에이전트가 실시간으로 함께 편집하는 스프레드시트, 문서, 프레젠테이션, 노트, 보드, 설문, 채팅";
// Served from the frontend's public dir at the site root, not under /docs/.
const ogImage = `${siteOrigin}/og-image.png`;

const head: HeadConfig[] = [
  // `head` hrefs are not rewritten with `base`, unlike `themeConfig.logo`.
  ["link", { rel: "icon", type: "image/svg+xml", href: "/docs/logo.svg" }],
  ["link", { rel: "preconnect", href: "https://fonts.googleapis.com" }],
  [
    "link",
    { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" },
  ],
  [
    "link",
    {
      rel: "stylesheet",
      href: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap",
    },
  ],
  // Site-wide link-preview tags. Per-page title, description, and URL come
  // from `transformHead` below.
  ["meta", { property: "og:type", content: "website" }],
  ["meta", { property: "og:site_name", content: siteTitle }],
  ["meta", { property: "og:image", content: ogImage }],
  ["meta", { property: "og:image:width", content: "1200" }],
  ["meta", { property: "og:image:height", content: "630" }],
  ["meta", { name: "twitter:card", content: "summary_large_image" }],
  ["meta", { name: "twitter:image", content: ogImage }],
];

if (gaId) {
  head.push(
    [
      "script",
      {
        async: "",
        src: `https://www.googletagmanager.com/gtag/js?id=${gaId}`,
      },
    ],
    [
      "script",
      {},
      `window.dataLayer = window.dataLayer || [];\n` +
        `function gtag(){dataLayer.push(arguments);}\n` +
        `gtag('js', new Date());\n` +
        `gtag('config', '${gaId}');`,
    ],
  );
}

// Grouped by audience: people editing documents, people working through
// an AI agent, developers integrating, and operators running a server.
// Page URLs stay where they were; only the grouping changed.
const nav: DefaultTheme.NavItem[] = [
  {
    text: "Use Wafflebase",
    activeMatch:
      "^/(start|collaborate|sheets|docs-editor|slides|notes|board|forms|files)/",
    items: [
      { text: "Getting started", link: "/start/getting-started" },
      { text: "Sheets", link: "/sheets/" },
      { text: "Docs", link: "/docs-editor/" },
      { text: "Slides", link: "/slides/" },
      { text: "Notes", link: "/notes/" },
      { text: "Board", link: "/board/" },
      { text: "Forms", link: "/forms/" },
      { text: "Files", link: "/files/upload" },
      { text: "Collaborate", link: "/collaborate/share" },
    ],
  },
  {
    text: "Work with AI",
    link: "/agents/",
    activeMatch: "^/agents/",
  },
  {
    text: "Build",
    link: "/developers/",
    activeMatch: "^/developers/(?!self-hosting/)",
  },
  {
    text: "Self-host",
    link: "/developers/self-hosting/",
    activeMatch: "^/developers/self-hosting/",
  },
];

// Each audience in the nav gets its own sidebar so the editor tree stays
// short. VitePress picks the longest matching key, so
// `/developers/self-hosting/` wins over `/developers/`. A page lives in
// one place; another audience's sidebar may link to it (the agents
// sidebar links the Claude Code plugin and MCP pages) but never copies it.
const sidebar: DefaultTheme.SidebarMulti = {
  "/agents/": [
    {
      text: "Work with AI",
      items: [
        { text: "Overview", link: "/agents/" },
        { text: "Connect an AI agent", link: "/agents/connect" },
        { text: "Recipes for AI agents", link: "/agents/recipes" },
        { text: "Review what an agent changed", link: "/agents/review" },
        { text: "Permissions and safety", link: "/agents/security" },
        { text: "Limits and known gaps", link: "/agents/limits" },
      ],
    },
    {
      text: "Claude Code and MCP",
      items: [
        { text: "Claude Code plugin", link: "/developers/claude-code-plugin" },
        { text: "Use the MCP server", link: "/developers/mcp" },
        { text: "Put a bot to work", link: "/developers/bots" },
      ],
    },
  ],
  "/developers/self-hosting/": [
    {
      text: "Self-host",
      items: [
        { text: "Overview", link: "/developers/self-hosting/" },
        { text: "Install with Docker Compose", link: "/developers/self-hosting/docker-compose" },
        { text: "Deploy on Kubernetes", link: "/developers/self-hosting/kubernetes" },
        { text: "Local development", link: "/developers/self-hosting/local-development" },
      ],
    },
    {
      text: "Run it in production",
      items: [
        { text: "1. Deploy to production", link: "/developers/self-hosting/deploy" },
        { text: "2. Configuration", link: "/developers/self-hosting/configuration" },
        { text: "3. Sign-in providers", link: "/developers/self-hosting/sign-in" },
        { text: "4. Optional features", link: "/developers/self-hosting/optional-features" },
        { text: "5. Troubleshooting", link: "/developers/self-hosting/troubleshooting" },
      ],
    },
    {
      text: "Connect agents",
      items: [
        { text: "Self-host the MCP connector", link: "/developers/mcp#self-host-the-connector" },
      ],
    },
  ],
  "/developers/": [
    {
      text: "Build",
      items: [
        { text: "Overview", link: "/developers/" },
        { text: "Use the MCP server", link: "/developers/mcp" },
        { text: "Claude Code plugin", link: "/developers/claude-code-plugin" },
      ],
    },
    {
      text: "CLI",
      items: [
        { text: "Install and sign in", link: "/developers/cli/" },
        { text: "Documents and notes", link: "/developers/cli/documents" },
        { text: "Sheets", link: "/developers/cli/sheets" },
        { text: "Slides and boards", link: "/developers/cli/slides-and-board" },
        { text: "Forms", link: "/developers/cli/forms" },
        { text: "Files and images", link: "/developers/cli/files-and-images" },
        { text: "Automation and agents", link: "/developers/cli/automation" },
      ],
    },
    {
      text: "REST API",
      items: [
        { text: "Overview", link: "/developers/api/" },
        { text: "Make your first API call", link: "/developers/api/quickstart" },
        { text: "Documents and folders", link: "/developers/api/documents-and-folders" },
        { text: "Sheets", link: "/developers/api/sheets" },
        { text: "Document content", link: "/developers/api/content" },
        { text: "Boards", link: "/developers/api/board" },
        { text: "Forms", link: "/developers/api/forms" },
        { text: "Chat", link: "/developers/api/chat" },
      ],
    },
    {
      text: "Events and bots",
      items: [
        { text: "Webhooks", link: "/developers/webhooks" },
        { text: "Put a bot to work", link: "/developers/bots" },
      ],
    },
  ],
  "/": [
    {
      text: "Get started",
      items: [
        {
          text: "Getting started",
          link: "/start/getting-started"
        },
        {
          text: "Concepts",
          link: "/start/concepts"
        },
        {
          text: "Keyboard shortcuts",
          link: "/start/keyboard-shortcuts"
        },
        {
          text: "Use Wafflebase on a phone",
          link: "/start/phone"
        },
        {
          text: "Use the desktop app",
          link: "/start/desktop"
        },
        {
          text: "Use the iPhone and iPad app",
          link: "/start/ios"
        },
        {
          text: "Troubleshooting",
          link: "/start/troubleshooting"
        }
      ]
    },
    {
      text: "Collaborate & organize",
      collapsed: true,
      items: [
        {
          text: "Manage workspaces and members",
          link: "/collaborate/workspaces"
        },
        {
          text: "Share a document",
          link: "/collaborate/share"
        },
        {
          text: "Edit together",
          link: "/collaborate/edit-together"
        },
        {
          text: "Comment and mention people",
          link: "/collaborate/comments"
        },
        {
          text: "Chat with your team",
          link: "/collaborate/chat"
        },
        {
          text: "Discuss a document in chat",
          link: "/collaborate/chat-and-documents"
        },
        {
          text: "Catch up on chat",
          link: "/collaborate/chat-catch-up"
        },
        {
          text: "Chat formatting and shortcuts",
          link: "/collaborate/chat-reference"
        },
        {
          text: "Report a message and block someone",
          link: "/collaborate/report-and-block"
        },
        {
          text: "Use version history",
          link: "/collaborate/version-history"
        },
        {
          text: "Use and publish templates",
          link: "/collaborate/templates"
        },
        {
          text: "Organize documents in folders",
          link: "/collaborate/folders"
        },
        {
          text: "Delete and restore documents",
          link: "/collaborate/trash"
        },
        {
          text: "Check who changed access",
          link: "/collaborate/audit-log"
        }
      ]
    },
    {
      text: "Sheets",
      collapsed: true,
      items: [
        {
          text: "Overview",
          link: "/sheets/"
        },
        {
          text: "Build a budget",
          link: "/sheets/build-a-budget"
        },
        {
          text: "Edit and format cells",
          link: "/sheets/edit-and-format"
        },
        {
          text: "Work with rows, columns, and tabs",
          link: "/sheets/rows-columns-tabs"
        },
        {
          text: "Sort and filter",
          link: "/sheets/sort-and-filter"
        },
        {
          text: "Write formulas",
          link: "/sheets/formulas"
        },
        {
          text: "Function reference",
          link: "/sheets/functions"
        },
        {
          text: "Add a chart",
          link: "/sheets/charts"
        },
        {
          text: "Summarize data with a pivot table",
          link: "/sheets/pivot-tables"
        },
        {
          text: "Add checkboxes, dropdowns, and validation",
          link: "/sheets/data-validation"
        },
        {
          text: "Highlight cells with conditional formatting",
          link: "/sheets/conditional-formatting"
        },
        {
          text: "Connect a database",
          link: "/sheets/connect-a-database"
        },
        {
          text: "Read lakehouse tables",
          link: "/sheets/lakehouse"
        },
        {
          text: "Keyboard shortcuts",
          link: "/sheets/keyboard-shortcuts"
        }
      ]
    },
    {
      text: "Docs",
      collapsed: true,
      items: [
        {
          text: "Overview",
          link: "/docs-editor/"
        },
        {
          text: "Write a project proposal",
          link: "/docs-editor/write-a-proposal"
        },
        {
          text: "Format text",
          link: "/docs-editor/format-text"
        },
        {
          text: "Use lists and indents",
          link: "/docs-editor/lists-and-indents"
        },
        {
          text: "Insert and edit tables",
          link: "/docs-editor/tables"
        },
        {
          text: "Add and edit images",
          link: "/docs-editor/images"
        },
        {
          text: "Set up pages, headers, and footers",
          link: "/docs-editor/page-layout"
        },
        {
          text: "Fill in an official form",
          link: "/docs-editor/fill-in-a-form"
        },
        {
          text: "Find text and check spelling",
          link: "/docs-editor/find-and-spelling"
        },
        {
          text: "Paste from other apps",
          link: "/docs-editor/paste-from-other-apps"
        },
        {
          text: "Keyboard shortcuts",
          link: "/docs-editor/keyboard-shortcuts"
        }
      ]
    },
    {
      text: "Slides",
      collapsed: true,
      items: [
        {
          text: "Overview",
          link: "/slides/"
        },
        {
          text: "Build a deck",
          link: "/slides/build-a-deck"
        },
        {
          text: "Add content",
          link: "/slides/add-content"
        },
        {
          text: "Style and arrange objects",
          link: "/slides/style-and-arrange"
        },
        {
          text: "Change themes and layouts",
          link: "/slides/themes-and-layouts"
        },
        {
          text: "Add animations and transitions",
          link: "/slides/animations"
        },
        {
          text: "Present a deck",
          link: "/slides/present"
        },
        {
          text: "Keyboard shortcuts",
          link: "/slides/keyboard-shortcuts"
        }
      ]
    },
    {
      text: "Notes",
      collapsed: true,
      items: [
        {
          text: "Overview",
          link: "/notes/"
        },
        {
          text: "Write and format a note",
          link: "/notes/write-and-format"
        },
        {
          text: "Markdown reference",
          link: "/notes/markdown-reference"
        },
        {
          text: "Keyboard shortcuts",
          link: "/notes/keyboard-shortcuts"
        }
      ]
    },
    {
      text: "Board",
      collapsed: true,
      items: [
        {
          text: "Overview",
          link: "/board/"
        },
        {
          text: "Run a retro on a board",
          link: "/board/run-a-retro"
        },
        {
          text: "Add stickies, shapes, and connectors",
          link: "/board/stickies-shapes-connectors"
        },
        {
          text: "Draw on a board",
          link: "/board/draw"
        },
        {
          text: "Group ideas with sections",
          link: "/board/sections"
        },
        {
          text: "Facilitate a session",
          link: "/board/facilitate-a-session"
        },
        {
          text: "Export and import a board",
          link: "/board/export-and-import"
        },
        {
          text: "Keyboard shortcuts",
          link: "/board/keyboard-shortcuts"
        }
      ]
    },
    {
      text: "Forms",
      collapsed: true,
      items: [
        {
          text: "Overview",
          link: "/forms/"
        },
        {
          text: "Run a workshop sign-up form",
          link: "/forms/run-a-sign-up-form"
        },
        {
          text: "Build a form",
          link: "/forms/build-a-form"
        },
        {
          text: "Add sections and branches",
          link: "/forms/sections-and-branching"
        },
        {
          text: "Ask for a date and time",
          link: "/forms/date-and-time"
        },
        {
          text: "Change how a form looks",
          link: "/forms/themes"
        },
        {
          text: "Publish a form and collect responses",
          link: "/forms/collect-responses"
        },
        {
          text: "Review responses",
          link: "/forms/review-responses"
        },
        {
          text: "Keyboard shortcuts",
          link: "/forms/keyboard-shortcuts"
        }
      ]
    },
    {
      text: "Files",
      collapsed: true,
      items: [
        {
          text: "Upload files",
          link: "/files/upload"
        },
        {
          text: "Read and comment on PDFs",
          link: "/files/pdfs"
        },
        {
          text: "View images",
          link: "/files/images"
        },
        {
          text: "Import and export files",
          link: "/files/import-export"
        }
      ]
    }
  ]
};

export default defineConfig({
  title: siteTitle,
  description: siteDescription,
  base: "/docs/",

  // This package's README and STYLE.md are notes for contributors, not site
  // pages. Without this each builds to /docs/<NAME>.html and joins the local
  // search index, reachable from no sidebar entry.
  srcExclude: ["README.md", "STYLE.md"],

  head,

  // English is the root locale, so its URLs carry no prefix. Korean mirrors it
  // under `/ko/`, page for page (see ./ko.mjs and STYLE.md, "Korean pages").
  // The keys below override the top-level `themeConfig` on Korean pages.
  locales: {
    root: { label: "English", lang: "en-US" },
    ko: {
      label: "한국어",
      lang: "ko",
      title: koTitle,
      description: koDescription,
      // No brand face carries Hangul; style.css swaps Pretendard in under
      // `:root:lang(ko)`, as the app does (docs/design/i18n.md). The
      // dynamic-subset build downloads only the slices a page uses.
      head: [
        [
          "link",
          {
            rel: "stylesheet",
            href: "https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css",
          },
        ],
      ],
      themeConfig: {
        ...KO_THEME,
        nav: localizeNav(nav),
        sidebar: localizeSidebar(sidebar),
      },
    },
  },

  // Per-page link-preview tags. VitePress escapes attribute values when it
  // renders `head`, so titles and descriptions are passed through raw.
  transformHead({ page, pageData, siteConfig }) {
    const korean = page.startsWith("ko/");
    const title =
      pageData.frontmatter.title || pageData.title || (korean ? koTitle : siteTitle);
    const description =
      pageData.frontmatter.description ||
      pageData.description ||
      (korean ? koDescription : siteDescription);
    const tags: HeadConfig[] = [
      ["meta", { property: "og:title", content: title }],
      ["meta", { property: "og:description", content: description }],
      ["meta", { name: "twitter:title", content: title }],
      ["meta", { name: "twitter:description", content: description }],
      ["meta", { property: "og:locale", content: korean ? "ko_KR" : "en_US" }],
    ];
    if (page !== "404.md") {
      // Mirror VitePress's own link form: `a/index.md` -> `a/`, and
      // `a/b.md` -> `a/b.html` (or `a/b` once cleanUrls is on).
      const urlOf = (source: string) =>
        `${siteOrigin}${siteConfig.site.base}` +
        source
          .replace(/(^|\/)index\.md$/, "$1")
          .replace(/\.md$/, siteConfig.cleanUrls ? "" : ".html");
      tags.push(["meta", { property: "og:url", content: urlOf(page) }]);
      // Tell search engines the two languages are one page. Moved-page stubs
      // have no Korean copy, so only a page that exists in both gets these.
      const english = korean ? page.slice("ko/".length) : page;
      if (
        siteConfig.pages.includes(english) &&
        siteConfig.pages.includes(`ko/${english}`)
      ) {
        for (const [hreflang, source] of [
          ["en", english],
          ["ko", `ko/${english}`],
          ["x-default", english],
        ]) {
          tags.push(["link", { rel: "alternate", hreflang, href: urlOf(source) }]);
        }
      }
    }
    // Point agents at the page's raw Markdown copy, written by `buildEnd`.
    const markdownHref = markdownAlternateHref(
      page,
      pageData.frontmatter,
      siteConfig.site.base,
    );
    if (markdownHref) {
      tags.push([
        "link",
        { rel: "alternate", type: "text/markdown", href: markdownHref },
      ]);
    }
    return tags;
  },

  // Agent-readable output: llms.txt, llms-full.txt, and a .md copy of every
  // listed page. Sections follow the sidebar. See ./llms.mjs.
  // Each language gets its own index: `llms.txt` and `ko/llms.txt`.
  buildEnd(siteConfig) {
    const shared = {
      srcDir: siteConfig.srcDir,
      outDir: siteConfig.outDir,
      rewrites: siteConfig.rewrites.map,
      origin: siteOrigin,
      base: siteConfig.site.base,
      title: siteConfig.site.themeConfig.siteTitle || siteConfig.site.title,
    };
    writeLlmsFiles({
      ...shared,
      pages: siteConfig.pages.filter((p) => !p.startsWith("ko/")),
      description: siteConfig.site.description,
      sidebar,
      otherLanguages: [{ name: "Korean (한국어)", prefix: "ko/" }],
    });
    writeLlmsFiles({
      ...shared,
      pages: siteConfig.pages.filter((p) => p.startsWith("ko/")),
      description: koDescription,
      sidebar: localizeSidebar(sidebar),
      title: koTitle,
      prefix: "ko/",
      otherLanguages: [{ name: "English", prefix: "" }],
    });
  },

  vite: {
    server: {
      open: false,
    },
  },

  themeConfig: {
    logo: "/logo.svg",
    siteTitle: "Wafflebase",
    // Not rewritten with `base`: the logo leaves the docs for the homepage, in
    // both languages.
    logoLink: { link: "/", target: "_self" },

    nav,
    sidebar,

    socialLinks: [
      { icon: "github", link: "https://github.com/wafflebase/wafflebase" },
    ],

    search: {
      provider: "local",
      options: { locales: { ko: { translations: KO_SEARCH } } },
    },
  },
});
