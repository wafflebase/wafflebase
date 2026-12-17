import { defineMessages } from "@wafflebase/core/i18n";

/** The document sync-status chip, its tooltip, toasts and announcements. */
export const syncStatusMessages = defineMessages({
  en: {
    labels: {
      saved: "Saved",
      saving: "Saving…",
      reconnecting: "Reconnecting…",
      "not-saved": "Not saved",
    },
    announcements: {
      saved: "Saved. Your changes reached the server.",
      reconnecting: "Connection lost. Reconnecting…",
      "not-saved": "Not saved. Your recent changes haven't reached the server.",
    },
    tooltip: {
      saved: "All changes are on the server.",
      saving: "Sending your recent changes to the server.",
      reconnecting:
        "The connection dropped. Nothing of yours is waiting to be sent.",
      notSavedSince: (time: string) =>
        `Changes since ${time} haven't reached the server. They exist only in this tab, so closing or reloading it will lose them.`,
      notSaved:
        "Recent changes haven't reached the server. They exist only in this tab, so closing or reloading it will lose them.",
    },
    guard: {
      title: "Leave without saving?",
      description:
        "Your recent changes haven't reached the server. They exist only in this tab, so leaving this document will lose them.",
      confirm: "Leave",
    },
    toast: {
      notSaved: "Not saved",
      rejected:
        "The server rejected your recent changes, so they haven't been saved. Keep this tab open. Closing it will lose them.",
      disconnected:
        "Your connection dropped and recent changes haven't reached the server. Keep this tab open; they'll sync when the connection returns.",
      saved: "Saved",
      savedDescription: "Your changes reached the server.",
    },
  },
  ko: {
    labels: {
      saved: "저장됨",
      saving: "저장 중…",
      reconnecting: "다시 연결 중…",
      "not-saved": "저장 안 됨",
    },
    announcements: {
      saved: "저장되었습니다. 변경사항이 서버에 반영되었습니다.",
      reconnecting: "연결이 끊겼습니다. 다시 연결하는 중…",
      "not-saved":
        "저장되지 않았습니다. 최근 변경사항이 서버에 반영되지 않았습니다.",
    },
    tooltip: {
      saved: "모든 변경사항이 서버에 저장되어 있습니다.",
      saving: "최근 변경사항을 서버로 보내는 중입니다.",
      reconnecting: "연결이 끊겼습니다. 보내지 못한 변경사항은 없습니다.",
      notSavedSince: (time: string) =>
        `${time} 이후의 변경사항이 서버에 반영되지 않았습니다. 이 탭에만 남아 있으므로 탭을 닫거나 새로고침하면 사라집니다.`,
      notSaved:
        "최근 변경사항이 서버에 반영되지 않았습니다. 이 탭에만 남아 있으므로 탭을 닫거나 새로고침하면 사라집니다.",
    },
    guard: {
      title: "저장하지 않고 나가시겠습니까?",
      description:
        "최근 변경사항이 서버에 반영되지 않았습니다. 이 탭에만 남아 있으므로 이 문서를 나가면 사라집니다.",
      confirm: "나가기",
    },
    toast: {
      notSaved: "저장 안 됨",
      rejected:
        "서버가 최근 변경사항을 거부하여 저장되지 않았습니다. 이 탭을 열어 두세요. 탭을 닫으면 변경사항이 사라집니다.",
      disconnected:
        "연결이 끊겨 최근 변경사항이 서버에 반영되지 않았습니다. 이 탭을 열어 두세요. 연결이 복구되면 동기화됩니다.",
      saved: "저장됨",
      savedDescription: "변경사항이 서버에 반영되었습니다.",
    },
  },
});
