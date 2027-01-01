import { defineMessages } from "@wafflebase/core/i18n";

/**
 * Copy for the comparison pages (`/compare/*`). Verdicts and sources are
 * data in `compare-data.ts`; competitor names come from `pages.ts`, so no
 * string here is a bare brand name. Every competitor note restates what
 * that competitor's own site said when last checked (January 2027).
 */
export const compareMessages = defineMessages({
  en: {
    lastChecked: "Last checked: January 2027",
    sourcesTitle: "Sources, checked January 2027",
    sourcesNote:
      "Every claim about another product comes from its own website or documentation. Where we could not confirm something, we left the row out. Spotted something out of date? Open an issue on GitHub.",
    reportIssue: "Open an issue",
    feature: "Feature",
    verdict: {
      yes: "Yes",
      no: "No",
      partial: "Partial",
    },
    pickWafflebase: "Pick Wafflebase if",
    pickThem: (name: string) => `Pick ${name} if`,
    tableTitle: "Side by side",
    pageTitle: (name: string) => `Wafflebase or ${name}?`,
    browserTitle: (name: string) => `Wafflebase or ${name}? — Wafflebase`,
    ctaTitle: "Try it on your own terms",
    ctaSub:
      "Start a workspace on wafflebase.io, or run the same app on your own servers.",
    start: "Start a workspace",
    selfHost: "Self-host it",
    otherComparisons: "Other comparisons",
    allComparisons: "All comparisons",
    footerColumn: "Compare",
    index: {
      browserTitle: "How Wafflebase compares — Wafflebase",
      title: "How Wafflebase compares",
      sub: "Side-by-side notes on Wafflebase and the suites teams most often weigh it against. Each page says who should pick which, including where the other product is stronger.",
      read: (name: string) => `Wafflebase or ${name}`,
    },
    groups: {
      ownership: "Hosting, license and administration",
      editors: "Editors and files",
      together: "Working together",
      agents: "AI agents and developers",
      apps: "Apps and the rest of the suite",
    },
    rows: {
      selfHost: "Run it on your own servers",
      license: "License and price",
      admin: "Single sign-on and audit log",
      sheets: "Spreadsheets",
      docs: "Paged documents",
      slides: "Slide decks",
      notes: "Markdown notes",
      wiki: "Wiki pages and databases",
      board: "Whiteboard",
      forms: "Forms",
      officeFiles: "Microsoft Office files",
      hangul: "Hangul files (HWP, HWPX)",
      coediting: "Real-time co-editing",
      chat: "Chat beside documents",
      offline: "Offline editing",
      mcp: "AI agents through MCP",
      builtinAi: "Built-in AI assistant",
      api: "API and automation",
      apps: "Desktop and mobile apps",
      mailCalendar: "Email and calendar",
    },
    wafflebase: {
      selfHost:
        "One command starts the whole suite with Docker, or use the Helm chart on Kubernetes. Or use wafflebase.io.",
      license: "Open source under Apache-2.0; self-hosting costs nothing.",
      admin:
        "An audit log for workspace owners; on your own server, one OpenID Connect provider, for sign-in in the browser. No SAML.",
      sheets:
        "446 functions, charts, pivot tables, and a SQL tab that queries PostgreSQL.",
      docs: "Pages, footnotes, headers and footers; DOCX import and export, and PDF export.",
      slides: "23 themes, presentation mode; PPTX import and export.",
      notes: "A Markdown editor with live preview; imports and exports .md files.",
      wiki: "Folders of documents and notes; no linked databases or database views.",
      board: "Infinite canvas with stickies, shapes and connectors; imports Miro boards.",
      forms: "Responses arrive as rows in a sheet.",
      officeFiles:
        "Imports and exports XLSX, DOCX and PPTX; pivot tables are exported to XLSX as values.",
      hangul:
        "Opens HWP and HWPX in Docs and exports HWPX, but not HWP. Charts are dropped and columns become one.",
      coediting: "Live edits and version history in every editor; comments in sheets, docs, slides and boards.",
      chat: "Channels and DMs beside every document; send a cell range, text or slide to a channel. Off until a workspace owner turns it on.",
      offline: "Documents need a connection to the server.",
      mcp: "Built-in MCP server for Claude, ChatGPT and Claude Code, served from your own deployment.",
      builtinAi: "None; connect the agent you already use.",
      api: "REST API, a CLI and webhooks.",
      apps: "Mac and iPhone/iPad apps; Android uses the phone layout in the browser.",
      mailCalendar: "Not part of Wafflebase.",
    },
    pages: {
      "google-workspace": {
        sub: "Both are full office suites with real-time co-editing. The difference is who runs it, and how much else comes with it.",
        pickWafflebase: [
          "Your documents have to stay on servers you run.",
          "You want people and AI agents editing the same live document through an MCP server on your own deployment.",
          "You want sheets, docs, slides, notes, a whiteboard, forms and chat under one open-source license you can read and change.",
        ],
        pickThem: [
          "You want email, calendar, video meetings and storage on the same plan.",
          "You need a long-established product: Wafflebase is pre-1.0 and has no offline editing.",
          "Nobody on your team wants to run a server.",
        ],
        them: {
          selfHost:
            "Google hosts it. Business Standard and up can pick a data region (US or Europe).",
          license:
            "Business plans from $7 to $22 per user a month (US, annual); anyone with a Google Account can use Docs.",
          admin:
            "Single sign-on with your own identity provider, and log event reports on every Business plan.",
          sheets: "Google Sheets.",
          docs: "Google Docs.",
          slides: "Google Slides.",
          notes: "Docs opens and co-edits .md files without converting them.",
          board:
            "Jamboard ended on December 31, 2024; Google points to partner whiteboards.",
          forms: "Google Forms, on every plan.",
          officeFiles:
            "Opens, edits and converts Office files; macros are not supported.",
          coediting: "Live edits and comments.",
          chat: "Google Chat is included.",
          offline: "In Chrome or Edge, with the Google Docs Offline extension.",
          mcp: "Google Workspace MCP servers for Docs, Sheets, Slides, Drive and more, hosted by Google.",
          builtinAi:
            "Gemini in Docs, Sheets and Slides from Business Standard up; not on Business Starter.",
          api: "REST APIs, Apps Script, and Drive push notifications.",
          apps: "Mobile apps for phones and tablets; on a computer the editors run in a browser.",
          mailCalendar: "Gmail, Calendar, Meet and Drive.",
        },
      },
      onlyoffice: {
        sub: "Both are open-source suites you can host yourself. ONLYOFFICE is built around Office-format editors, with apps for rooms, forms and AI agents; Wafflebase puts notes, a whiteboard, forms and chat in one workspace with its editors.",
        pickWafflebase: [
          "You want Markdown notes, a whiteboard and team channels in the same workspace as the editors.",
          "You want AI agents editing alongside people through an MCP server that ships with the app.",
          "You prefer the Apache-2.0 license to the AGPL.",
        ],
        pickThem: [
          "Word, Excel and PowerPoint fidelity comes first: ONLYOFFICE is built around DOCX, XLSX and PPTX.",
          "You need free desktop editors for Windows, macOS and Linux, Android apps, or offline work.",
          "You want to add editors to Nextcloud, Seafile or another system you already run.",
        ],
        them: {
          selfHost:
            "Docs Community, Enterprise and Developer run on your own servers; Rooms also comes as a cloud service.",
          license:
            "Community Edition under AGPL v3; Enterprise and Developer editions are commercial.",
          admin:
            "SAML single sign-on and audit logs in ONLYOFFICE Rooms; in the cloud, single sign-on needs the Business plan.",
          sheets: "450+ functions and pivot tables.",
          docs: "Word processing, built around DOCX.",
          slides: "Presentation editor, built around PPTX.",
          forms: "Form building and filling, including fillable PDFs.",
          officeFiles: "Native support for DOCX, XLSX and PPTX.",
          hangul:
            "Opens HWP and HWPX by converting them; saves as DOCX, PDF and other formats, not back to HWP or HWPX.",
          coediting:
            "Fast mode shows others' changes live; Strict mode shows them on save.",
          chat: "Chat is built into the editors.",
          offline: "The desktop editors work on local files.",
          mcp: "ONLYOFFICE MCP server, as a hosted service or self-hosted.",
          builtinAi:
            "AI tools in the editors and an AI agents app, with a cloud or local model you choose; the open-source edition installs the AI tools separately.",
          api: "Docs API and WOPI for embedding, plus 50+ ready connectors.",
          apps: "Free desktop editors for Windows, macOS and Linux; iOS and Android apps.",
        },
      },
      notion: {
        sub: "Notion is a connected workspace of pages and databases. Wafflebase is an office suite of spreadsheets, documents and decks. Many teams need one more than the other.",
        pickWafflebase: [
          "You need real spreadsheets with cell formulas, paged documents and full slide decks.",
          "You have to host it yourself.",
          "You want chat and AI agents working in the same live documents as your team.",
        ],
        pickThem: [
          "Your team runs on a wiki with linked databases and many views of the same data.",
          "You want a hosted product with Mac, Windows, iOS and Android apps, and offline pages in those apps.",
          "You want Notion Calendar beside your pages.",
        ],
        them: {
          selfHost:
            "Notion hosts it. Enterprise can choose a data region (US, EU, Japan or Korea).",
          license:
            "A free plan, then Plus, Business and Enterprise plans priced per seat.",
          admin: "SAML single sign-on from Business up; the audit log is on Enterprise only.",
          sheets:
            "Databases with formula properties that work on named properties, not a cell grid.",
          slides:
            "Presentation Mode (beta, paid plans) splits a page into slides; no speaker notes.",
          wiki: "Databases with table, board, timeline, calendar, list, gallery and chart views.",
          forms: "Notion Forms, unlimited on the free plan.",
          officeFiles: "Imports Word files, and Excel as a database by way of CSV or a ZIP.",
          hangul: "HWP files are listed as not importable.",
          coediting:
            "Unlimited simultaneous editors; page history from 7 days (Free) to 90 (Business).",
          offline: "In the desktop and mobile apps, not in a web browser.",
          mcp: "Notion MCP, hosted by Notion.",
          builtinAi: "Notion AI is included from Business up; Free and Plus get a trial.",
          api: "The Notion API, with webhooks.",
          apps: "macOS, Windows, iOS and Android.",
          mailCalendar: "Notion Calendar. Notion Mail shut down in September 2026.",
        },
      },
    },
  },
  ko: {
    lastChecked: "최종 확인: 2027년 1월",
    sourcesTitle: "출처 (2027년 1월 확인)",
    sourcesNote:
      "다른 제품에 대한 내용은 모두 그 제품의 공식 웹사이트나 문서에서 확인했습니다. 확인할 수 없는 항목은 표에서 뺐습니다. 바뀐 내용을 발견하면 GitHub에 이슈를 남겨 주세요.",
    reportIssue: "이슈 남기기",
    feature: "항목",
    verdict: {
      yes: "예",
      no: "아니요",
      partial: "일부",
    },
    pickWafflebase: "Wafflebase 쪽이 맞는 경우",
    pickThem: (name: string) => `${name} 쪽이 맞는 경우`,
    tableTitle: "나란히 비교",
    pageTitle: (name: string) => `Wafflebase와 ${name}, 무엇을 고를까요?`,
    browserTitle: (name: string) => `Wafflebase와 ${name} 비교 — Wafflebase`,
    ctaTitle: "원하는 방식으로 써 보세요",
    ctaSub:
      "wafflebase.io에서 워크스페이스를 시작하거나, 같은 앱을 직접 운영하는 서버에서 실행하세요.",
    start: "워크스페이스 시작하기",
    selfHost: "직접 호스팅하기",
    otherComparisons: "다른 비교",
    allComparisons: "전체 비교",
    footerColumn: "비교",
    index: {
      browserTitle: "Wafflebase 비교 — Wafflebase",
      title: "Wafflebase 비교",
      sub: "팀이 Wafflebase와 함께 가장 많이 검토하는 제품들을 나란히 정리했습니다. 각 페이지는 누가 어떤 제품을 고르면 좋은지, 상대 제품이 더 나은 점까지 함께 적었습니다.",
      read: (name: string) => `Wafflebase와 ${name}`,
    },
    groups: {
      ownership: "호스팅, 라이선스, 관리",
      editors: "편집기와 파일",
      together: "함께 일하기",
      agents: "AI 에이전트와 개발자",
      apps: "앱과 그 밖의 도구",
    },
    rows: {
      selfHost: "직접 운영하는 서버에서 실행",
      license: "라이선스와 가격",
      admin: "통합 로그인(SSO)과 감사 로그",
      sheets: "스프레드시트",
      docs: "페이지가 있는 문서",
      slides: "슬라이드",
      notes: "마크다운 노트",
      wiki: "위키 페이지와 데이터베이스",
      board: "화이트보드",
      forms: "설문지",
      officeFiles: "Microsoft Office 파일",
      hangul: "한글 파일(HWP, HWPX)",
      coediting: "실시간 공동 편집",
      chat: "문서 옆 채팅",
      offline: "오프라인 편집",
      mcp: "MCP로 연결하는 AI 에이전트",
      builtinAi: "내장 AI 어시스턴트",
      api: "API와 자동화",
      apps: "데스크톱·모바일 앱",
      mailCalendar: "메일과 캘린더",
    },
    wafflebase: {
      selfHost:
        "명령 하나로 Docker에서 전체를 실행하거나, Kubernetes에서 Helm 차트를 씁니다. wafflebase.io를 써도 됩니다.",
      license: "Apache-2.0 오픈소스이며, 직접 호스팅은 무료입니다.",
      admin:
        "워크스페이스 소유자용 감사 로그가 있습니다. 직접 운영하는 서버에서는 OpenID Connect 제공자 하나로 브라우저에서 로그인할 수 있습니다. SAML은 지원하지 않습니다.",
      sheets:
        "446개 함수, 차트, 피벗 테이블, PostgreSQL을 조회하는 SQL 탭.",
      docs: "페이지, 각주, 머리글과 바닥글, DOCX 가져오기와 내보내기, PDF 내보내기.",
      slides: "테마 23종, 프레젠테이션 모드, PPTX 가져오기와 내보내기.",
      notes: "실시간 미리보기가 있는 마크다운 편집기. .md 파일을 가져오고 내보냅니다.",
      wiki: "문서와 노트를 폴더로 정리합니다. 연결형 데이터베이스나 데이터베이스 뷰는 없습니다.",
      board: "스티커 메모, 도형, 연결선이 있는 무한 캔버스. Miro 보드를 가져올 수 있습니다.",
      forms: "응답이 시트의 행으로 들어옵니다.",
      officeFiles:
        "XLSX, DOCX, PPTX를 가져오고 내보냅니다. 피벗 테이블은 XLSX에 값으로 저장됩니다.",
      hangul:
        "HWP와 HWPX를 문서로 열고 HWPX로 내보냅니다. HWP로는 내보낼 수 없습니다. 차트는 빠지고 다단은 한 단이 됩니다.",
      coediting: "모든 편집기에서 실시간 편집과 버전 기록. 댓글은 시트, 문서, 슬라이드, 보드에서 됩니다.",
      chat: "모든 문서 옆의 채널과 DM. 셀 범위, 텍스트, 슬라이드를 채널로 보낼 수 있습니다. 워크스페이스 소유자가 켜야 쓸 수 있습니다.",
      offline: "문서를 열려면 서버에 연결되어 있어야 합니다.",
      mcp: "Claude, ChatGPT, Claude Code용 MCP 서버가 내장되어 직접 운영하는 서버에서 제공됩니다.",
      builtinAi: "없습니다. 이미 쓰는 에이전트를 연결합니다.",
      api: "REST API, CLI, 웹훅.",
      apps: "Mac 앱과 iPhone·iPad 앱. Android에서는 브라우저의 휴대폰 레이아웃을 씁니다.",
      mailCalendar: "Wafflebase에는 없습니다.",
    },
    pages: {
      "google-workspace": {
        sub: "둘 다 실시간 공동 편집이 되는 오피스 제품군입니다. 차이는 누가 운영하느냐, 그리고 무엇이 함께 딸려 오느냐입니다.",
        pickWafflebase: [
          "문서를 반드시 직접 운영하는 서버에 두어야 할 때.",
          "직접 운영하는 서버의 MCP 서버를 통해 사람과 AI 에이전트가 같은 문서를 실시간으로 편집하길 원할 때.",
          "시트, 문서, 슬라이드, 노트, 화이트보드, 설문지, 채팅을 읽고 고칠 수 있는 하나의 오픈소스 라이선스로 쓰고 싶을 때.",
        ],
        pickThem: [
          "메일, 캘린더, 화상 회의, 저장공간을 한 요금제로 쓰고 싶을 때.",
          "오래 검증된 제품이 필요할 때. Wafflebase는 1.0 이전이고, 오프라인 편집이 없습니다.",
          "팀에 서버를 운영할 사람이 없을 때.",
        ],
        them: {
          selfHost:
            "Google이 호스팅합니다. Business Standard 이상은 데이터 리전(미국 또는 유럽)을 고를 수 있습니다.",
          license:
            "비즈니스 요금제는 사용자당 월 $7~$22(미국, 연간 약정). Google 계정이 있으면 누구나 Docs를 쓸 수 있습니다.",
          admin:
            "자체 ID 제공자를 쓰는 통합 로그인과, 모든 Business 요금제의 로그 이벤트 보고서.",
          sheets: "Google Sheets를 제공합니다.",
          docs: "Google Docs를 제공합니다.",
          slides: "Google Slides를 제공합니다.",
          notes: "Docs에서 .md 파일을 변환하지 않고 열어 함께 편집합니다.",
          board:
            "Jamboard는 2024년 12월 31일에 종료되었고, Google은 파트너 화이트보드를 안내합니다.",
          forms: "모든 요금제에 Google Forms가 있습니다.",
          officeFiles:
            "Office 파일을 열고, 편집하고, 변환합니다. 매크로는 지원하지 않습니다.",
          coediting: "실시간 편집과 댓글.",
          chat: "Google Chat이 포함되어 있습니다.",
          offline: "Chrome이나 Edge에서 Google Docs 오프라인 확장 프로그램과 함께.",
          mcp: "Google이 호스팅하는 Docs, Sheets, Slides, Drive 등의 Google Workspace MCP 서버.",
          builtinAi:
            "Business Standard 이상에서 Docs, Sheets, Slides의 Gemini. Business Starter에는 없습니다.",
          api: "REST API, Apps Script, Drive 푸시 알림.",
          apps: "휴대폰과 태블릿용 모바일 앱이 있고, 컴퓨터에서는 편집기를 브라우저에서 씁니다.",
          mailCalendar: "Gmail, Calendar, Meet, Drive.",
        },
      },
      onlyoffice: {
        sub: "둘 다 직접 호스팅할 수 있는 오픈소스 제품군입니다. ONLYOFFICE는 Office 형식 편집기를 중심으로 룸, 양식, AI 에이전트 앱을 더하고, Wafflebase는 편집기와 같은 워크스페이스에 노트, 화이트보드, 설문지, 채팅을 둡니다.",
        pickWafflebase: [
          "편집기와 같은 워크스페이스에서 마크다운 노트, 화이트보드, 팀 채널을 쓰고 싶을 때.",
          "앱에 함께 들어 있는 MCP 서버로 AI 에이전트가 사람과 나란히 편집하길 원할 때.",
          "AGPL보다 Apache-2.0 라이선스를 선호할 때.",
        ],
        pickThem: [
          "Word, Excel, PowerPoint 호환성이 가장 중요할 때. ONLYOFFICE는 DOCX, XLSX, PPTX를 중심으로 만들어졌습니다.",
          "Windows, macOS, Linux용 무료 데스크톱 편집기, Android 앱, 오프라인 작업이 필요할 때.",
          "이미 운영 중인 Nextcloud, Seafile 같은 시스템에 편집기를 붙이고 싶을 때.",
        ],
        them: {
          selfHost:
            "Docs Community, Enterprise, Developer는 자체 서버에서 실행됩니다. Rooms는 클라우드 서비스로도 제공됩니다.",
          license:
            "Community Edition은 AGPL v3이고, Enterprise와 Developer 에디션은 상용입니다.",
          admin:
            "ONLYOFFICE Rooms에서 SAML 통합 로그인과 감사 로그를 제공합니다. 클라우드에서 통합 로그인은 Business 요금제가 필요합니다.",
          sheets: "450개 이상의 함수와 피벗 테이블.",
          docs: "DOCX 중심의 문서 편집기.",
          slides: "PPTX 중심의 프레젠테이션 편집기.",
          forms: "작성 가능한 PDF를 포함한 양식 만들기와 작성.",
          officeFiles: "DOCX, XLSX, PPTX를 기본 형식으로 지원합니다.",
          hangul:
            "HWP와 HWPX를 변환해서 엽니다. DOCX, PDF 등으로 저장하고, HWP나 HWPX로는 저장하지 않습니다.",
          coediting:
            "빠른 모드는 다른 사람의 변경을 실시간으로, 엄격 모드는 저장할 때 보여 줍니다.",
          chat: "편집기 안에 채팅이 있습니다.",
          offline: "데스크톱 편집기로 로컬 파일을 편집합니다.",
          mcp: "호스팅 서비스나 자체 호스팅으로 쓰는 ONLYOFFICE MCP 서버.",
          builtinAi:
            "편집기의 AI 도구와 AI 에이전트 앱. 클라우드나 로컬 모델을 골라 씁니다. 오픈소스 에디션에는 AI 도구를 따로 설치합니다.",
          api: "임베드용 Docs API와 WOPI, 50개 이상의 커넥터.",
          apps: "Windows, macOS, Linux용 무료 데스크톱 편집기와 iOS, Android 앱.",
        },
      },
      notion: {
        sub: "Notion은 페이지와 데이터베이스로 이어진 워크스페이스이고, Wafflebase는 스프레드시트, 문서, 슬라이드의 오피스 제품군입니다. 많은 팀에는 둘 중 하나가 더 필요합니다.",
        pickWafflebase: [
          "셀 수식이 있는 진짜 스프레드시트, 페이지가 있는 문서, 완전한 슬라이드가 필요할 때.",
          "직접 호스팅해야 할 때.",
          "채팅과 AI 에이전트가 팀과 같은 실시간 문서에서 일하길 원할 때.",
        ],
        pickThem: [
          "연결된 데이터베이스와 같은 데이터의 여러 뷰로 이루어진 위키가 팀의 중심일 때.",
          "Mac, Windows, iOS, Android 앱이 있고, 그 앱에서 오프라인으로 페이지를 쓸 수 있는 호스팅 제품을 원할 때.",
          "페이지 옆에서 Notion Calendar를 쓰고 싶을 때.",
        ],
        them: {
          selfHost:
            "Notion이 호스팅합니다. Enterprise는 데이터 리전(미국, EU, 일본, 한국)을 고를 수 있습니다.",
          license:
            "무료 요금제가 있고, Plus, Business, Enterprise는 좌석당 요금입니다.",
          admin: "SAML 통합 로그인은 Business 이상, 감사 로그는 Enterprise에서만.",
          sheets:
            "이름 붙은 속성으로 계산하는 수식 속성이 있는 데이터베이스. 셀 격자는 아닙니다.",
          slides:
            "프레젠테이션 모드(베타, 유료 요금제)가 페이지를 슬라이드로 나눕니다. 발표자 노트는 없습니다.",
          wiki: "표, 보드, 타임라인, 캘린더, 리스트, 갤러리, 차트 뷰가 있는 데이터베이스.",
          forms: "무료 요금제에서도 무제한으로 쓰는 Notion Forms.",
          officeFiles: "Word 파일을 가져옵니다. Excel은 CSV나 ZIP으로 데이터베이스가 됩니다.",
          hangul: "가져올 수 없는 파일로 HWP를 명시하고 있습니다.",
          coediting:
            "동시 편집 인원 제한 없음. 페이지 기록은 7일(Free)부터 90일(Business)까지.",
          offline: "데스크톱과 모바일 앱에서 되고, 웹 브라우저에서는 안 됩니다.",
          mcp: "Notion이 호스팅하는 Notion MCP.",
          builtinAi: "Business 이상에 Notion AI가 포함되고, Free와 Plus는 체험판입니다.",
          api: "웹훅을 지원하는 Notion API.",
          apps: "macOS, Windows, iOS, Android.",
          mailCalendar: "Notion Calendar. Notion Mail은 2026년 9월에 종료되었습니다.",
        },
      },
    },
  },
});
