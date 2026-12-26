import { defineMessages } from "@wafflebase/core/i18n";

/** Account settings: the panel, its sections, and the dialog around it. */
export const settingsMessages = defineMessages({
  en: {
    retry: "Retry",
    cancel: "Cancel",
    closeButton: "Close",
    connectedApps: {
      title: "Connected apps",
      description:
        "Apps and AI assistants you've allowed to use your Wafflebase. Each one can reach only the workspace you picked, at the access level you chose.",
      loadFailed: "Couldn't load your connected apps.",
      empty:
        "No apps connected yet. When you connect an assistant such as Muse, Claude or ChatGPT to Wafflebase, it shows up here.",
      disconnected: (app: string) => `Disconnected ${app}`,
      disconnectFailed: "Couldn't disconnect the app. Try again.",
      readWrite: "Read & write",
      readOnly: "Read only",
      connected: (date: string) => `Connected ${date}`,
      lastUsed: (date: string) => `Last used ${date}`,
      neverUsed: "Never used",
      disconnectLabel: (app: string, workspace: string) =>
        `Disconnect ${app} from ${workspace}`,
      disconnect: "Disconnect",
      disconnecting: "Disconnecting…",
      confirmTitle: (app: string) => `Disconnect ${app}?`,
      confirmBody: (app: string | null, workspace: string | null) =>
        `${app ?? "The app"} loses access to ${workspace ?? "the workspace"} right away. To use it again, connect it again from the app.`,
    },
    blocked: {
      title: "Blocked users",
      description:
        "People you block can't send you direct messages, and their messages and comments are hidden for you. Block someone from the menu on one of their chat messages.",
      loadFailed: "Couldn't load your blocked users.",
      empty: "You haven't blocked anyone.",
      unblocked: (name: string) => `Unblocked ${name}`,
      unblockFailed: "Couldn't unblock them. Try again.",
      unblock: "Unblock",
    },
    deleteAccount: {
      title: "Delete account",
      heading: "Delete your account",
      summary:
        "Permanently deletes your account and the workspaces only you are in. This can't be undone.",
      failed: "Couldn't delete your account. Try again in a moment.",
      dialogDescription:
        "This permanently deletes your account. It can't be undone.",
      checking: "Checking what this affects",
      checkFailed:
        "Couldn't check what deleting your account affects. Close this and try again in a moment.",
      blocked:
        "You're the only owner of these workspaces, and other people are in them. Invite another owner, or remove the other members, before you delete your account:",
      deleted:
        "Deleted with all their documents, because only you are in them:",
      left: "You'll leave these. What you created there stays with the workspace:",
      // One sentence around the bold email; each language orders its parts.
      confirm: { before: "Type ", after: " to confirm:" },
      deleting: "Deleting…",
    },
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
      hancomNotice:
        "Hangul import is based on Hancom's published .hwp format.",
    },
    appearance: {
      mode: "Mode",
      modeHint: "Light, dark, or match your system.",
      theme: "Theme",
      themeHint: "Colors the sidebar and window frame. Editors follow the mode.",
      textSize: "Text size",
      textSizeHint:
        "Menus, lists and chat. Documents have their own zoom.",
      modes: {
        light: "Light",
        dark: "Dark",
        system: "System",
      },
      themes: {
        maple: "Maple",
        plum: "Plum",
        blueberry: "Blueberry",
        lagoon: "Lagoon",
        matcha: "Matcha",
        mint: "Mint",
        honey: "Honey",
        cinnamon: "Cinnamon",
        strawberry: "Strawberry",
        lavender: "Lavender",
        espresso: "Espresso",
        "earl-grey": "Earl Grey",
        midnight: "Midnight",
      } as Record<string, string>,
    },
    language: {
      label: "Display language",
      hint: "The language of menus, buttons and messages. Changing it reloads the page.",
      saveFailed:
        "Couldn't save the language: this browser is blocking site data. Allow site data for this site and try again.",
    },
    dates: {
      label: "Date display format",
      hint: "How the Modified and Created columns are shown in document lists. Hovering a date always reveals the full date and time.",
      relative: (sample: string) => `Relative (${sample})`,
      exact: (sample: string) => `Exact date (${sample})`,
    },
  },
  ko: {
    retry: "다시 시도",
    cancel: "취소",
    closeButton: "닫기",
    connectedApps: {
      title: "연결된 앱",
      description:
        "내 Wafflebase를 사용하도록 허용한 앱과 AI 어시스턴트입니다. 각 앱은 내가 선택한 워크스페이스에만, 선택한 액세스 수준으로 접근할 수 있습니다.",
      loadFailed: "연결된 앱을 불러오지 못했습니다.",
      empty:
        "아직 연결된 앱이 없습니다. Muse, Claude, ChatGPT 같은 어시스턴트를 Wafflebase에 연결하면 여기에 표시됩니다.",
      disconnected: (app: string) => `${app} 연결을 해제했습니다`,
      disconnectFailed: "앱 연결을 해제하지 못했습니다. 다시 시도하세요.",
      readWrite: "읽기 및 쓰기",
      readOnly: "읽기 전용",
      connected: (date: string) => `${date} 연결됨`,
      lastUsed: (date: string) => `마지막 사용 ${date}`,
      neverUsed: "사용한 적 없음",
      disconnectLabel: (app: string, workspace: string) =>
        `${workspace}에서 ${app} 연결 해제`,
      disconnect: "연결 해제",
      disconnecting: "연결 해제하는 중…",
      confirmTitle: (app: string) => `${app} 연결을 해제하시겠습니까?`,
      confirmBody: (app: string | null, workspace: string | null) =>
        `${app ?? "앱"}은(는) ${workspace ?? "워크스페이스"}에 즉시 액세스할 수 없게 됩니다. 다시 사용하려면 앱에서 다시 연결하세요.`,
    },
    blocked: {
      title: "차단한 사용자",
      description:
        "차단한 사람은 내게 다이렉트 메시지를 보낼 수 없으며, 그 사람의 메시지와 댓글은 내게 숨겨집니다. 차단하려면 그 사람의 채팅 메시지 메뉴를 사용하세요.",
      loadFailed: "차단한 사용자를 불러오지 못했습니다.",
      empty: "차단한 사용자가 없습니다.",
      unblocked: (name: string) => `${name} 님의 차단을 해제했습니다`,
      unblockFailed: "차단을 해제하지 못했습니다. 다시 시도하세요.",
      unblock: "차단 해제",
    },
    deleteAccount: {
      title: "계정 삭제",
      heading: "내 계정 삭제",
      summary:
        "계정과 나만 속한 워크스페이스를 영구 삭제합니다. 되돌릴 수 없습니다.",
      failed: "계정을 삭제하지 못했습니다. 잠시 후 다시 시도하세요.",
      dialogDescription: "계정이 영구 삭제됩니다. 되돌릴 수 없습니다.",
      checking: "영향을 받는 항목 확인 중",
      checkFailed:
        "계정 삭제 시 영향을 받는 항목을 확인하지 못했습니다. 이 창을 닫고 잠시 후 다시 시도하세요.",
      blocked:
        "다음 워크스페이스의 유일한 소유자이며 다른 멤버가 있습니다. 계정을 삭제하기 전에 다른 소유자를 초대하거나 다른 멤버를 내보내세요.",
      deleted: "나만 속해 있으므로 모든 문서와 함께 삭제됩니다:",
      left: "다음 워크스페이스에서 나가게 됩니다. 내가 만든 항목은 워크스페이스에 남습니다:",
      confirm: { before: "확인하려면 ", after: "을(를) 입력하세요:" },
      deleting: "삭제하는 중…",
    },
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
      documentation: "도움말",
      support: "지원",
      privacy: "개인정보처리방침",
      terms: "이용약관",
      version: (version: string) => `Wafflebase v${version}`,
      hancomNotice:
        "본 제품은 한글과컴퓨터의 한글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.",
    },
    appearance: {
      mode: "모드",
      modeHint: "라이트, 다크 또는 시스템 설정에 맞춥니다.",
      theme: "테마",
      themeHint: "사이드바와 창 테두리의 색입니다. 편집기는 모드를 따릅니다.",
      textSize: "글자 크기",
      textSizeHint:
        "메뉴, 목록, 채팅의 글자 크기입니다. 문서 내용은 문서의 확대/축소로 조절하세요.",
      modes: {
        light: "라이트",
        dark: "다크",
        system: "시스템",
      },
      themes: {
        maple: "메이플",
        plum: "플럼",
        blueberry: "블루베리",
        lagoon: "라군",
        matcha: "말차",
        mint: "민트",
        honey: "허니",
        cinnamon: "시나몬",
        strawberry: "스트로베리",
        lavender: "라벤더",
        espresso: "에스프레소",
        "earl-grey": "얼그레이",
        midnight: "미드나잇",
      },
    },
    language: {
      label: "표시 언어",
      hint: "메뉴, 버튼, 메시지에 쓰이는 언어입니다. 바꾸면 페이지를 다시 불러옵니다.",
      saveFailed:
        "이 브라우저가 사이트 데이터 저장을 막고 있어 언어를 저장하지 못했습니다. 사이트 데이터를 허용한 뒤 다시 시도하세요.",
    },
    dates: {
      label: "날짜 표시 형식",
      hint: "문서 목록의 수정일과 생성일을 보여 주는 방식입니다. 날짜 위에 마우스를 올리면 전체 날짜와 시간이 표시됩니다.",
      relative: (sample: string) => `상대 시간 (${sample})`,
      exact: (sample: string) => `정확한 날짜 (${sample})`,
    },
  },
});
