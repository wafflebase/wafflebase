import { defineMessages } from "@wafflebase/core/i18n";

/** Version history: the side panel and the revision preview overlay. */
export const historyMessages = defineMessages({
  en: {
    title: "Version history",
    close: "Close version history panel",
    nameCurrent: "Name current version",
    save: "Save",
    nameFailed:
      "Couldn't name this version. Check your connection and try again.",
    loadOlderFailed:
      "Couldn't load older versions. Check your connection and try again.",
    loadFailed: "Couldn't load version history.",
    tryAgain: "Try again",
    empty: "No versions yet.",
    loading: "Loading…",
    loadOlder: "Load older versions",
    confirmTitle: "Restore this version?",
    confirmDescription:
      "The current version is kept, so you can always come back. But comments in the document are part of the restored version — any comment added after this version was created will be removed.",
    cancel: "Cancel",
    restoreThis: "Restore this version",
    restoring: "Restoring…",
    restore: "Restore",
    preview: "Preview",
    previewUnavailable: "Not available for this document type yet",
    previewUnavailableLabel: "Preview: not available for this document type yet",
    loadingVersion: "Loading version…",
    restoreInProgress: "A restore is already in progress",
    restoreInProgressSentence: "A restore is already in progress.",
    restoreFailed:
      "Couldn't restore this version. Check your connection and try again.",
    automatic: "Automatic",
    automaticVersion: "Automatic version",
    byYou: "By you",
    /** A version made through an OAuth app (e.g. Claude over MCP). */
    byYouVia: (app: string) => `By you via ${app}`,
    via: (app: string) => `Via ${app}`,
    /** Label of the revision saved right before a restore (persisted). */
    safetyLabel: "Before restore",
    preview_: {
      region: "Version preview",
      /** A preview surface that failed to mount, by what it draws. */
      mountFailed: {
        grid: "Couldn't show this version's grid. Reload the page to try again.",
        canvas:
          "Couldn't show this version's canvas. Reload the page to try again.",
        slide:
          "Couldn't show this version's slide. Reload the page to try again.",
        text: "Couldn't show this version's text. Reload the page to try again.",
        document:
          "Couldn't show this version's document. Reload the page to try again.",
      },
      viewing: (title: string, time: string) => `Viewing ${title} from ${time}`,
      notLoaded: "This version could not be loaded",
      previousSlide: "Previous slide",
      nextSlide: "Next slide",
      slidePosition: "Slide position",
      back: "Back to current version",
      chartsHidden: "Charts and images are not shown in preview.",
      parseFailed: "Couldn't read this version, but it can still be restored.",
      fetchFailed:
        "Couldn't load this version. Check your connection and pick it again from the list.",
      noSheet:
        "This version has no sheet to show — its tabs are all external (datasource or lakehouse) tabs, whose rows are not stored in the document.",
    },
  },
  ko: {
    title: "버전 기록",
    close: "버전 기록 패널 닫기",
    nameCurrent: "현재 버전 이름 지정",
    save: "저장",
    nameFailed:
      "이 버전의 이름을 지정하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    loadOlderFailed:
      "이전 버전을 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    loadFailed: "버전 기록을 불러오지 못했습니다.",
    tryAgain: "다시 시도",
    empty: "아직 버전이 없습니다.",
    loading: "불러오는 중…",
    loadOlder: "이전 버전 더 보기",
    confirmTitle: "이 버전으로 복원하시겠습니까?",
    confirmDescription:
      "현재 버전은 보관되므로 언제든 되돌아올 수 있습니다. 다만 문서의 댓글도 복원되는 버전에 포함되므로, 이 버전 이후에 추가된 댓글은 삭제됩니다.",
    cancel: "취소",
    restoreThis: "이 버전으로 복원",
    restoring: "복원 중…",
    restore: "복원",
    preview: "미리보기",
    previewUnavailable: "이 문서 유형에서는 아직 사용할 수 없습니다",
    previewUnavailableLabel:
      "미리보기: 이 문서 유형에서는 아직 사용할 수 없습니다",
    loadingVersion: "버전을 불러오는 중…",
    restoreInProgress: "이미 복원이 진행 중입니다",
    restoreInProgressSentence: "이미 복원이 진행 중입니다.",
    restoreFailed:
      "이 버전으로 복원하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    automatic: "자동 저장",
    automaticVersion: "자동 저장 버전",
    byYou: "내가 만든 버전",
    // "에서" rather than "을(를) 통해": no particle that depends on the name.
    byYouVia: (app: string) => `${app}에서 내가 만든 버전`,
    via: (app: string) => `${app}에서 만든 버전`,
    safetyLabel: "복원 전",
    preview_: {
      region: "버전 미리보기",
      mountFailed: {
        grid: "이 버전의 시트를 표시하지 못했습니다. 페이지를 새로고침한 후 다시 시도하세요.",
        canvas:
          "이 버전의 캔버스를 표시하지 못했습니다. 페이지를 새로고침한 후 다시 시도하세요.",
        slide:
          "이 버전의 슬라이드를 표시하지 못했습니다. 페이지를 새로고침한 후 다시 시도하세요.",
        text: "이 버전의 텍스트를 표시하지 못했습니다. 페이지를 새로고침한 후 다시 시도하세요.",
        document:
          "이 버전의 문서를 표시하지 못했습니다. 페이지를 새로고침한 후 다시 시도하세요.",
      },
      viewing: (title: string, time: string) => `${time}의 ${title} 보는 중`,
      notLoaded: "이 버전을 불러오지 못했습니다",
      previousSlide: "이전 슬라이드",
      nextSlide: "다음 슬라이드",
      slidePosition: "슬라이드 위치",
      back: "현재 버전으로 돌아가기",
      chartsHidden: "미리보기에서는 차트와 이미지가 표시되지 않습니다.",
      parseFailed: "이 버전을 읽지 못했지만 복원은 할 수 있습니다.",
      fetchFailed:
        "이 버전을 불러오지 못했습니다. 연결 상태를 확인하고 목록에서 다시 선택하세요.",
      noSheet:
        "이 버전에는 표시할 시트가 없습니다. 모든 탭이 외부(데이터 소스 또는 레이크하우스) 탭이라 행이 문서에 저장되어 있지 않습니다.",
    },
  },
});
