import { defineMessages } from "@wafflebase/core/i18n";

/** The Share dialog: share links, template publishing, and QR codes. */
export const shareMessages = defineMessages({
  en: {
    share: "Share",
    title: "Share document",
    description:
      "Anyone with the link can open this document without signing in.",
    permission: "Permission",
    roles: {
      viewer: "Viewer",
      editor: "Editor",
    } as Record<string, string>,
    editorOwnerOnly:
      "Only the document owner or a workspace owner can create editor links.",
    expiration: "Expiration",
    expirationOptions: {
      none: "No limit",
      "1h": "1 hour",
      "8h": "8 hours",
      "24h": "24 hours",
      "7d": "7 days",
    },
    noExpiration: "No expiration",
    expired: "Expired",
    expiresInDays: (n: number) => `Expires in ${n}d`,
    expiresInHours: (n: number) => `Expires in ${n}h`,
    expiresInMinutes: (n: number) => `Expires in ${n}m`,
    creating: "Creating...",
    createLink: "Create link",
    activeLinks: "Active links",
    copyLink: "Copy link",
    revokeLink: "Revoke link",
    copyFailed: "Couldn't copy the link. Use the copy button to try again.",
    loadFailed:
      "Couldn't load share links. Close and reopen Share to try again.",
    createFailed:
      "Couldn't create the share link. Check your connection and try again.",
    linkCreated: "Link created and copied to clipboard",
    linkCopied: "Link copied to clipboard",
    linkRevoked: "Share link revoked",
    revokeFailed:
      "Couldn't revoke the share link. Check your connection and try again.",
    template: {
      label: "Template",
      loadFailed:
        "Couldn't load the template settings. Close and reopen Share to try again.",
      copyFailed: "Couldn't copy the link. Copy it from the address bar.",
      created: "Template link created and copied to clipboard",
      publishFailed:
        "Couldn't publish the template. Check your connection and try again.",
      copied: "Template link copied to clipboard",
      submitted: "Submitted to the public gallery for review",
      submitFailed:
        "Couldn't submit this template for review. Check your connection and try again.",
      unpublished: "Template unpublished",
      unpublishFailed:
        "Couldn't unpublish the template. Check your connection and try again.",
      usedCount: (n: number) => (n === 1 ? "used once" : `used ${n} times`),
      copyLink: "Copy template link",
      unpublish: "Unpublish template",
      pending: "Submitted to the public gallery, awaiting review",
      rejected: "Not accepted into the public gallery",
      removed: "Removed from the gallery by a reviewer",
      publicGallery: "Public gallery",
      publicGalleryBody:
        "Submitting asks a reviewer to list this template publicly. Your username and profile picture appear on the card, and you grant anyone permission to copy and modify the content.",
      submitAgain: "Submit again",
      submitForReview: "Submit for review",
      workspaceNote:
        "Listed in this workspace's Templates tab, and usable by anyone with this link. Your document is never changed.",
      unlistedNote:
        "Anyone with this link can preview the document and start their own copy. Your document is never changed.",
      description: "Description",
      descriptionPlaceholder: "What is this template for?",
      visibility: "Template visibility",
      visibilityLabel: "Visibility",
      listedInWorkspace: "Listed in this workspace",
      anyoneWithLink: "Anyone with the link",
      thisWorkspace: "This workspace",
      publishing: "Publishing...",
      publish: "Publish as template",
      ownerOnly:
        "Only the document owner or a workspace owner can publish a template.",
      workspaceHint:
        "Appears in this workspace's Templates tab, and anyone with the link can use it too.",
      unlistedHint: "Only people you send the link to can find it.",
      captureFailed:
        "Couldn't capture a preview of this document. Wait for it to finish loading and try again.",
      previewUpdated: "Template preview updated",
      previewFailed:
        "Couldn't update the preview. Check your connection and try again.",
      updated: "Template updated",
      saveFailed:
        "Couldn't save the template. Check your connection and try again.",
      noPreview: "No preview",
      capturing: "Capturing...",
      updatePreview: "Update preview",
      category: "Category",
      none: "None",
      tags: "Tags",
      tagsPlaceholder: "budget, quarterly",
      saving: "Saving...",
      save: "Save",
    },
    qr: {
      label: "QR code",
      show: "Show QR code",
      forLink: "QR code for this link",
      renderFailed: "Couldn't render the QR image. Download the SVG instead.",
      downloaded: "QR code downloaded",
      copied: "QR code copied to clipboard",
      copyFailed: "Couldn't copy the QR image. Download it instead.",
      downloadPng: "Download PNG",
      downloadSvg: "Download SVG",
      copyImage: "Copy image",
    },
  },
  ko: {
    share: "공유",
    title: "문서 공유",
    description: "링크가 있는 사람은 누구나 로그인하지 않고 이 문서를 열 수 있습니다.",
    permission: "권한",
    roles: {
      viewer: "뷰어",
      editor: "편집자",
    },
    editorOwnerOnly:
      "편집자 링크는 문서 소유자나 워크스페이스 소유자만 만들 수 있습니다.",
    expiration: "만료",
    expirationOptions: {
      none: "제한 없음",
      "1h": "1시간",
      "8h": "8시간",
      "24h": "24시간",
      "7d": "7일",
    },
    noExpiration: "만료 없음",
    expired: "만료됨",
    expiresInDays: (n: number) => `${n}일 후 만료`,
    expiresInHours: (n: number) => `${n}시간 후 만료`,
    expiresInMinutes: (n: number) => `${n}분 후 만료`,
    creating: "만드는 중...",
    createLink: "링크 만들기",
    activeLinks: "활성 링크",
    copyLink: "링크 복사",
    revokeLink: "링크 취소",
    copyFailed: "링크를 복사하지 못했습니다. 복사 버튼으로 다시 시도하세요.",
    loadFailed:
      "공유 링크를 불러오지 못했습니다. 공유 창을 닫았다가 다시 열어 보세요.",
    createFailed:
      "공유 링크를 만들지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    linkCreated: "링크를 만들고 클립보드에 복사했습니다",
    linkCopied: "링크를 클립보드에 복사했습니다",
    linkRevoked: "공유 링크를 취소했습니다",
    revokeFailed:
      "공유 링크를 취소하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    template: {
      label: "템플릿",
      loadFailed:
        "템플릿 설정을 불러오지 못했습니다. 공유 창을 닫았다가 다시 열어 보세요.",
      copyFailed: "링크를 복사하지 못했습니다. 주소 표시줄에서 복사하세요.",
      created: "템플릿 링크를 만들고 클립보드에 복사했습니다",
      publishFailed:
        "템플릿을 게시하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
      copied: "템플릿 링크를 클립보드에 복사했습니다",
      submitted: "공개 갤러리 검토를 요청했습니다",
      submitFailed:
        "이 템플릿의 검토를 요청하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
      unpublished: "템플릿 게시를 취소했습니다",
      unpublishFailed:
        "템플릿 게시를 취소하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
      usedCount: (n: number) => `${n}회 사용됨`,
      copyLink: "템플릿 링크 복사",
      unpublish: "템플릿 게시 취소",
      pending: "공개 갤러리에 제출됨, 검토 대기 중",
      rejected: "공개 갤러리에 등록되지 않음",
      removed: "검토자가 갤러리에서 삭제함",
      publicGallery: "공개 갤러리",
      publicGalleryBody:
        "제출하면 검토자가 이 템플릿을 공개 목록에 올릴지 검토합니다. 카드에 사용자 이름과 프로필 사진이 표시되며, 누구나 콘텐츠를 복사하고 수정할 수 있도록 허락하게 됩니다.",
      submitAgain: "다시 제출",
      submitForReview: "검토 요청",
      workspaceNote:
        "이 워크스페이스의 템플릿 탭에 표시되며, 이 링크가 있는 누구나 사용할 수 있습니다. 원본 문서는 바뀌지 않습니다.",
      unlistedNote:
        "이 링크가 있는 누구나 문서를 미리 보고 사본을 만들 수 있습니다. 원본 문서는 바뀌지 않습니다.",
      description: "설명",
      descriptionPlaceholder: "어떤 용도의 템플릿인가요?",
      visibility: "템플릿 공개 범위",
      visibilityLabel: "공개 범위",
      listedInWorkspace: "이 워크스페이스에 표시",
      anyoneWithLink: "링크가 있는 모든 사용자",
      thisWorkspace: "이 워크스페이스",
      publishing: "게시하는 중...",
      publish: "템플릿으로 게시",
      ownerOnly:
        "템플릿은 문서 소유자나 워크스페이스 소유자만 게시할 수 있습니다.",
      workspaceHint:
        "이 워크스페이스의 템플릿 탭에 표시되며, 링크가 있는 사람도 사용할 수 있습니다.",
      unlistedHint: "링크를 받은 사람만 찾을 수 있습니다.",
      captureFailed:
        "이 문서의 미리보기를 캡처하지 못했습니다. 문서가 모두 로드될 때까지 기다린 후 다시 시도하세요.",
      previewUpdated: "템플릿 미리보기를 업데이트했습니다",
      previewFailed:
        "미리보기를 업데이트하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
      updated: "템플릿을 업데이트했습니다",
      saveFailed:
        "템플릿을 저장하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
      noPreview: "미리보기 없음",
      capturing: "캡처하는 중...",
      updatePreview: "미리보기 업데이트",
      category: "카테고리",
      none: "없음",
      tags: "태그",
      tagsPlaceholder: "예산, 분기",
      saving: "저장하는 중...",
      save: "저장",
    },
    qr: {
      label: "QR 코드",
      show: "QR 코드 보기",
      forLink: "이 링크의 QR 코드",
      renderFailed: "QR 이미지를 만들지 못했습니다. SVG로 다운로드하세요.",
      downloaded: "QR 코드를 다운로드했습니다",
      copied: "QR 코드를 클립보드에 복사했습니다",
      copyFailed: "QR 이미지를 복사하지 못했습니다. 대신 다운로드하세요.",
      downloadPng: "PNG 다운로드",
      downloadSvg: "SVG 다운로드",
      copyImage: "이미지 복사",
    },
  },
});
