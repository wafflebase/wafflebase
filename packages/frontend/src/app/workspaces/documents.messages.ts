import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The workspace documents page's own states (`workspace-documents.tsx`).
 * Each workspace route keeps its table to itself, so a shared table does
 * not become a chunk of its own.
 */
export const workspaceDocumentsMessages = defineMessages({
  en: {
    loading: "Loading documents",
    loadFailed: "Couldn't load documents.",
    noAccess:
      "This workspace doesn't exist, or you no longer have access to it.",
  },
  ko: {
    loading: "문서를 불러오는 중",
    loadFailed: "문서를 불러오지 못했습니다.",
    noAccess:
      "존재하지 않는 워크스페이스이거나 더 이상 액세스 권한이 없습니다.",
  },
});
