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

/** The same four entry points on the Korean landing page (`ko/index.md`). */
export const AUDIENCE_PATHS_KO = [
  {
    title: "문서 편집하기",
    href: "/ko/start/getting-started.html",
    summary: "브라우저에서 팀과 함께 글을 쓰고, 계산하고, 발표하고, 답변을 모으세요.",
    links: [
      { text: "처음 시작하기", href: "/ko/start/getting-started.html" },
      { text: "문서 공유하기", href: "/ko/collaborate/share.html" },
      { text: "파일 가져오고 내보내기", href: "/ko/files/import-export.html" },
    ],
  },
  {
    title: "AI 에이전트와 작업하기",
    href: "/ko/agents/",
    summary:
      "Claude, ChatGPT, Claude Code를 워크스페이스에 연결하고 변경한 내용을 검토하세요.",
    links: [
      { text: "AI 에이전트 연결하기", href: "/ko/agents/connect.html" },
      { text: "AI 에이전트 활용 예시", href: "/ko/agents/recipes.html" },
      { text: "에이전트의 변경 사항 검토하기", href: "/ko/agents/review.html" },
    ],
  },
  {
    title: "연동 기능 개발하기",
    href: "/ko/developers/",
    summary:
      "터미널에서 문서를 다루고, REST API를 호출하고, 웹훅으로 변경에 반응하세요.",
    links: [
      { text: "연동 방식 고르기", href: "/ko/developers/" },
      { text: "첫 API 호출하기", href: "/ko/developers/api/quickstart.html" },
      { text: "CLI 설치하기", href: "/ko/developers/cli/" },
    ],
  },
  {
    title: "직접 서버 운영하기",
    href: "/ko/developers/self-hosting/",
    summary:
      "자체 인프라에 Wafflebase를 호스팅해 문서, 계정, 파일을 직접 보관하세요.",
    links: [
      { text: "프로덕션에 배포하기", href: "/ko/developers/self-hosting/deploy.html" },
      { text: "구성", href: "/ko/developers/self-hosting/configuration.html" },
      { text: "로그인 제공업체", href: "/ko/developers/self-hosting/sign-in.html" },
    ],
  },
];

/** The entry points for a site language, "ko" or anything else for English. */
export function audiencePaths(locale) {
  return locale === "ko" ? AUDIENCE_PATHS_KO : AUDIENCE_PATHS;
}
