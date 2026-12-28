import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The landing page's content sections: AI agents, jobs, chat, developers,
 * "own it" and the docs router. The Google Workspace comparison lives on
 * the comparison pages (`compare/`).
 */
export const homeSectionsMessages = defineMessages({
  en: {
    jobs: {
      title: "From the first number to the final deck",
      sub: "Six editors in one workspace, with chat beside them and the same sharing links, comments and version history, so the work moves from a sheet to a doc to a deck without exports.",
      replacesLabel: "Replaces",
      listLabel: "What the workspace is for",
      templates: "Start any of them from a template →",
      rows: {
        model: {
          verb: "Model",
          editor: "Sheets",
          description:
            "440+ Google Sheets-compatible functions, charts and pivot tables, and a SQL tab that reads straight from PostgreSQL. Opens XLSX, CSV, JSON and Parquet, and exports XLSX or CSV.",
        },
        write: {
          verb: "Write",
          editor: "Docs",
          description:
            "Paginated documents with tables, headers and footers, inline comments and @mentions. Opens DOCX and Hangul (HWP, HWPX), and exports DOCX, HWPX or PDF.",
        },
        present: {
          verb: "Present",
          editor: "Slides",
          description:
            "23 themes, 137 shapes, animations and a full-screen presenter. Opens PPTX, and exports PPTX or PDF.",
        },
        collect: {
          verb: "Collect",
          editor: "Forms",
          description:
            "Share a form with people inside or outside the workspace. Every response lands as a row in a sheet you can sort, chart and comment on.",
        },
        discuss: {
          verb: "Discuss",
          editor: "Chat",
          description:
            "Channels and threads beside every document. A message can point at a cell range, a paragraph or a slide.",
        },
        sketch: {
          verb: "Sketch",
          editor: "Notes and boards",
          description:
            "Markdown notes with live preview, and an infinite board for stickies, shapes and connectors. Imports Miro boards.",
        },
      },
    },
    agents: {
      title: "Ask an AI agent for the finished document",
      sub: "Connect Claude, ChatGPT or another AI agent to one workspace. It builds docs, sheets, slides and forms and answers review comments, in the same documents your team has open.",
      worksWith: "Works with",
      anyClient: "any MCP client",
      examplesLabel: "What you can ask for",
      examples: {
        plan: {
          prompt: "“Draft a project plan from my meeting notes”",
          result:
            "A structured doc with headings, a timeline and action items, ready for your team to edit.",
        },
        budget: {
          prompt: "“Build a budget sheet from this CSV with a chart”",
          result:
            "A formatted sheet with number formats, totals and a chart, ready to share.",
        },
        deck: {
          prompt: "“Turn this doc into a 6-slide deck”",
          result:
            "A deck built on the theme's layouts, with speaker notes on every slide.",
        },
      },
      pointsLabel: "How agents stay in check",
      points: {
        scope: {
          title: "Sees only what you can",
          description:
            "It acts as you, in the one workspace you pick, and opens only what your role allows. Signed in, it only reads until you approve writing; with an API key, it gets just the scopes you gave the key.",
        },
        live: {
          title: "Works where you can watch",
          description:
            "Its edits arrive live, like a teammate's, and merge with what people are typing. Claude and ChatGPT ask before it deletes, overwrites or sends anything.",
        },
        labeled: {
          title: "Labeled and reversible",
          description:
            "A version an agent saves reads “By you via Claude” in version history, and you can restore any earlier one.",
        },
      },
      addToClaude: "Add to Claude",
      learnMore: "See what agents can do →",
    },
    developer: {
      title: "Build on the same live documents",
      sub: "An MCP server, a REST API, a CLI and webhooks all work on the documents your team has open, so a script, a bot or an agent works alongside people.",
      tablist: "Developer integration examples",
      tabs: {
        mcp: "Read the MCP server guide →",
        rest: "View full API documentation →",
        cli: "View CLI documentation →",
      },
      integrations: {
        mcp: {
          title: "Remote MCP server",
          description:
            "api.wafflebase.io/mcp, or /mcp on your own server, with OAuth or a scoped API key",
        },
        bots: {
          title: "Bots in chat",
          description:
            "@mention a bot in a channel and your Claude Code session answers in the thread",
        },
        webhooks: {
          title: "Outbound webhooks",
          description:
            "Get a signed request when a document, folder or member changes, then fetch what changed",
        },
        llms: {
          title: "Docs an agent can read",
          description:
            "Every docs page is also plain Markdown, indexed in llms.txt",
        },
      },
    },
    own: {
      title: "Yours to run, read and change",
      sub: "Use wafflebase.io, or run the whole stack on your own servers: every editor, the backend, and the MCP server your agents connect to. The source lives in one public repository.",
      selfHost: "Read the self-host guide",
      star: "Star on GitHub",
      contribute: "Contribute →",
      factsLabel: "Wafflebase by the numbers",
      facts: {
        functions: "spreadsheet functions",
        editors: "editors in one workspace",
        agentTools: "tools your AI agents can call",
        themes: "built-in slide themes",
      },
      license: "Apache-2.0 licensed, the whole stack",
    },
    routes: {
      title: "What do you want to do?",
      sub: "Pick the path that fits. Each one starts in the docs.",
      rows: {
        team: {
          goal: "Edit with my team",
          description: "Make a workspace, invite people and edit together.",
          link: "Getting started",
        },
        agent: {
          goal: "Connect my AI agent",
          description:
            "Add Wafflebase to Claude, ChatGPT or Claude Code, and see what it can build.",
          link: "AI agents guide",
        },
        build: {
          goal: "Build an integration",
          description: "The REST API, CLI, MCP tools, bots and webhooks.",
          link: "Developer docs",
        },
        host: {
          goal: "Run my own server",
          description:
            "Run the frontend, backend, Yorkie, PostgreSQL and storage on your infrastructure.",
          link: "Self-hosting guide",
        },
      },
    },
    chat: {
      title: "Talk about the work where the work is",
      sub: "A message can point at a cell range, a paragraph or a slide, and it opens the document right there with the conversation beside it.",
      tablist: "Chat in Wafflebase",
      scrolls: (label: string) => `${label} screenshot, scrolls sideways`,
      scenes: {
        beside: {
          label: "Beside the document",
          shortLabel: "Document",
          alt: "A Wafflebase spreadsheet with a cell range selected and the chat panel docked on the right, where teammates discuss that range in a thread.",
          caption:
            "Send a selected range to a channel. Its card opens the sheet at that range, with the conversation docked beside it.",
        },
        channel: {
          label: "In the channel",
          shortLabel: "Channel",
          alt: "The #q4-planning channel: a message carries a document card that names the range it points to, with reactions under it, a thread open on the right and teammates' presence dots.",
          caption:
            "A shared document arrives as a card that names the range or slide it points to, with reactions and threads around it.",
        },
        bot: {
          label: "With a bot",
          shortLabel: "Bot",
          alt: "A thread where a teammate mentions a bot to summarize Q4 variance, and the bot, marked with a Bot badge, replies with a document card.",
          caption:
            "Mention a bot connected to your Claude Code session. The session does the work and the bot replies in the thread.",
        },
      },
      specifics: {
        channels: {
          title: "Channels, threads and mentions",
          description:
            "Public and private channels, direct messages, threads, @mentions and reactions",
        },
        files: {
          title: "Files become documents",
          description:
            "A file dropped into a conversation is saved to the workspace, and the channel's Files list shows every document shared in it",
        },
        discussed: {
          title: "See where a document is discussed",
          description:
            "The documents list names the channel a document was shared in, and opens it with that conversation beside it",
        },
        search: {
          title: "Jump anywhere, search every conversation",
          description:
            "⌘K or Ctrl+K jumps to any channel or person, and searches the messages in every conversation you're in",
        },
      },
    },
  },
  ko: {
    jobs: {
      title: "첫 숫자부터 마지막 발표 자료까지",
      sub: "편집기 여섯 개가 채팅과 함께 한 워크스페이스에 있고, 같은 공유 링크, 댓글, 버전 기록을 씁니다. 그래서 스프레드시트에서 문서로, 문서에서 발표 자료로 내보내기 없이 이어집니다.",
      replacesLabel: "대신하는 도구",
      listLabel: "워크스페이스로 하는 일",
      templates: "템플릿에서 바로 시작하기 →",
      rows: {
        model: {
          verb: "계산",
          editor: "스프레드시트",
          description:
            "Google Sheets와 호환되는 440개 이상의 함수, 차트와 피벗 테이블, PostgreSQL에서 바로 읽어 오는 SQL 탭. XLSX, CSV, JSON, Parquet을 열고, XLSX나 CSV로 내보냅니다.",
        },
        write: {
          verb: "작성",
          editor: "문서",
          description:
            "표, 머리글과 바닥글, 인라인 댓글과 @멘션을 지원하는 페이지 단위 문서. DOCX와 한글(HWP, HWPX) 파일을 열고, DOCX, HWPX, PDF로 내보냅니다.",
        },
        present: {
          verb: "발표",
          editor: "프레젠테이션",
          description:
            "테마 23개, 도형 137개, 애니메이션, 전체 화면 발표 모드. PPTX를 열고, PPTX나 PDF로 내보냅니다.",
        },
        collect: {
          verb: "수집",
          editor: "폼",
          description:
            "워크스페이스 안팎의 사람들에게 폼을 공유하세요. 모든 응답이 스프레드시트의 행으로 쌓이고, 정렬하고 차트로 그리고 댓글을 달 수 있습니다.",
        },
        discuss: {
          verb: "논의",
          editor: "채팅",
          description:
            "모든 문서 옆의 채널과 스레드. 메시지에 셀 범위, 단락, 슬라이드를 걸 수 있습니다.",
        },
        sketch: {
          verb: "구상",
          editor: "노트와 보드",
          description:
            "실시간 미리보기가 있는 Markdown 노트, 스티커와 도형과 연결선을 놓는 무한 보드. Miro 보드도 가져옵니다.",
        },
      },
    },
    agents: {
      title: "AI 에이전트에게 맡기면 문서가 완성됩니다",
      sub: "Claude, ChatGPT 같은 AI 에이전트를 워크스페이스 하나에 연결하세요. 문서, 스프레드시트, 프레젠테이션, 폼을 만들고 검토 댓글에 답합니다. 모두 팀이 열어 둔 바로 그 문서에서 이루어집니다.",
      worksWith: "연결할 수 있는 도구",
      anyClient: "기타 MCP 클라이언트",
      examplesLabel: "이렇게 부탁할 수 있습니다",
      examples: {
        plan: {
          prompt: "“회의록으로 프로젝트 계획서 초안을 써 줘”",
          result:
            "제목, 일정, 할 일이 정리된 문서가 만들어지고, 팀이 바로 고칠 수 있습니다.",
        },
        budget: {
          prompt: "“이 CSV로 차트가 들어간 예산 시트를 만들어 줘”",
          result:
            "숫자 서식과 합계, 차트까지 갖춘 시트가 바로 공유할 수 있게 준비됩니다.",
        },
        deck: {
          prompt: "“이 문서를 슬라이드 6장짜리 발표 자료로 바꿔 줘”",
          result:
            "테마 레이아웃을 쓴 프레젠테이션이 슬라이드마다 발표자 노트와 함께 만들어집니다.",
        },
      },
      pointsLabel: "에이전트를 안전하게 쓰는 방법",
      points: {
        scope: {
          title: "내가 볼 수 있는 것만 봅니다",
          description:
            "에이전트는 내가 고른 워크스페이스 하나에서 나로서 일하고, 내 역할로 열 수 있는 것만 엽니다. 로그인으로 연결하면 쓰기를 승인하기 전에는 읽기만 하고, API 키로 연결하면 키에 준 권한만 갖습니다.",
        },
        live: {
          title: "보는 앞에서 일합니다",
          description:
            "에이전트의 편집은 팀원의 편집처럼 실시간으로 들어오고, 사람들이 입력하는 내용과 합쳐집니다. 삭제, 덮어쓰기, 보내기 전에는 Claude나 ChatGPT가 먼저 묻습니다.",
        },
        labeled: {
          title: "표시되고, 되돌릴 수 있습니다",
          description:
            "에이전트가 저장한 버전은 버전 기록에 “Claude에서 내가 만든 버전”으로 표시되고, 어떤 이전 버전으로든 되돌릴 수 있습니다.",
        },
      },
      addToClaude: "Claude에 추가",
      learnMore: "에이전트로 할 수 있는 일 보기 →",
    },
    developer: {
      title: "같은 라이브 문서 위에서 개발하세요",
      sub: "MCP 서버, REST API, CLI, 웹훅이 모두 팀이 열어 둔 문서를 그대로 다룹니다. 스크립트, 봇, 에이전트가 사람과 같은 문서에서 일합니다.",
      tablist: "개발자 연동 예시",
      tabs: {
        mcp: "MCP 서버 안내 보기 →",
        rest: "전체 API 문서 보기 →",
        cli: "CLI 문서 보기 →",
      },
      integrations: {
        mcp: {
          title: "원격 MCP 서버",
          description:
            "api.wafflebase.io/mcp 또는 우리 서버의 /mcp. OAuth나 범위를 지정한 API 키로 연결합니다",
        },
        bots: {
          title: "채팅 속 봇",
          description:
            "채널에서 봇을 @멘션하면 Claude Code 세션이 스레드에서 답합니다",
        },
        webhooks: {
          title: "발신 웹훅",
          description:
            "문서, 폴더, 멤버가 바뀌면 서명된 요청을 받고, 바뀐 내용을 가져오세요",
        },
        llms: {
          title: "에이전트가 읽는 문서",
          description:
            "모든 문서 페이지를 Markdown으로도 제공하고, llms.txt에 목록을 둡니다",
        },
      },
    },
    own: {
      title: "운영도, 코드도 우리 손에",
      sub: "wafflebase.io를 쓰거나, 모든 편집기와 백엔드, 에이전트가 연결하는 MCP 서버까지 전체 스택을 우리 서버에서 운영하세요. 소스는 하나의 공개 저장소에 있습니다.",
      selfHost: "직접 설치 안내 보기",
      star: "GitHub에서 Star 누르기",
      contribute: "기여하기 →",
      factsLabel: "숫자로 보는 Wafflebase",
      facts: {
        functions: "스프레드시트 함수",
        editors: "한 워크스페이스의 편집기",
        agentTools: "AI 에이전트가 쓸 수 있는 도구",
        themes: "기본 제공 슬라이드 테마",
      },
      license: "전체 스택이 Apache-2.0 라이선스입니다",
    },
    routes: {
      title: "무엇을 하고 싶으세요?",
      sub: "맞는 길을 고르세요. 모두 문서에서 시작합니다.",
      rows: {
        team: {
          goal: "팀과 함께 편집하기",
          description: "워크스페이스를 만들고, 사람을 초대하고, 함께 편집합니다.",
          link: "시작하기",
        },
        agent: {
          goal: "AI 에이전트 연결하기",
          description:
            "Claude, ChatGPT, Claude Code에 Wafflebase를 추가하고, 무엇을 만들 수 있는지 봅니다.",
          link: "AI 에이전트 안내",
        },
        build: {
          goal: "연동 개발하기",
          description: "REST API, CLI, MCP 도구, 봇, 웹훅.",
          link: "개발자 문서",
        },
        host: {
          goal: "우리 서버에서 운영하기",
          description:
            "프론트엔드, 백엔드, Yorkie, PostgreSQL, 스토리지를 우리 인프라에서 운영합니다.",
          link: "직접 설치 안내",
        },
      },
    },
    chat: {
      title: "작업하는 곳에서 바로 이야기하세요",
      sub: "메시지에 셀 범위, 단락, 슬라이드를 걸 수 있고, 누르면 그 위치의 문서가 대화 옆에 열립니다.",
      tablist: "Wafflebase의 채팅",
      scrolls: (label: string) => `${label} 스크린샷, 가로로 스크롤됩니다`,
      scenes: {
        beside: {
          label: "문서 옆에서",
          shortLabel: "문서",
          alt: "셀 범위가 선택된 Wafflebase 스프레드시트. 오른쪽에 고정된 채팅 패널에서 팀원들이 그 범위를 스레드로 논의하고 있습니다.",
          caption:
            "선택한 범위를 채널로 보내세요. 카드를 열면 그 범위의 스프레드시트가 대화와 함께 열립니다.",
        },
        channel: {
          label: "채널에서",
          shortLabel: "채널",
          alt: "#q4-planning 채널. 메시지에 가리키는 범위가 표시된 문서 카드가 있고, 아래에 반응이, 오른쪽에 열린 스레드와 팀원 접속 표시가 있습니다.",
          caption:
            "공유한 문서는 범위나 슬라이드가 표시된 카드로 올라오고, 그 아래에 반응과 스레드가 달립니다.",
        },
        bot: {
          label: "봇과 함께",
          shortLabel: "봇",
          alt: "팀원이 봇을 멘션해 4분기 편차를 요약해 달라고 요청하고, Bot 배지가 붙은 봇이 문서 카드로 답하는 스레드.",
          caption:
            "Claude Code 세션에 연결된 봇을 멘션하세요. 세션이 작업을 처리하고 봇이 스레드에 답합니다.",
        },
      },
      specifics: {
        channels: {
          title: "채널, 스레드, 멘션",
          description:
            "공개 및 비공개 채널, 다이렉트 메시지, 스레드, @멘션, 반응",
        },
        files: {
          title: "파일이 문서가 됩니다",
          description:
            "대화에 올린 파일은 워크스페이스에 저장되고, 채널의 파일 목록에 그 채널에서 공유된 모든 문서가 표시됩니다",
        },
        discussed: {
          title: "문서를 어디서 이야기하는지 확인",
          description:
            "문서 목록에 문서가 공유된 채널이 표시되고, 열면 그 대화가 옆에 함께 열립니다",
        },
        search: {
          title: "어디로든 이동하고 모든 대화 검색",
          description:
            "⌘K 또는 Ctrl+K로 어떤 채널이나 사람에게든 이동하고, 참여 중인 모든 대화의 메시지를 검색합니다",
        },
      },
    },
  },
});
