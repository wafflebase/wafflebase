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
    input: "Search documents, channels and people",
    placeholder: "Search documents, channels and people…",
    list: "Results",
    noMatch: (query: string) => `Nothing matches “${query}”.`,
    noResults: "No documents, channels or people match.",
    hint: "Type to find documents, channels and people.",
    sections: {
      chat: "Channels & people",
      documents: "Documents",
      recentDocuments: "Recent documents",
      documentsFailed: "Couldn't search documents.",
      recentFailed: "Couldn't load recent documents.",
      chatFailed: "Couldn't load channels.",
    },
    actions: {
      searchMessages: (query: string) => `Search messages for “${query}”`,
      allDocuments: "Show all matching documents",
    },
    loading: "Loading…",
    retry: "Try again",
    entry: "Search",
  },
  ko: {
    title: "빠른 이동",
    description: "입력해서 문서, 채널, 사람을 찾은 뒤 Enter를 누르세요.",
    input: "문서, 채널, 사람 검색",
    placeholder: "문서, 채널, 사람 검색…",
    list: "결과",
    noMatch: (query: string) => `“${query}”에 대한 결과가 없습니다.`,
    noResults: "일치하는 문서, 채널, 사람이 없습니다.",
    hint: "이름을 입력해 문서, 채널, 사람을 찾으세요.",
    sections: {
      chat: "채널·사람",
      documents: "문서",
      recentDocuments: "최근 문서",
      documentsFailed: "문서를 검색하지 못했습니다.",
      recentFailed: "최근 문서를 불러오지 못했습니다.",
      chatFailed: "채널을 불러오지 못했습니다.",
    },
    actions: {
      searchMessages: (query: string) => `메시지에서 “${query}” 검색`,
      allDocuments: "일치하는 문서 모두 보기",
    },
    loading: "불러오는 중…",
    retry: "다시 시도",
    entry: "검색",
  },
});
