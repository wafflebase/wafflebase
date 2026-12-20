import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The workspace shell's Mod+/ sheet and its quick-switcher commands
 * (docs/design/keyboard-shortcuts.md).
 */
export const shellShortcutsMessages = defineMessages({
  en: {
    categories: {
      general: "General",
      documents: "Document list",
      quickLook: "Quick look",
      quickSwitcher: "Quick switcher",
    },
    rows: {
      quickSwitcher: "Open the quick switcher",
      toggleSidebar: "Show or hide the sidebar",
      showShortcuts: "Show keyboard shortcuts",
      search: "Search documents",
      moveRow: "Move between rows",
      firstLastRow: "First or last row",
      extendSelection: "Extend the selection",
      openRow: "Open",
      quickLook: "Quick look",
      selectRow: "Select or deselect",
      deleteRow: "Move to trash",
      renameRow: "Rename",
      clearSearch: "Clear the search",
      prevNextDocument: "Previous or next document",
      openDocument: "Open the document",
      close: "Close",
      moveResult: "Move between results",
      firstLastResult: "First or last result",
      openResult: "Open the result",
    },
    commands: {
      heading: "Commands",
      settings: "Workspace settings",
      toggleSidebar: "Toggle sidebar",
      shortcuts: "Keyboard shortcuts",
      darkTheme: "Switch to dark theme",
      lightTheme: "Switch to light theme",
      createFailed: "Couldn't create the document.",
    },
  },
  ko: {
    categories: {
      general: "일반",
      documents: "문서 목록",
      quickLook: "빠른 보기",
      quickSwitcher: "빠른 이동",
    },
    rows: {
      quickSwitcher: "빠른 이동 열기",
      toggleSidebar: "사이드바 표시/숨기기",
      showShortcuts: "단축키 보기",
      search: "문서 검색",
      moveRow: "행 사이 이동",
      firstLastRow: "첫 행 또는 마지막 행",
      extendSelection: "선택 범위 넓히기",
      openRow: "열기",
      quickLook: "빠른 보기",
      selectRow: "선택 또는 선택 해제",
      deleteRow: "휴지통으로 이동",
      renameRow: "이름 바꾸기",
      clearSearch: "검색어 지우기",
      prevNextDocument: "이전 또는 다음 문서",
      openDocument: "문서 열기",
      close: "닫기",
      moveResult: "결과 사이 이동",
      firstLastResult: "첫 결과 또는 마지막 결과",
      openResult: "결과 열기",
    },
    commands: {
      heading: "명령",
      settings: "워크스페이스 설정",
      toggleSidebar: "사이드바 전환",
      shortcuts: "단축키",
      darkTheme: "어두운 테마로 전환",
      lightTheme: "밝은 테마로 전환",
      createFailed: "문서를 만들지 못했습니다.",
    },
  },
});
