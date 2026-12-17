import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The crash and offline screens. A leaf module (it imports only the core
 * locale) so the screens shown after something failed pull in nothing else
 * that could fail with it.
 */
export const fallbackMessages = defineMessages({
  en: {
    crash: {
      chunkTitle: "Couldn't finish loading",
      title: "Something went wrong",
      chunkBody:
        "Part of the app could not be downloaded. Check your connection, then try again.",
      body: "This page hit an unexpected error. Reloading usually clears it. Any document you had open is stored on the server, not in this tab.",
      reload: "Reload",
    },
    offline: {
      title: "You're offline",
      body: "Wafflebase can't reach its server. Your documents are stored there, so they open again once the connection is back.",
      checking: "Checking…",
    },
    tryAgain: "Try again",
  },
  ko: {
    crash: {
      chunkTitle: "불러오기를 마치지 못했습니다",
      title: "문제가 발생했습니다",
      chunkBody:
        "앱 일부를 다운로드하지 못했습니다. 연결 상태를 확인한 후 다시 시도하세요.",
      body: "이 페이지에서 예기치 않은 오류가 발생했습니다. 대개 새로고침하면 해결됩니다. 열려 있던 문서는 이 탭이 아니라 서버에 저장되어 있습니다.",
      reload: "새로고침",
    },
    offline: {
      title: "오프라인 상태입니다",
      body: "Wafflebase 서버에 연결할 수 없습니다. 문서는 서버에 저장되어 있으므로 연결이 복구되면 다시 열 수 있습니다.",
      checking: "확인하는 중…",
    },
    tryAgain: "다시 시도",
  },
});
