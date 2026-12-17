import { defineMessages } from "@wafflebase/core/i18n";

/**
 * Document type names and the blank-document entries of the "New" menus.
 * Its own table, imported only by `document-type-meta.tsx` and
 * `create-items.ts`, so it rides in their chunk wherever they are used.
 */
export const documentTypeMessages = defineMessages({
  en: {
    /** Plural type names: filter menu, analytics, template gallery. */
    types: {
      sheet: "Sheets",
      doc: "Docs",
      note: "Notes",
      slides: "Slides",
      pdf: "PDFs",
      image: "Images",
      board: "Boards",
      form: "Forms",
      file: "Files",
    },
    /** Menu labels for creating a blank document. */
    create: {
      doc: "New document",
      sheet: "New sheet",
      slides: "New presentation",
      note: "New note",
      board: "New board",
      form: "New form",
    },
    /** Titles a new blank document is created with (persisted). */
    defaultTitles: {
      doc: "New Document",
      sheet: "New Sheet",
      slides: "New Presentation",
      note: "New Note",
      board: "Untitled board",
      form: "Untitled form",
    },
  },
  ko: {
    types: {
      sheet: "스프레드시트",
      doc: "문서",
      note: "노트",
      slides: "프레젠테이션",
      pdf: "PDF 파일",
      image: "이미지",
      board: "보드",
      form: "설문",
      file: "파일",
    },
    create: {
      doc: "새 문서",
      sheet: "새 스프레드시트",
      slides: "새 프레젠테이션",
      note: "새 노트",
      board: "새 보드",
      form: "새 설문",
    },
    defaultTitles: {
      doc: "새 문서",
      sheet: "새 스프레드시트",
      slides: "새 프레젠테이션",
      note: "새 노트",
      board: "제목 없는 보드",
      form: "제목 없는 설문",
    },
  },
});
