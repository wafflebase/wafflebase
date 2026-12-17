import { defineMessages } from "@wafflebase/core/i18n";

/** Share-link layouts (`/shared/:token`) and the shared zoom chrome. */
export const sharedMessages = defineMessages({
  en: {
    viewOnly: "View only",
    anonymous: "Anonymous",
    emptySpreadsheet:
      "This spreadsheet has no sheets yet. It will appear here once someone with edit access opens it.",
    lakehouseTitle: "Lakehouse data is unavailable in shared links",
    lakehouseBody:
      "Open this document from its authenticated workspace to read the connected table.",
    showComments: "Show comments",
    hideComments: "Hide comments",
    imageUploadUnavailable: "Image upload isn't available in shared editing.",
    imageUploadFailed: "Image upload failed",
    imageUploadFailedWith: (reason: string) => `Image upload failed: ${reason}`,
    panels: {
      theme: {
        title: "Theme",
        description: "Pick a built-in theme for the deck.",
      },
      format: {
        title: "Format options",
        description: "Edit size, position, and effects for the selected object.",
      },
      motion: {
        title: "Motion",
        description: "Configure slide transitions and object animations.",
      },
    },
    downloadFile: "Download file",
    linkInvalid: "This link is invalid or has expired.",
    linkMissingToken: "This link is missing its share token.",
    linkUnavailable: "Link unavailable",
    askForNewLink: "Ask whoever shared it for a new link.",
    goHome: "Go to Wafflebase",
    formTitle: "Forms aren't viewed through share links",
    formBody:
      "Respondents answer a form at its response link. To edit it, open it in its workspace.",
    formOpenInEditor: "Open the form",
    zoom: {
      fit: "Fit",
      zoomIn: "Zoom in",
      zoomOut: "Zoom out",
      tooltip: (zoomIn: string, zoomOut: string) =>
        `Zoom (${zoomIn} / ${zoomOut})`,
      accessibleName: (level: string) => `Zoom, ${level}`,
      readoutPrefix: "Zoom ",
    },
  },
  ko: {
    viewOnly: "보기 전용",
    anonymous: "익명",
    emptySpreadsheet:
      "이 스프레드시트에는 아직 시트가 없습니다. 편집 권한이 있는 사람이 열면 여기에 표시됩니다.",
    lakehouseTitle: "공유 링크에서는 레이크하우스 데이터를 볼 수 없습니다",
    lakehouseBody:
      "연결된 테이블을 보려면 인증된 워크스페이스에서 이 문서를 여세요.",
    showComments: "댓글 표시",
    hideComments: "댓글 숨기기",
    imageUploadUnavailable: "공유 편집에서는 이미지를 업로드할 수 없습니다.",
    imageUploadFailed: "이미지를 업로드하지 못했습니다",
    imageUploadFailedWith: (reason: string) =>
      `이미지를 업로드하지 못했습니다: ${reason}`,
    panels: {
      theme: {
        title: "테마",
        description: "프레젠테이션에 적용할 기본 테마를 선택합니다.",
      },
      format: {
        title: "서식 옵션",
        description: "선택한 개체의 크기, 위치, 효과를 편집합니다.",
      },
      motion: {
        title: "모션",
        description: "슬라이드 전환과 개체 애니메이션을 설정합니다.",
      },
    },
    downloadFile: "파일 다운로드",
    linkInvalid: "링크가 잘못되었거나 만료되었습니다.",
    linkMissingToken: "이 링크에 공유 토큰이 없습니다.",
    linkUnavailable: "링크를 사용할 수 없습니다",
    askForNewLink: "링크를 공유한 사람에게 새 링크를 요청하세요.",
    goHome: "Wafflebase로 이동",
    formTitle: "설문은 공유 링크로 볼 수 없습니다",
    formBody:
      "응답자는 응답 링크에서 설문에 답합니다. 설문을 편집하려면 워크스페이스에서 여세요.",
    formOpenInEditor: "설문 열기",
    zoom: {
      fit: "맞춤",
      zoomIn: "확대",
      zoomOut: "축소",
      tooltip: (zoomIn: string, zoomOut: string) =>
        `확대/축소 (${zoomIn} / ${zoomOut})`,
      accessibleName: (level: string) => `확대/축소, ${level}`,
      readoutPrefix: "확대/축소 ",
    },
  },
});
