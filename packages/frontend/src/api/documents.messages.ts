import { defineMessages } from "@wafflebase/core/i18n";

/**
 * What a failed document, folder, template, share-link, notification and upload requests tells the user. These become `HttpError`
 * messages (the `assertOk` fallbacks and status overrides), so they reach
 * toasts and error states through `userFacingError` and `error.message`.
 * Called when the request fails, never at module scope.
 */
export const documentsApiMessages = defineMessages({
  en: {
    // documents.ts
    createDocumentFailed: "Couldn't create the document",
    loadDocumentsFailed: "Couldn't load documents",
    loadDocumentFailed: "Couldn't load the document",
    documentNotFound: "Document not found",
    renameDocumentFailed: "Couldn't rename the document",
    moveDocumentFailed: "Couldn't move the document",
    copyDocumentFailed: "Couldn't copy the document",
    copyDocumentsFailed: "Couldn't copy documents",
    trashDocumentFailed: "Couldn't move the document to the Trash",
    deleteDocumentForeverFailed: "Couldn't delete the document forever",
    restoreDocumentFailed: "Couldn't restore the document",
    removeSamplesFailed: "Couldn't remove the sample documents",
    loadTrashFailed: "Couldn't load the Trash",
    moveDocumentsFailed: "Couldn't move documents",
    deleteDocumentsFailed: "Couldn't delete documents",
    deleteDocumentsForeverFailed: "Couldn't delete documents forever",
    // folders.ts
    loadFoldersFailed: "Couldn't load folders",
    createFolderFailed: "Couldn't create the folder",
    renameFolderFailed: "Couldn't rename the folder",
    moveFolderFailed: "Couldn't move the folder",
    deleteFolderFailed: "Couldn't delete the folder",
    // templates.ts
    loadTemplatesFailed: "Couldn't load templates",
    publishTemplateFailed: "Couldn't publish the template",
    loadTemplateFailed: "Couldn't load the template",
    updateTemplateFailed: "Couldn't update the template",
    unpublishTemplateFailed: "Couldn't unpublish the template",
    templateNotFound: "Template not found",
    reportTemplateFailed: "Couldn't report this template",
    loadReportsFailed: "Couldn't load reports",
    loadPerformanceFailed: "Couldn't load template performance",
    closeReportFailed: "Couldn't close this report",
    submitForReviewFailed: "Couldn't submit this template for review",
    loadReviewQueueFailed: "Couldn't load the review queue",
    recordDecisionFailed: "Couldn't record this decision",
    createFromTemplateFailed: "Couldn't create a document from this template",
    // share-links.ts
    createShareLinkFailed: "Couldn't create the share link",
    loadShareLinksFailed: "Couldn't load share links",
    revokeShareLinkFailed: "Couldn't revoke the share link",
    revokeShareLinksFailed: "Couldn't revoke the share links",
    invalidShareLink: "Invalid share link",
    shareLinkExpired: "Share link has expired",
    // notifications.ts
    loadNotificationsFailed: "Couldn't load notifications",
    loadUnreadCountFailed: "Couldn't load the unread count",
    markNotificationsReadFailed: "Couldn't mark notifications as read",
    reportCommentNotificationFailed: "Couldn't report comment notification",
    // files.ts
    fileUploadFailed: "File upload failed",
    // thumbnails.ts
    thumbnailUploadFailed: "Thumbnail upload failed",
    // demo.ts
    copyDemoFailed: "Couldn't copy the demo",
    // doc-styles.ts
    loadDefaultStylesFailed: "Couldn't load default styles",
    saveDefaultStylesFailed: "Couldn't save default styles",
    // miro.ts
    importMiroFailed: "Couldn't import the Miro board",
    miroImportCutShort: "The Miro import ended before it finished. Try again",
    // images.ts
    uploadFailed: (reason: string) => `Upload failed: ${reason}`,
  },
  ko: {
    // documents.ts
    createDocumentFailed: "문서를 만들지 못했습니다",
    loadDocumentsFailed: "문서 목록을 불러오지 못했습니다",
    loadDocumentFailed: "문서를 불러오지 못했습니다",
    documentNotFound: "문서를 찾을 수 없습니다",
    renameDocumentFailed: "문서 이름을 바꾸지 못했습니다",
    moveDocumentFailed: "문서를 옮기지 못했습니다",
    copyDocumentFailed: "문서를 복사하지 못했습니다",
    copyDocumentsFailed: "문서들을 복사하지 못했습니다",
    trashDocumentFailed: "문서를 휴지통으로 옮기지 못했습니다",
    deleteDocumentForeverFailed: "문서를 영구 삭제하지 못했습니다",
    restoreDocumentFailed: "문서를 복원하지 못했습니다",
    removeSamplesFailed: "샘플 문서를 삭제하지 못했습니다",
    loadTrashFailed: "휴지통을 불러오지 못했습니다",
    moveDocumentsFailed: "문서들을 옮기지 못했습니다",
    deleteDocumentsFailed: "문서들을 삭제하지 못했습니다",
    deleteDocumentsForeverFailed: "문서들을 영구 삭제하지 못했습니다",
    // folders.ts
    loadFoldersFailed: "폴더를 불러오지 못했습니다",
    createFolderFailed: "폴더를 만들지 못했습니다",
    renameFolderFailed: "폴더 이름을 바꾸지 못했습니다",
    moveFolderFailed: "폴더를 옮기지 못했습니다",
    deleteFolderFailed: "폴더를 삭제하지 못했습니다",
    // templates.ts
    loadTemplatesFailed: "템플릿 목록을 불러오지 못했습니다",
    publishTemplateFailed: "템플릿을 게시하지 못했습니다",
    loadTemplateFailed: "템플릿을 불러오지 못했습니다",
    updateTemplateFailed: "템플릿을 업데이트하지 못했습니다",
    unpublishTemplateFailed: "템플릿 게시를 취소하지 못했습니다",
    templateNotFound: "템플릿을 찾을 수 없습니다",
    reportTemplateFailed: "이 템플릿을 신고하지 못했습니다",
    loadReportsFailed: "신고 목록을 불러오지 못했습니다",
    loadPerformanceFailed: "템플릿 성과를 불러오지 못했습니다",
    closeReportFailed: "이 신고를 종료하지 못했습니다",
    submitForReviewFailed: "이 템플릿의 검토를 요청하지 못했습니다",
    loadReviewQueueFailed: "검토 대기열을 불러오지 못했습니다",
    recordDecisionFailed: "이 결정을 기록하지 못했습니다",
    createFromTemplateFailed: "이 템플릿으로 문서를 만들지 못했습니다",
    // share-links.ts
    createShareLinkFailed: "공유 링크를 만들지 못했습니다",
    loadShareLinksFailed: "공유 링크를 불러오지 못했습니다",
    revokeShareLinkFailed: "공유 링크를 취소하지 못했습니다",
    revokeShareLinksFailed: "공유 링크를 취소하지 못했습니다",
    invalidShareLink: "유효하지 않은 공유 링크입니다",
    shareLinkExpired: "공유 링크가 만료되었습니다",
    // notifications.ts
    loadNotificationsFailed: "알림을 불러오지 못했습니다",
    loadUnreadCountFailed: "읽지 않은 알림 수를 불러오지 못했습니다",
    markNotificationsReadFailed: "알림을 읽음으로 표시하지 못했습니다",
    reportCommentNotificationFailed: "댓글 알림을 보내지 못했습니다",
    // files.ts
    fileUploadFailed: "파일을 업로드하지 못했습니다",
    // thumbnails.ts
    thumbnailUploadFailed: "썸네일을 업로드하지 못했습니다",
    // demo.ts
    copyDemoFailed: "데모를 복사하지 못했습니다",
    // doc-styles.ts
    loadDefaultStylesFailed: "기본 스타일을 불러오지 못했습니다",
    saveDefaultStylesFailed: "기본 스타일을 저장하지 못했습니다",
    // miro.ts
    importMiroFailed: "Miro 보드를 가져오지 못했습니다",
    miroImportCutShort: "Miro 가져오기가 끝나기 전에 중단되었습니다. 다시 시도하세요",
    // images.ts
    uploadFailed: (reason: string) => `업로드하지 못했습니다: ${reason}`,
  },
});
