import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The public brand pages' chrome — nav, footer, 404 — plus the landing
 * page's hero, live demo and apps row.
 */
export const homeMessages = defineMessages({
  en: {
    pageTitle: "Wafflebase — your team and its AI agents in the same live document",
    notFound: {
      pageTitle: "Page not found — Wafflebase",
      title: "Page not found",
      home: "Go to Wafflebase",
      body: "This link does not lead anywhere. It may be mistyped, or the page has moved.",
    },
    nav: {
      features: "Features",
      agents: "Agents",
      templates: "Templates",
      documentation: "Documentation",
      goToWorkspace: "Go to workspace",
      signIn: "Sign in",
      toggleMenu: "Toggle menu",
    },
    theme: {
      toLight: "Switch to light mode",
      toDark: "Switch to dark mode",
    },
    footer: {
      tagline:
        "Self-hosted collaborative spreadsheets, documents, presentations, notes, and boards, with team chat, real-time editing and a REST API for automation.",
      language: "Language",
      languageFailed:
        "Couldn't save the language: this browser is blocking site data.",
      columns: {
        product: "Product",
        community: "Community",
        project: "Project",
      },
      links: {
        features: "Features",
        apps: "Apps",
        chat: "Chat",
        documentation: "Documentation",
        issues: "Issues",
        license: "License (Apache-2.0)",
        changelog: "Changelog",
        contributing: "Contributing",
      } as Record<string, string>,
    },
    hero: {
      titleLead: "Your team and its AI agents,",
      titleEmphasis: "in the same live document,",
      titleTail: "on servers you own.",
      sub: "Sheets, docs, slides and forms your team edits in real time, while Claude or ChatGPT works in the same file. Open source, so you choose where it runs.",
      ctaLabel: "Get started",
      goToWorkspace: "Go to workspace →",
      start: "Start a workspace →",
      connectAgent: "Connect an AI agent",
      selfHost: "Self-host",
      deployModes: "Use it on wafflebase.io or on your own servers",
      github: "Apache-2.0 on GitHub",
      alsoMac: "Also on Mac, iPhone and iPad →",
      alsoIos: "Also on iPhone and iPad →",
    },
    demo: {
      title: "Try it live",
      sub: "Edit a cell, a paragraph or a slide. These are real Wafflebase documents running in your browser, the same kind a connected agent edits while your team has them open.",
      tablist: "Live demo surface",
      tabs: {
        sheet: { label: "Spreadsheet", shortLabel: "Sheet" },
        doc: { label: "Word processor", shortLabel: "Doc" },
        slides: { label: "Presentation", shortLabel: "Slides" },
      },
      frames: {
        sheet: "Wafflebase live demo spreadsheet",
        doc: "Wafflebase live demo document",
        slides: "Wafflebase live demo presentation",
      },
      tips: {
        sheet:
          "Tip: double-click a cell to edit. Totals recompute on the same engine.",
        doc: "Tip: edit any paragraph or heading. Changes sync in real time.",
        slides: "Tip: arrow keys navigate. ⌘/Ctrl+Enter presents.",
      },
      copy: "Copy to my workspace",
      copyHint: "Sign in and get your own editable copy.",
      loading: "Loading demo…",
      unavailable: "Demo unavailable. Try refreshing the page.",
    },
    apps: {
      title: "On your Mac, iPhone and iPad",
      sub: "The apps open wafflebase.io or your team's own server.",
      androidNote:
        "There is no app for this phone yet. Wafflebase works in its browser.",
      ios: "iPhone and iPad",
      iosRequirement: "iOS 16.4 or later",
      iosSignIn: "Sign in with GitHub or Apple",
      appStore: "Download on the App Store",
      macRequirement: "Apple silicon and Intel",
      downloadOnMac: "Download it on a Mac",
      downloadMac: "Download for macOS",
      windowsLinux: "Windows and Linux",
      comingLater: "Coming later",
      iosGuide: "iPhone and iPad guide →",
      macGuide: "Mac install notes →",
      ipadAlt: "Wafflebase on an iPad in landscape, with the desktop layout",
      iphoneAlt: "Wafflebase chat on an iPhone, in the phone layout",
    },
  },
  ko: {
    pageTitle: "Wafflebase — 팀과 AI 에이전트가 함께 쓰는 라이브 문서",
    notFound: {
      pageTitle: "페이지를 찾을 수 없음 — Wafflebase",
      title: "페이지를 찾을 수 없습니다",
      home: "Wafflebase로 이동",
      body: "이 주소에 해당하는 페이지가 없습니다. 주소가 틀렸거나 페이지가 옮겨졌을 수 있습니다.",
    },
    nav: {
      features: "기능",
      agents: "에이전트",
      templates: "템플릿",
      documentation: "문서",
      goToWorkspace: "워크스페이스로 이동",
      signIn: "로그인",
      toggleMenu: "메뉴 열기/닫기",
    },
    theme: {
      toLight: "라이트 모드로 전환",
      toDark: "다크 모드로 전환",
    },
    footer: {
      tagline:
        "직접 설치해 쓰는 협업용 스프레드시트, 문서, 프레젠테이션, 노트, 보드. 팀 채팅과 실시간 편집, 자동화용 REST API까지 갖췄습니다.",
      language: "언어",
      languageFailed:
        "이 브라우저가 사이트 데이터 저장을 막고 있어 언어를 저장하지 못했습니다.",
      columns: {
        product: "제품",
        community: "커뮤니티",
        project: "프로젝트",
      },
      links: {
        features: "기능",
        apps: "앱",
        chat: "채팅",
        documentation: "문서",
        issues: "이슈",
        license: "라이선스 (Apache-2.0)",
        changelog: "변경 기록",
        contributing: "기여하기",
      },
    },
    hero: {
      titleLead: "팀과 AI 에이전트가 함께 쓰는",
      titleEmphasis: "하나의 라이브 문서,",
      titleTail: "우리 서버 위에서.",
      sub: "팀이 실시간으로 함께 편집하는 스프레드시트, 문서, 프레젠테이션, 폼. Claude나 ChatGPT도 같은 파일에서 일합니다. 오픈 소스라 어디서 운영할지 직접 정합니다.",
      ctaLabel: "시작하기",
      goToWorkspace: "워크스페이스로 이동 →",
      start: "워크스페이스 시작하기 →",
      connectAgent: "AI 에이전트 연결하기",
      selfHost: "직접 설치하기",
      deployModes: "wafflebase.io에서 쓰거나 우리 서버에 설치하세요",
      github: "GitHub의 Apache-2.0 소스",
      alsoMac: "Mac, iPhone, iPad에서도 사용 가능 →",
      alsoIos: "iPhone, iPad에서도 사용 가능 →",
    },
    demo: {
      title: "직접 사용해 보세요",
      sub: "셀, 단락, 슬라이드를 직접 고쳐 보세요. 브라우저에서 실행되는 실제 Wafflebase 문서이며, 연결된 에이전트도 팀이 열어 둔 이런 문서를 그대로 편집합니다.",
      tablist: "라이브 데모 화면",
      tabs: {
        sheet: { label: "스프레드시트", shortLabel: "시트" },
        doc: { label: "워드 프로세서", shortLabel: "문서" },
        slides: { label: "프레젠테이션", shortLabel: "슬라이드" },
      },
      frames: {
        sheet: "Wafflebase 라이브 데모 스프레드시트",
        doc: "Wafflebase 라이브 데모 문서",
        slides: "Wafflebase 라이브 데모 프레젠테이션",
      },
      tips: {
        sheet:
          "팁: 셀을 두 번 클릭해 고쳐 보세요. 합계는 앱과 같은 엔진이 다시 계산합니다.",
        doc: "팁: 단락이나 제목을 아무거나 고쳐 보세요. 바뀐 내용은 실시간으로 동기화됩니다.",
        slides: "팁: 화살표 키로 이동하고 ⌘/Ctrl+Enter로 발표합니다.",
      },
      copy: "내 워크스페이스로 복사",
      copyHint: "로그인하면 편집 가능한 사본을 받을 수 있습니다.",
      loading: "데모를 불러오는 중…",
      unavailable: "데모를 사용할 수 없습니다. 페이지를 새로고침해 보세요.",
    },
    apps: {
      title: "Mac, iPhone, iPad에서",
      sub: "앱에서 wafflebase.io나 팀 서버에 바로 접속합니다.",
      androidNote:
        "이 휴대폰용 앱은 아직 없습니다. 브라우저에서 Wafflebase를 사용할 수 있습니다.",
      ios: "iPhone 및 iPad",
      iosRequirement: "iOS 16.4 이상",
      iosSignIn: "GitHub 또는 Apple로 로그인",
      appStore: "App Store에서 다운로드",
      macRequirement: "Apple 실리콘 및 Intel",
      downloadOnMac: "Mac에서 다운로드하세요",
      downloadMac: "macOS용 다운로드",
      windowsLinux: "Windows 및 Linux",
      comingLater: "추후 지원 예정",
      iosGuide: "iPhone 및 iPad 안내 →",
      macGuide: "Mac 설치 안내 →",
      ipadAlt: "가로 방향 iPad에서 데스크톱 레이아웃으로 표시된 Wafflebase",
      iphoneAlt: "iPhone에서 휴대폰 레이아웃으로 표시된 Wafflebase 채팅",
    },
  },
});
