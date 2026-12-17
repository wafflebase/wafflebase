import { defineMessages } from "@wafflebase/core/i18n";

/** `/admin/reports`, the moderators' queue. */
export const reportQueueMessages = defineMessages({
  en: {
    done: {
      remove: "Message removed",
      actioned: "Report marked actioned",
      reviewed: "Report dismissed",
    },
    decisionFailed:
      "Couldn't record this decision. Check your connection and try again.",
    notModerator: "Not a moderator",
    loadFailed: "Couldn't load the reports",
    allowlistOnly:
      "Reviewing reported content is limited to the accounts named in this deployment's moderator allowlist.",
    tryAgain: "Try again",
    title: "Reported content",
    subtitle: "Open reports, oldest first. Act on each within 24 hours.",
    empty: "No open reports.",
    chatMessageIn: (workspace: string) => ` · Chat message in ${workspace}`,
    commentIn: (workspace: string) => ` · Comment in ${workspace}`,
    deletedUser: "a deleted user",
    by: (name: string) => `By ${name}`,
    inChannel: (id: string) => ` · channel ${id}`,
    inDocument: (id: string) =>
      ` · document ${id} · text as the reporter sent it`,
    reportedBy: (name: string) => `Reported by ${name}`,
    resolutionPlaceholder: "Resolution note (kept with the report)",
    resolutionLabel: "Resolution note",
    removeMessage: "Remove message",
    markActioned: "Mark actioned",
    dismiss: "Dismiss",
  },
  ko: {
    done: {
      remove: "메시지를 삭제했습니다",
      actioned: "신고를 조치 완료로 표시했습니다",
      reviewed: "신고를 기각했습니다",
    },
    decisionFailed:
      "결정을 기록하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    notModerator: "운영자가 아닙니다",
    loadFailed: "신고를 불러오지 못했습니다",
    allowlistOnly:
      "신고된 콘텐츠 검토는 이 배포의 운영자 허용 목록에 있는 계정만 할 수 있습니다.",
    tryAgain: "다시 시도",
    title: "신고된 콘텐츠",
    subtitle: "처리되지 않은 신고를 오래된 순으로 표시합니다. 각 신고는 24시간 이내에 처리하세요.",
    empty: "처리할 신고가 없습니다.",
    chatMessageIn: (workspace: string) => ` · ${workspace}의 채팅 메시지`,
    commentIn: (workspace: string) => ` · ${workspace}의 댓글`,
    deletedUser: "삭제된 사용자",
    by: (name: string) => `작성자: ${name}`,
    inChannel: (id: string) => ` · 채널 ${id}`,
    inDocument: (id: string) => ` · 문서 ${id} · 신고자가 보낸 텍스트`,
    reportedBy: (name: string) => `신고자: ${name}`,
    resolutionPlaceholder: "처리 메모(신고와 함께 보관됨)",
    resolutionLabel: "처리 메모",
    removeMessage: "메시지 삭제",
    markActioned: "조치 완료로 표시",
    dismiss: "기각",
  },
});
