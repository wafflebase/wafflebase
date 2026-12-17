import { defineMessages } from "@wafflebase/core/i18n";

/** Account settings: the panel, its sections, and the dialog around it. */
export const settingsMessages = defineMessages({
  en: {
    title: "Settings",
    close: "Close settings",
    groups: {
      account: "Account",
      app: "App",
    },
    sections: {
      account: "Account",
      "connected-apps": "Connected apps",
      privacy: "Privacy",
      appearance: "Appearance",
      language: "Language",
      dates: "Dates",
    },
    footer: {
      label: "Help and legal",
      documentation: "Documentation",
      support: "Support",
      privacy: "Privacy",
      terms: "Terms",
      version: (version: string) => `Wafflebase v${version}`,
    },
    appearance: {
      mode: "Mode",
      modeHint: "Light, dark, or match your system.",
      theme: "Theme",
      themeHint: "Colors the sidebar and window frame. Editors follow the mode.",
    },
    language: {
      label: "Display language",
      hint: "The language of menus, buttons and messages. Changing it reloads the page.",
      system: (name: string) => `Match browser (${name})`,
      saveFailed: "Couldn't save the language on this browser.",
    },
    dates: {
      label: "Date display format",
      hint: "How the Modified and Created columns are shown in document lists. Hovering a date always reveals the full date and time.",
      relative: (sample: string) => `Relative (${sample})`,
      exact: (sample: string) => `Exact date (${sample})`,
    },
  },
  ko: {
    title: "설정",
    close: "설정 닫기",
    groups: {
      account: "계정",
      app: "앱",
    },
    sections: {
      account: "계정",
      "connected-apps": "연결된 앱",
      privacy: "개인정보",
      appearance: "화면 스타일",
      language: "언어",
      dates: "날짜",
    },
    footer: {
      label: "도움말 및 약관",
      documentation: "문서",
      support: "지원",
      privacy: "개인정보처리방침",
      terms: "이용약관",
      version: (version: string) => `Wafflebase v${version}`,
    },
    appearance: {
      mode: "모드",
      modeHint: "라이트, 다크 또는 시스템 설정에 맞춥니다.",
      theme: "테마",
      themeHint: "사이드바와 창 테두리의 색입니다. 편집기는 모드를 따릅니다.",
    },
    language: {
      label: "표시 언어",
      hint: "메뉴, 버튼, 메시지에 쓰이는 언어입니다. 바꾸면 페이지를 다시 불러옵니다.",
      system: (name: string) => `브라우저 설정 따르기 (${name})`,
      saveFailed: "이 브라우저에 언어 설정을 저장하지 못했습니다.",
    },
    dates: {
      label: "날짜 표시 형식",
      hint: "문서 목록의 수정일과 생성일을 보여 주는 방식입니다. 날짜 위에 마우스를 올리면 전체 날짜와 시간이 표시됩니다.",
      relative: (sample: string) => `상대 시간 (${sample})`,
      exact: (sample: string) => `정확한 날짜 (${sample})`,
    },
  },
});
