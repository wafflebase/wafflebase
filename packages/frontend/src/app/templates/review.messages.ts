import { defineMessages } from "@wafflebase/core/i18n";

/** `/admin/templates`, the public gallery's review queue. */
export const templateReviewMessages = defineMessages({
  en: {
    done: {
      approve: "Template approved",
      reject: "Template rejected",
      takedown: "Template taken down",
    },
    closeFailed:
      "Couldn't close this report. Check your connection and try again.",
    decisionFailed:
      "Couldn't record this decision. Check your connection and try again.",
    closePreview: "Close preview",
    notReviewer: "Not a template reviewer",
    loadFailed: "Couldn't load the review queue",
    allowlistOnly:
      "Reviewing the public template gallery is limited to the accounts named in this deployment's reviewer allowlist.",
    tryAgain: "Try again",
    title: "Template review",
    subtitle:
      "Submissions waiting for a decision before they enter the public gallery.",
    empty: "Nothing is waiting for review.",
    byAuthor: (name: string) => `by ${name} · `,
    rejectPlaceholder: "Reason (sent to the publisher on a rejection)",
    preview: "Preview",
    noPreview: "No preview",
    approve: "Approve",
    reject: "Reject",
    takeDown: "Take down",
    reports: "Reports",
    reportsHint:
      "Listings someone flagged. A report changes nothing on its own — closing one is a separate action from deciding the listing.",
    noReports: "Nothing has been reported.",
    takedownPlaceholder: "Your reason (sent to the publisher)",
    takedownLabel: (title: string) => `Reason for taking down ${title}`,
    dismiss: "Dismiss",
    performance: "Performance",
    performanceHint:
      "How often each public template's page or preview is opened, and how often that ends in Use template. Views exclude the listing's own managers and repeat opens within 30 minutes; uses from the New-from-template picker skip the page, so conversion can exceed 100%.",
    noPerformance: "No public templates yet.",
    performanceFailed: "Couldn't load template performance.",
    colTemplate: "Template",
    colViews: "Views",
    colUses: "Uses",
    colConversion: "Conversion",
    sortBy: (column: string) => `Sort by ${column}`,
  },
  ko: {
    done: {
      approve: "템플릿을 승인했습니다",
      reject: "템플릿을 반려했습니다",
      takedown: "템플릿을 내렸습니다",
    },
    closeFailed:
      "신고를 종료하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    decisionFailed:
      "결정을 기록하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    closePreview: "미리보기 닫기",
    notReviewer: "템플릿 검토자가 아닙니다",
    loadFailed: "검토 대기열을 불러오지 못했습니다",
    allowlistOnly:
      "공개 템플릿 갤러리 검토는 이 배포의 검토자 허용 목록에 있는 계정만 할 수 있습니다.",
    tryAgain: "다시 시도",
    title: "템플릿 검토",
    subtitle: "공개 갤러리에 등록되기 전에 결정을 기다리는 제출물입니다.",
    empty: "검토를 기다리는 항목이 없습니다.",
    byAuthor: (name: string) => `${name} · `,
    rejectPlaceholder: "사유 (반려하면 게시자에게 전달됩니다)",
    preview: "미리보기",
    noPreview: "미리보기 없음",
    approve: "승인",
    reject: "반려",
    takeDown: "내리기",
    reports: "신고",
    reportsHint:
      "누군가 신고한 템플릿입니다. 신고만으로는 아무것도 바뀌지 않습니다. 신고를 닫는 일과 템플릿을 결정하는 일은 따로 합니다.",
    noReports: "신고된 항목이 없습니다.",
    takedownPlaceholder: "사유 (게시자에게 전달됩니다)",
    takedownLabel: (title: string) => `${title}을(를) 내리는 사유`,
    dismiss: "기각",
    performance: "성과",
    performanceHint:
      "공개 템플릿마다 페이지나 미리보기가 열린 횟수와 그중 템플릿 사용으로 이어진 횟수입니다. 조회수에는 템플릿 관리자의 조회와 30분 안의 반복 조회가 빠집니다. 새 문서 템플릿 선택기에서 바로 사용하면 페이지를 거치지 않으므로 전환율이 100%를 넘을 수 있습니다.",
    noPerformance: "아직 공개 템플릿이 없습니다.",
    performanceFailed: "템플릿 성과를 불러오지 못했습니다.",
    colTemplate: "템플릿",
    colViews: "조회",
    colUses: "사용",
    colConversion: "전환율",
    sortBy: (column: string) => `${column} 기준으로 정렬`,
  },
});
