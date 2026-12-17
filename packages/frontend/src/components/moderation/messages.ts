import { defineMessages } from "@wafflebase/core/i18n";

/** Reporting and blocking: the dialogs and the report reasons. */
export const moderationMessages = defineMessages({
  en: {
    reasons: {
      spam: "Spam",
      harassment: "Harassment or bullying",
      hate: "Hate speech",
      sexual: "Sexual content",
      violence: "Violence or threats",
      other: "Something else",
    } as Record<string, string>,
    report: {
      sent: "Thanks. Moderators will review this within 24 hours.",
      failed: "Couldn't send the report. Try again.",
      title: (noun: "message" | "comment"): string =>
        noun === "message" ? "Report message" : "Report comment",
      description: (noun: "message" | "comment") =>
        `Moderators will see this ${noun} and your reason. The author won't know who reported it. It will be hidden for you.`,
      reason: "Reason",
      note: "Anything else? (optional)",
      cancel: "Cancel",
      reporting: "Reporting…",
      submit: "Report",
    },
    block: {
      title: (name: string) => `Block ${name}?`,
      description: (name: string | null) =>
        `${name ?? "They"} won't be able to send you direct messages, and their messages and comments will be hidden for you. You can unblock them in Settings.`,
      cancel: "Cancel",
      confirm: "Block",
    },
  },
  ko: {
    reasons: {
      spam: "스팸",
      harassment: "괴롭힘 또는 따돌림",
      hate: "혐오 발언",
      sexual: "성적인 콘텐츠",
      violence: "폭력 또는 위협",
      other: "기타",
    },
    report: {
      sent: "감사합니다. 운영진이 24시간 이내에 검토합니다.",
      failed: "신고를 보내지 못했습니다. 다시 시도하세요.",
      title: (noun: "message" | "comment") =>
        noun === "message" ? "메시지 신고" : "댓글 신고",
      description: (noun: "message" | "comment") =>
        `운영진이 이 ${noun === "message" ? "메시지" : "댓글"}와(과) 신고 사유를 확인합니다. 작성자는 누가 신고했는지 알 수 없으며, 내게는 숨겨집니다.`,
      reason: "사유",
      note: "추가로 알릴 내용이 있나요? (선택사항)",
      cancel: "취소",
      reporting: "신고하는 중…",
      submit: "신고",
    },
    block: {
      title: (name: string) => `${name} 님을 차단하시겠습니까?`,
      description: (name: string | null) =>
        `${name ? `${name} 님은` : "이 사용자는"} 내게 다이렉트 메시지를 보낼 수 없으며, 이 사용자의 메시지와 댓글은 내게 숨겨집니다. 설정에서 차단을 해제할 수 있습니다.`,
      cancel: "취소",
      confirm: "차단",
    },
  },
});
