import { defineMessages } from "@wafflebase/core/i18n";

/**
 * Documents pages beside the list itself: Trash, Quick look, the first-run
 * "Start a new…" panel, Remove samples, and the spreadsheet document page.
 */
export const documentsMessages = defineMessages({
  en: {
    cancel: "Cancel",
    undo: "Undo",
    noAccess: "This workspace doesn't exist, or you no longer have access to it.",
    restoreFailed: "Couldn't restore. Open Trash to try again.",
    quickLook: {
      /** One document of each type, for the Quick look caption. */
      types: {
        sheet: "Sheet",
        doc: "Doc",
        note: "Note",
        slides: "Slides",
        pdf: "PDF",
        image: "Image",
        board: "Board",
        file: "File",
      } as Record<string, string>,
      noPreview: "No preview yet",
      close: "Close",
      previous: "Previous document",
      next: "Next document",
      modified: (when: string) => `Modified ${when}`,
      position: (n: number, total: number) => `${n} of ${total}`,
      open: "Open",
    },
    samples: {
      remove: "Remove samples",
      restored: (n: number) =>
        n === 1 ? "Sample restored" : `${n} samples restored`,
      removed: (n: number) =>
        n === 1 ? "Moved 1 sample to Trash" : `Moved ${n} samples to Trash`,
      removeFailed: "Couldn't remove the samples. Try again.",
    },
    trash: {
      cannotManage:
        "Only the document's owner or a workspace owner can restore or delete it",
      loss: "It can no longer be opened, restored or reached through its share links. This can't be undone.",
      restoredOne: (title: string) => `Restored “${title}”`,
      restoreFailed: "Couldn't restore the document. Try again.",
      deletedForever: (n: number) =>
        n === 1
          ? "Document deleted forever"
          : `${n} documents deleted forever`,
      deleteForeverFailed: "Couldn't delete forever. Try again.",
      loadFailed: "Couldn't load the Trash.",
      intro:
        "Documents here can be restored to where they were, or deleted forever.",
      empty: "Empty trash",
      emptyTitle: "Trash is empty",
      emptyHint:
        "Documents you move to the Trash wait here until you restore them or delete them forever.",
      title: "Title",
      deleted: "Deleted",
      actions: "Actions",
      restore: "Restore",
      restoreLabel: (title: string) => `Restore ${title}`,
      deleteForever: "Delete forever",
      deleteForeverLabel: (title: string) => `Delete ${title} forever`,
      confirmOne: (title: string) => `Delete “${title}” forever?`,
      confirmAll: "Empty trash?",
      confirmAllDescription: (n: number) =>
        `This deletes ${n === 1 ? "1 document" : `${n} documents`} forever: they can no longer be opened, restored or reached through their share links. This can't be undone.`,
      confirmAllDescriptionPartial: (n: number) =>
        `This deletes ${n === 1 ? "1 document" : `${n} documents`} forever: they can no longer be opened, restored or reached through their share links. This can't be undone. Documents you can't manage stay in the Trash.`,
    },
    startNew: {
      region: "Start a new document",
      nothingYet: "Nothing here yet",
      hintWithTemplates:
        "Start from a blank document or a template, or import a file.",
      hint: "Start from a blank document, or import a file.",
      heading: "Start a new…",
      /** The one-word names the blank row uses. */
      shortLabels: {
        doc: "Doc",
        sheet: "Sheet",
        slides: "Slides",
        note: "Notes",
        board: "Board",
      } as Record<string, string>,
      createdFromTemplate: "Document created from template",
      templateFailed:
        "Couldn't create a document from this template. Check your connection and try again.",
      featured: "Featured templates",
      seeAll: "See all templates",
      useTemplate: (title: string) => `Use template ${title}`,
      creating: "Creating…",
    },
    detail: {
      loading: "Loading…",
      importFailed: "Couldn't load the imported workbook",
      importFailedWith: (message: string) =>
        `Couldn't load the imported workbook: ${message}`,
      notFound: "Document not found",
      /** Default names of new tabs (persisted). */
      pivotTable: "Pivot Table",
      pivotTableFirst: "Pivot Table 1",
      dataSource: "Data source",
      lakehouse: "Lakehouse",
      tabNameTaken: (name: string) => `Tab name "${name}" already exists.`,
      deletedPivots: (n: number) =>
        n === 1
          ? "Deleted 1 dependent pivot table."
          : `Deleted ${n} dependent pivot tables.`,
      cannotDelete: "Cannot delete: all remaining tabs depend on this sheet.",
      duplicateFailed: "Could not duplicate this sheet.",
      deleteTab: "Delete tab",
      referencedBy: (n: number) =>
        n === 1
          ? "This tab is referenced by a pivot table. Deleting it will also remove:"
          : `This tab is referenced by ${n} pivot tables. Deleting it will also remove:`,
      deleteAll: "Delete all",
      /** Header panel toggles: what the panel holds, lower case. */
      commentsPanel: "comments",
      historyPanel: "version history",
    },
  },
  ko: {
    cancel: "취소",
    undo: "실행 취소",
    noAccess: "존재하지 않거나 더 이상 액세스할 수 없는 워크스페이스입니다.",
    restoreFailed: "복원하지 못했습니다. 휴지통을 열어 다시 시도하세요.",
    quickLook: {
      types: {
        sheet: "스프레드시트",
        doc: "문서",
        note: "노트",
        slides: "프레젠테이션",
        pdf: "PDF 파일",
        image: "이미지",
        board: "보드",
        file: "파일",
      },
      noPreview: "아직 미리보기가 없습니다",
      close: "닫기",
      previous: "이전 문서",
      next: "다음 문서",
      modified: (when: string) => `수정: ${when}`,
      position: (n: number, total: number) => `${n}/${total}`,
      open: "열기",
    },
    samples: {
      remove: "샘플 삭제",
      restored: (n: number) =>
        n === 1 ? "샘플을 복원했습니다" : `샘플 ${n}개를 복원했습니다`,
      removed: (n: number) => `샘플 ${n}개를 휴지통으로 옮겼습니다`,
      removeFailed: "샘플을 삭제하지 못했습니다. 다시 시도하세요.",
    },
    trash: {
      cannotManage:
        "문서 소유자나 워크스페이스 소유자만 복원하거나 삭제할 수 있습니다",
      loss: "더 이상 열거나 복원할 수 없고 공유 링크로도 접근할 수 없습니다. 이 작업은 되돌릴 수 없습니다.",
      restoredOne: (title: string) => `“${title}”을(를) 복원했습니다`,
      restoreFailed: "문서를 복원하지 못했습니다. 다시 시도하세요.",
      deletedForever: (n: number) =>
        n === 1 ? "문서를 영구 삭제했습니다" : `문서 ${n}개를 영구 삭제했습니다`,
      deleteForeverFailed: "영구 삭제하지 못했습니다. 다시 시도하세요.",
      loadFailed: "휴지통을 불러오지 못했습니다.",
      intro: "여기 있는 문서는 원래 위치로 복원하거나 영구 삭제할 수 있습니다.",
      empty: "휴지통 비우기",
      emptyTitle: "휴지통이 비어 있습니다",
      emptyHint:
        "휴지통으로 옮긴 문서는 복원하거나 영구 삭제할 때까지 여기에 보관됩니다.",
      title: "제목",
      deleted: "삭제일",
      actions: "작업",
      restore: "복원",
      restoreLabel: (title: string) => `${title} 복원`,
      deleteForever: "영구 삭제",
      deleteForeverLabel: (title: string) => `${title} 영구 삭제`,
      confirmOne: (title: string) => `“${title}”을(를) 영구 삭제하시겠습니까?`,
      confirmAll: "휴지통을 비우시겠습니까?",
      confirmAllDescription: (n: number) =>
        `문서 ${n}개가 영구 삭제됩니다. 더 이상 열거나 복원할 수 없고 공유 링크로도 접근할 수 없습니다. 이 작업은 되돌릴 수 없습니다.`,
      confirmAllDescriptionPartial: (n: number) =>
        `문서 ${n}개가 영구 삭제됩니다. 더 이상 열거나 복원할 수 없고 공유 링크로도 접근할 수 없습니다. 이 작업은 되돌릴 수 없습니다. 내가 관리할 수 없는 문서는 휴지통에 남습니다.`,
    },
    startNew: {
      region: "새 문서 시작",
      nothingYet: "아직 아무것도 없습니다",
      hintWithTemplates:
        "빈 문서나 템플릿으로 시작하거나 파일을 가져오세요.",
      hint: "빈 문서로 시작하거나 파일을 가져오세요.",
      heading: "새로 시작…",
      shortLabels: {
        doc: "문서",
        sheet: "스프레드시트",
        slides: "프레젠테이션",
        note: "노트",
        board: "보드",
      },
      createdFromTemplate: "템플릿으로 문서를 만들었습니다",
      templateFailed:
        "이 템플릿으로 문서를 만들지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
      featured: "추천 템플릿",
      seeAll: "모든 템플릿 보기",
      useTemplate: (title: string) => `${title} 템플릿 사용`,
      creating: "만드는 중…",
    },
    detail: {
      loading: "불러오는 중…",
      importFailed: "가져온 통합 문서를 불러오지 못했습니다",
      importFailedWith: (message: string) =>
        `가져온 통합 문서를 불러오지 못했습니다: ${message}`,
      notFound: "문서를 찾을 수 없습니다",
      pivotTable: "피벗 테이블",
      pivotTableFirst: "피벗 테이블 1",
      dataSource: "데이터 소스",
      lakehouse: "레이크하우스",
      tabNameTaken: (name: string) => `"${name}" 탭 이름이 이미 있습니다.`,
      deletedPivots: (n: number) =>
        `종속된 피벗 테이블 ${n}개를 삭제했습니다.`,
      cannotDelete: "삭제할 수 없습니다. 남은 탭이 모두 이 시트를 참조합니다.",
      duplicateFailed: "이 시트를 복제하지 못했습니다.",
      deleteTab: "탭 삭제",
      referencedBy: (n: number) =>
        n === 1
          ? "피벗 테이블이 이 탭을 참조합니다. 이 탭을 삭제하면 다음도 함께 삭제됩니다."
          : `피벗 테이블 ${n}개가 이 탭을 참조합니다. 이 탭을 삭제하면 다음도 함께 삭제됩니다.`,
      deleteAll: "모두 삭제",
      commentsPanel: "댓글",
      historyPanel: "버전 기록",
    },
  },
});
