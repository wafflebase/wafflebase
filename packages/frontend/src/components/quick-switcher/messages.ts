import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The quick switcher (docs/design/quick-switcher.md): its dialog, section
 * headings, action rows and the sidebar entry. Channel rows' own marks
 * ("Not joined") stay in the chat page's messages.
 */
export const quickSwitcherMessages = defineMessages({
  en: {
    title: "Quick switcher",
    description:
      "Type to find documents, channels and people, then press Enter.",
    input: "Jump to a document, channel or person",
    placeholder: "Jump to a document, channel or person…",
    list: "Results",
    noMatch: (query: string) => `Nothing matches “${query}”.`,
    sections: {
      chat: "Channels & people",
      documents: "Documents",
      recentDocuments: "Recent documents",
      documentsFailed: "Couldn't search documents.",
    },
    actions: {
      searchMessages: (query: string) => `Search messages for “${query}”`,
      allDocuments: (query: string) => `Show all documents matching “${query}”`,
    },
    loading: "Loading…",
    retry: "Try again",
    entry: "Search",
  },
  ko: {
    title: "빠른 이동",
    description: "입력해서 문서, 채널, 사람을 찾은 뒤 Enter를 누르세요.",
    input: "문서, 채널 또는 사람으로 이동",
    placeholder: "문서, 채널, 사람 이름으로 이동…",
    list: "결과",
    noMatch: (query: string) => `“${query}”와(과) 일치하는 항목이 없습니다.`,
    sections: {
      chat: "채널·사람",
      documents: "문서",
      recentDocuments: "최근 문서",
      documentsFailed: "문서를 검색하지 못했습니다.",
    },
    actions: {
      searchMessages: (query: string) => `“${query}”(으)로 메시지 검색`,
      allDocuments: (query: string) => `“${query}”와(과) 일치하는 문서 모두 보기`,
    },
    loading: "불러오는 중…",
    retry: "다시 시도",
    entry: "검색",
  },
});
