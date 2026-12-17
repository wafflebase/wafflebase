import { defineMessages } from "@wafflebase/core/i18n";

/** The workspace Templates page's tabs (`workspace-templates.tsx`). */
export const workspaceTemplatesMessages = defineMessages({
  en: {
    thisWorkspace: "This workspace",
    publicGallery: "Public gallery",
    open: "Open",
    workspaceEmpty:
      "Open a document, choose Share, and publish it as a template with Workspace visibility.",
    publicEmpty: "No templates have been published to the public gallery yet.",
  },
  ko: {
    thisWorkspace: "이 워크스페이스",
    publicGallery: "공개 갤러리",
    open: "열기",
    workspaceEmpty:
      "문서를 열고 공유를 선택한 다음, 공개 범위를 워크스페이스로 지정해 템플릿으로 게시하세요.",
    publicEmpty: "아직 공개 갤러리에 게시된 템플릿이 없습니다.",
  },
});
