import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The landing page's content sections: features, chat, use cases, interop,
 * the comparison table, AI agents, developers and open source.
 */
export const homeSectionsMessages = defineMessages({
  en: {
    features: {
      title: "Sheets, docs, slides, notes, boards and chat in one workspace",
      sub: "Every sheet, doc, deck, note and board shares the same sharing links and version history, with the team's chat beside it.",
      hero: {
        sync: {
          title: "Real-time collaboration",
          description:
            "Every editor syncs through Yorkie CRDTs, so simultaneous edits to a sheet, doc, deck, note or board merge without conflicts.",
        },
        embed: {
          title: "REST API and CLI",
          description:
            "Read and write cells, render a doc as Markdown, or let an agent edit the same document your team has open.",
        },
        reactive: {
          title: "Self-hosted and open source",
          description:
            "Run the whole stack on your own infrastructure, and your documents stay there.",
        },
      },
      secondary: {
        formulas: {
          title: "Google Sheets-compatible formulas",
          description:
            "440+ functions, including SUM, VLOOKUP and IF, plus cross-sheet references",
        },
        charts: {
          title: "Charts, pivots and live data",
          description:
            "Visualize, aggregate, and query PostgreSQL or an Iceberg/Delta lakehouse",
        },
        docs: {
          title: "Page-based document editor",
          description:
            "Paginated editor with rich tables, page breaks, and headers/footers",
        },
        comments: {
          title: "Comments, mentions and spell check",
          description: "Inline threads, @mentions, and live spell checking",
        },
        themes: {
          title: "Themes, layouts and shapes",
          description:
            "23 built-in themes, Google-Slides-parity layouts, 137 shapes and 4 connector types",
        },
        animations: {
          title: "Animations and presentation mode",
          description:
            "Object and slide animations plus a full-screen keyboard-driven player",
        },
        notes: {
          title: "Markdown notes and infinite boards",
          description:
            "A Markdown editor with live preview, and a boundless pan-and-zoom canvas",
        },
        templates: {
          title: "Templates, PDFs and files",
          description:
            "Publish any document as a template, and keep PDFs, images and other files beside it",
        },
        chat: {
          title: "Chat in every editor",
          description:
            "Open a channel beside any document, and send a cell range, a paragraph or a slide to it",
        },
        search: {
          title: "Title search across the workspace",
          description: "Find any document by its title, in every folder at once",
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
        location: {
          title: "Know which document someone is in",
          description:
            "A profile card shows the document a teammate has open, one click away. Anyone can turn it off for themselves",
        },
        search: {
          title: "Jump anywhere, search every conversation",
          description:
            "⌘K or Ctrl+K jumps to any channel or person, and searches the messages in every conversation you're in",
        },
        keyboard: {
          title: "Keyboard-first catch-up",
          description:
            "Step through unread channels, mark them read, and reply, react or edit without leaving the keyboard",
        },
      },
    },
    useCases: {
      title: "Three jobs it handles",
      sub: "Query your own database instead of exporting CSVs, keep decks on your own servers, and roll a document back to the version you named.",
      readDocs: "Read the docs →",
      items: {
        database: {
          title: "Replace the 'export to Excel, edit, paste back' loop",
          body: "A SQL tab reads straight from PostgreSQL into a read-only grid, right beside your editable tabs. Press Execute for fresh rows instead of exporting another CSV.",
        },
        brand: {
          title: "Ship the deck on your brand, not Google's",
          body: "Four-tier theme system, Google-Slides-parity layouts, and a self-hosted store, so your team's decks live where your data lives.",
        },
        history: {
          title: "Roll the spec back to the version everyone signed off on",
          body: "Every sheet, doc, slide, note and board keeps a dated timeline of its 50 most recent versions. Name the current state as you ship it; restoring an older one saves today's state first.",
        },
      },
    },
    interop: {
      title: "Bring Office files in, take them back out",
      sub: "XLSX imports keep their styles, and Sheets also reads CSV, JSON and Parquet. Docs and Slides export back to DOCX and PPTX, or to PDF.",
      import: "Import",
      importCaption: "Open existing files directly",
      export: "Export",
      exportCaption: "Download in standard formats",
      targets: {
        sheets: "Sheets",
        docs: "Docs",
        slides: "Slides",
      } as Record<string, string>,
    },
    why: {
      title: "How it compares with Google Workspace",
      sub: "Both edit spreadsheets, documents and presentations together in real time, with chat beside them. Only Wafflebase runs on your own servers.",
      rows: {
        suite: "Spreadsheets, documents and presentations",
        coediting: "Real-time co-editing and comments",
        chat: "Chat built into the documents",
        agentsLive: "AI agents edit alongside people in real time",
        selfHosted: "Runs on servers you control",
        agentsMcp:
          "An MCP server you host, for Claude, ChatGPT and other AI agents",
        apps: "Apps for Mac, iPhone and iPad that open your own server",
        source: "Source code you can read and change",
      },
    },
    agents: {
      title: "Ask an AI agent for the finished document",
      sub: "Connect Claude, ChatGPT or another AI agent to your workspace. It builds docs, sheets, slides, notes, boards and forms, starts from templates and answers review comments, in the same documents your team has open.",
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
        readOnly: {
          title: "Read only by default",
          description: "You choose what an agent may do when you connect it.",
        },
        confirm: {
          title: "Asks before it acts",
          description:
            "Claude or ChatGPT checks with you before anything is sent, deleted or overwritten.",
        },
        labeled: {
          title: "Its versions are labeled",
          description:
            "A version an agent saves reads “By you via Claude” in version history, and you can restore an earlier one.",
        },
      },
      addToClaude: "Add to Claude",
      learnMore: "See what agents can do →",
      connectOther: "Using ChatGPT or another agent? Connect it →",
    },
    developer: {
      title: "Script it with the REST API and CLI",
      sub: "The wafflebase CLI and the /api/v1 endpoints edit the same documents your team has open, so a script or an agent works alongside people.",
      tablist: "Developer integration examples",
      tabs: {
        rest: "View full API documentation →",
        cli: "View CLI documentation →",
      },
      integrations: {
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
      },
    },
    openSource: {
      title: "The whole suite is open source",
      sub: "Every editor, the backend, the apps and the CLI live in one public repository. Issues, pull requests and forks are open to anyone.",
      selfHosted: "Self-hosted",
      star: "Star on GitHub",
      contribute: "Contribute →",
    },
    repoMap: {
      packages: "Packages in the repository",
      caption:
        "The repository holds five editor engines, the backend, the web app, the macOS and iOS app shells, the CLI, and a shared core package.",
      groups: {
        editors: "Editors",
        server: "Server and apps",
        tools: "Tools",
      },
      roles: {
        sheets: "Spreadsheet engine",
        docs: "Word processor",
        slides: "Presentations",
        notes: "Markdown notes",
        board: "Infinite canvas",
        backend: "NestJS API",
        frontend: "React web app",
        desktop: "macOS and iOS shells",
        cli: "Terminal and agents",
        core: "Shared tokens",
      } as Record<string, string>,
    },
  },
  ko: {
    features: {
      title: "스프레드시트, 문서, 프레젠테이션, 노트, 보드, 채팅을 한 워크스페이스에서",
      sub: "어떤 문서든 공유 링크와 버전 기록이 같은 방식으로 동작하고, 팀 채팅이 바로 옆에 있습니다.",
      hero: {
        sync: {
          title: "실시간 공동 작업",
          description:
            "모든 편집기가 Yorkie CRDT로 동기화되어 스프레드시트, 문서, 프레젠테이션, 노트, 보드를 동시에 편집해도 충돌 없이 병합됩니다.",
        },
        embed: {
          title: "REST API와 CLI",
          description:
            "셀을 읽고 쓰거나 문서를 Markdown으로 받고, 팀이 열어 둔 문서를 에이전트가 그대로 편집하게 할 수 있습니다.",
        },
        reactive: {
          title: "직접 설치하는 오픈 소스",
          description:
            "전체 스택을 우리 인프라에서 돌리고, 문서도 그 안에 둡니다.",
        },
      },
      secondary: {
        formulas: {
          title: "Google Sheets와 호환되는 수식",
          description:
            "SUM, VLOOKUP, IF를 포함한 440개 이상의 함수와 시트 간 참조",
        },
        charts: {
          title: "차트, 피벗, 실시간 데이터",
          description:
            "시각화와 집계, PostgreSQL과 Iceberg/Delta 레이크하우스 쿼리",
        },
        docs: {
          title: "페이지 기반 문서 편집기",
          description:
            "표, 페이지 나누기, 머리글/바닥글을 지원하는 페이지 단위 편집기",
        },
        comments: {
          title: "댓글, 멘션, 맞춤법 검사",
          description: "인라인 스레드, @멘션, 실시간 맞춤법 검사",
        },
        themes: {
          title: "테마, 레이아웃, 도형",
          description:
            "기본 테마 23개, Google Slides 수준의 레이아웃, 도형 137개와 연결선 4종",
        },
        animations: {
          title: "애니메이션과 발표 모드",
          description:
            "개체와 슬라이드 애니메이션, 키보드로 조작하는 전체 화면 플레이어",
        },
        notes: {
          title: "Markdown 노트와 무한 보드",
          description:
            "실시간 미리보기가 있는 Markdown 편집기와 끝없이 이동하고 확대할 수 있는 캔버스",
        },
        templates: {
          title: "템플릿, PDF, 파일",
          description:
            "어떤 문서든 템플릿으로 게시하고, PDF와 이미지 등 파일을 함께 보관하세요",
        },
        chat: {
          title: "모든 편집기 안의 채팅",
          description:
            "어떤 문서 옆에서든 채널을 열고 셀 범위, 단락, 슬라이드를 바로 보낼 수 있습니다",
        },
        search: {
          title: "워크스페이스 전체 제목 검색",
          description: "모든 폴더에서 한 번에 제목으로 문서를 찾습니다",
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
          alt: "팀원이 봇을 멘션해 4분기 차이를 요약해 달라고 요청하고, Bot 배지가 붙은 봇이 문서 카드로 답하는 스레드.",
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
        location: {
          title: "팀원이 어떤 문서에 있는지 확인",
          description:
            "프로필 카드에 팀원이 열어 둔 문서가 보여 한 번에 이동할 수 있습니다. 원하지 않으면 각자 끌 수 있습니다",
        },
        search: {
          title: "어디로든 이동하고 모든 대화 검색",
          description:
            "⌘K 또는 Ctrl+K로 어떤 채널이나 사람에게든 이동하고, 참여 중인 모든 대화의 메시지를 검색합니다",
        },
        keyboard: {
          title: "키보드로 빠르게 따라잡기",
          description:
            "읽지 않은 채널을 차례로 살펴보고 읽음으로 표시하며, 키보드에서 손을 떼지 않고 답글, 반응, 수정을 할 수 있습니다",
        },
      },
    },
    useCases: {
      title: "이런 일에 씁니다",
      sub: "CSV를 내보내는 대신 자체 데이터베이스를 쿼리하고, 프레젠테이션을 자체 서버에 두고, 이름을 붙인 버전으로 문서를 되돌리세요.",
      readDocs: "문서 읽기 →",
      items: {
        database: {
          title: "'Excel로 내보내고, 편집하고, 다시 붙여넣는' 반복 끝내기",
          body: "SQL 탭이 PostgreSQL에서 바로 읽은 데이터를 편집 가능한 탭 옆의 읽기 전용 그리드에 보여 줍니다. CSV를 또 내보내는 대신 실행을 눌러 최신 행을 가져오세요.",
        },
        brand: {
          title: "Google이 아닌 우리 브랜드로 프레젠테이션 만들기",
          body: "4단계 테마 시스템, Google Slides 수준의 레이아웃, 직접 호스팅하는 저장소로 팀의 프레젠테이션을 데이터와 같은 곳에 둡니다.",
        },
        history: {
          title: "모두 동의한 버전으로 기획서 되돌리기",
          body: "모든 스프레드시트, 문서, 슬라이드, 노트, 보드는 최근 50개 버전을 날짜별로 기록합니다. 출시할 때 현재 버전에 이름을 붙여 두고, 이전 버전을 복원하면 지금 상태가 먼저 저장됩니다.",
        },
      },
    },
    interop: {
      title: "Office 파일을 그대로 가져오고 내보내세요",
      sub: "XLSX를 가져와도 서식이 유지되고, 스프레드시트는 CSV, JSON, Parquet도 읽습니다. 문서와 프레젠테이션은 DOCX와 PPTX, 또는 PDF로 내보낼 수 있습니다.",
      import: "가져오기",
      importCaption: "기존 파일을 바로 엽니다",
      export: "내보내기",
      exportCaption: "표준 형식으로 다운로드합니다",
      targets: {
        sheets: "스프레드시트",
        docs: "문서",
        slides: "프레젠테이션",
      },
    },
    why: {
      title: "Google Workspace와 비교",
      sub: "둘 다 스프레드시트, 문서, 프레젠테이션을 실시간으로 함께 편집하고 채팅도 옆에 있습니다. 자체 서버에서 실행되는 것은 Wafflebase뿐입니다.",
      rows: {
        suite: "스프레드시트, 문서, 프레젠테이션",
        coediting: "실시간 공동 편집과 댓글",
        chat: "문서에 내장된 채팅",
        agentsLive: "AI 에이전트가 사람과 실시간으로 함께 편집",
        selfHosted: "직접 관리하는 서버에서 실행",
        agentsMcp: "Claude, ChatGPT 등 AI 에이전트용 MCP 서버를 직접 운영",
        apps: "자체 서버를 여는 Mac, iPhone, iPad 앱",
        source: "읽고 수정할 수 있는 소스 코드",
      },
    },
    agents: {
      title: "AI 에이전트에게 맡기면 문서가 완성됩니다",
      sub: "Claude, ChatGPT 같은 AI 에이전트를 워크스페이스에 연결하세요. 문서, 스프레드시트, 프레젠테이션, 노트, 보드, 폼을 만들고, 템플릿에서 시작하고, 검토 댓글에 답합니다. 모두 팀이 열어 둔 바로 그 문서에서 이루어집니다.",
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
        readOnly: {
          title: "기본값은 읽기 전용",
          description: "연결할 때 에이전트가 할 수 있는 일을 직접 고릅니다.",
        },
        confirm: {
          title: "실행하기 전에 먼저 묻습니다",
          description:
            "보내기, 삭제, 덮어쓰기 전에는 Claude나 ChatGPT가 먼저 확인을 받습니다.",
        },
        labeled: {
          title: "에이전트가 저장한 버전은 표시됩니다",
          description:
            "에이전트가 저장한 버전은 버전 기록에 “Claude에서 내가 만든 버전”으로 표시되고, 이전 버전으로 되돌릴 수 있습니다.",
        },
      },
      addToClaude: "Claude에 추가",
      learnMore: "에이전트로 할 수 있는 일 보기 →",
      connectOther: "ChatGPT나 다른 에이전트를 쓰시나요? 연결하기 →",
    },
    developer: {
      title: "REST API와 CLI로 자동화하세요",
      sub: "wafflebase CLI와 /api/v1 엔드포인트는 팀이 열어 둔 문서를 그대로 편집합니다. 스크립트와 에이전트가 사람과 같은 문서에서 일합니다.",
      tablist: "개발자 연동 예시",
      tabs: {
        rest: "전체 API 문서 보기 →",
        cli: "CLI 문서 보기 →",
      },
      integrations: {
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
      },
    },
    openSource: {
      title: "제품 전체가 오픈 소스입니다",
      sub: "모든 편집기, 백엔드, 앱, CLI가 하나의 공개 저장소에 있습니다. 이슈, 풀 리퀘스트, 포크 모두 누구에게나 열려 있습니다.",
      selfHosted: "직접 호스팅",
      star: "GitHub에서 Star 누르기",
      contribute: "기여하기 →",
    },
    repoMap: {
      packages: "저장소의 패키지",
      caption:
        "저장소에는 편집기 엔진 다섯 개, 백엔드, 웹 앱, macOS 및 iOS 앱 셸, CLI, 공용 core 패키지가 있습니다.",
      groups: {
        editors: "편집기",
        server: "서버와 앱",
        tools: "도구",
      },
      roles: {
        sheets: "스프레드시트 엔진",
        docs: "워드 프로세서",
        slides: "프레젠테이션",
        notes: "Markdown 노트",
        board: "무한 캔버스",
        backend: "NestJS API 서버",
        frontend: "React 웹 앱",
        desktop: "macOS 및 iOS 셸",
        cli: "터미널과 에이전트",
        core: "공용 토큰",
      },
    },
  },
});
