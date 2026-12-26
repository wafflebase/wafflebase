import { defineMessages } from "@wafflebase/core/i18n";

/** The phone shell: the bottom tab bar and pull to refresh. */
export const mobileShellMessages = defineMessages({
  en: {
    tabs: "Main",
    search: "Search",
    more: "More",
    refreshing: "Refreshing…",
    refreshFailed: "Couldn't refresh the list. Try again.",
  },
  ko: {
    tabs: "주요 메뉴",
    search: "검색",
    more: "더보기",
    refreshing: "새로 고치는 중…",
    refreshFailed: "목록을 새로 고치지 못했습니다. 다시 시도해 주세요.",
  },
});
