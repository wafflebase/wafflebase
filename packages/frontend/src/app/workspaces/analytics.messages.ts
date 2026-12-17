import { defineMessages } from "@wafflebase/core/i18n";

/** The workspace Analytics page's tabs and states (`workspace-analytics.tsx`). */
export const workspaceAnalyticsMessages = defineMessages({
  en: {
    label: "Analytics",
    notFound: "Couldn't find this workspace.",
    noAccess:
      "This workspace doesn't exist, or you no longer have access to it.",
    overview: "Overview",
    realtime: "Realtime",
    content: "Content",
    sharing: "Sharing",
  },
  ko: {
    label: "분석",
    notFound: "이 워크스페이스를 찾지 못했습니다.",
    noAccess:
      "존재하지 않는 워크스페이스이거나 더 이상 액세스 권한이 없습니다.",
    overview: "개요",
    realtime: "실시간",
    content: "콘텐츠",
    sharing: "공유",
  },
});
