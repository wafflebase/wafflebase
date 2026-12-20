import { defineMessages } from "@wafflebase/core/i18n";

/** The hold-Mod hint overlay and the shortcut sheet's search and switch. */
export const shortcutHintsMessages = defineMessages({
  en: {
    allShortcuts: "All shortcuts",
    searchLabel: "Search shortcuts",
    searchPlaceholder: "Search shortcuts",
    noMatches: (query: string) => `No shortcuts match “${query}”`,
    holdSwitch: (mod: string) => `Show shortcut hints while holding ${mod}`,
  },
  ko: {
    allShortcuts: "모든 단축키",
    searchLabel: "단축키 검색",
    searchPlaceholder: "단축키 검색",
    noMatches: (query: string) => `“${query}”에 맞는 단축키가 없습니다`,
    holdSwitch: (mod: string) => `${mod} 키를 누르고 있으면 단축키 힌트 표시`,
  },
});
