import { defineMessages } from "@wafflebase/core/i18n";

/** The OAuth consent page that connects an app to a workspace. */
export const consentMessages = defineMessages({
  en: {
    pageTitle: "Connect an app — Wafflebase",
    framedTitle: "Open this page directly",
    framedBody:
      "For your security, connecting an app can't be done inside another page. Open Wafflebase in its own tab and try again.",
    loadFailedTitle: "Couldn't load this request",
    tryAgain: "Try again",
    loadFailedBody:
      "Wafflebase couldn't be reached. Check your connection and try again.",
    expiredTitle: "This request has expired",
    goHome: "Go to Wafflebase",
    expiredBody:
      "Connection requests last a few minutes and work once. Go back to the app you were connecting and start again.",
    wantsAccess: (client: string) => `${client} wants to access your Wafflebase`,
    redirectNote: "After you decide, you'll be sent to",
    loopbackWarning:
      "This app runs on your computer. Only approve if you just started it yourself.",
    // One sentence around a link; each language orders its own parts.
    noWorkspace: {
      before: "You need a workspace before you can connect an app. ",
      link: "Create one",
      after: ", then start the connection again.",
    },
    workspace: "Workspace",
    onlyThisWorkspace: (client: string) =>
      `${client} can only see this workspace.`,
    access: "Access",
    readOnly: "Read only",
    readOnlyDescription:
      "Search and read documents, sheets, slides, notes and chat. Nothing is changed.",
    readWrite: "Read and write",
    readWriteDescription:
      "Also create and edit documents, and send chat messages on your behalf.",
    expiredError:
      "This request has expired. Go back to the app and start again.",
    sendFailed: "Couldn't send your answer. Try again.",
    deny: "Deny",
    connecting: "Connecting…",
    approve: "Approve",
    disconnectHint: (client: string) =>
      `You can disconnect ${client} at any time in Settings → Connected apps.`,
  },
  ko: {
    pageTitle: "앱 연결 — Wafflebase",
    framedTitle: "이 페이지를 직접 여세요",
    framedBody:
      "보안을 위해 다른 페이지 안에서는 앱을 연결할 수 없습니다. Wafflebase를 별도 탭에서 열고 다시 시도하세요.",
    loadFailedTitle: "요청을 불러오지 못했습니다",
    tryAgain: "다시 시도",
    loadFailedBody:
      "Wafflebase에 연결할 수 없습니다. 연결 상태를 확인하고 다시 시도하세요.",
    expiredTitle: "요청이 만료되었습니다",
    goHome: "Wafflebase로 이동",
    expiredBody:
      "연결 요청은 몇 분 동안만 유효하며 한 번만 사용할 수 있습니다. 연결하던 앱으로 돌아가 다시 시작하세요.",
    wantsAccess: (client: string) =>
      `${client}에서 내 Wafflebase에 액세스하려고 합니다`,
    redirectNote: "결정하면 다음 주소로 이동합니다:",
    loopbackWarning:
      "이 앱은 내 컴퓨터에서 실행됩니다. 방금 직접 실행한 경우에만 승인하세요.",
    noWorkspace: {
      before: "앱을 연결하려면 먼저 워크스페이스가 필요합니다. ",
      link: "워크스페이스를 만든",
      after: " 후 다시 연결을 시작하세요.",
    },
    workspace: "워크스페이스",
    onlyThisWorkspace: (client: string) =>
      `${client}은(는) 이 워크스페이스만 볼 수 있습니다.`,
    access: "액세스",
    readOnly: "읽기 전용",
    readOnlyDescription:
      "문서, 스프레드시트, 프레젠테이션, 노트, 채팅을 검색하고 읽습니다. 아무것도 변경하지 않습니다.",
    readWrite: "읽기 및 쓰기",
    readWriteDescription:
      "문서를 만들고 편집하며, 나 대신 채팅 메시지를 보낼 수도 있습니다.",
    expiredError: "요청이 만료되었습니다. 앱으로 돌아가 다시 시작하세요.",
    sendFailed: "응답을 보내지 못했습니다. 다시 시도하세요.",
    deny: "거부",
    connecting: "연결하는 중…",
    approve: "승인",
    disconnectHint: (client: string) =>
      `설정 → 연결된 앱에서 언제든지 ${client} 연결을 해제할 수 있습니다.`,
  },
});
