import { defineMessages } from "@wafflebase/core/i18n";

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const count = (n: number) => n.toLocaleString("ko-KR");

/** The spreadsheet header's Export menu and its toasts. */
export const sheetExportMessages = defineMessages({
  en: {
    export: "Export",
    exportSpreadsheet: "Export spreadsheet",
    csv: "CSV, current tab (.csv)",
    fallbackTitle: "spreadsheet",
    exporting: (title: string) => `Exporting "${title}"…`,
    progress: (done: number, total: number) =>
      `${done.toLocaleString("en-US")} / ${total.toLocaleString("en-US")} cells`,
    exported: (title: string) => `Exported "${title}"`,
    failed: (title: string) => `Couldn't export "${title}". Try again.`,
    leftOut: (items: string[]) => `Not in the file: ${items.join(", ")}.`,
    asValues: (items: string[]) => `Saved as values: ${items.join(", ")}.`,
    renamed: (n: number) =>
      `${plural(n, "tab")} renamed to fit Excel's naming rules.`,
    items: {
      charts: (n: number) => plural(n, "chart"),
      images: (n: number) => plural(n, "image"),
      shapes: (n: number) => plural(n, "shape"),
      comments: (n: number) => plural(n, "comment"),
      conditionalFormats: (n: number) =>
        plural(n, "conditional formatting rule"),
      hyperlinks: (n: number) => plural(n, "link"),
      dataValidations: (n: number) => plural(n, "data validation rule"),
      filters: (n: number) => plural(n, "filter condition"),
      pivotTables: (n: number) => plural(n, "pivot table"),
      tabs: (n: number) => plural(n, "data source tab"),
      formulas: (n: number) => plural(n, "formula"),
      cellsOutsideGrid: (n: number) =>
        `${plural(n, "cell")} past Excel's last column`,
      truncatedCells: (n: number) =>
        `the end of ${plural(n, "cell")} with very long text`,
      merges: (n: number) => plural(n, "overlapping merge"),
      emptyCellFormats: "formatting of some empty cells",
    },
  },
  ko: {
    export: "내보내기",
    exportSpreadsheet: "스프레드시트 내보내기",
    csv: "CSV, 현재 탭 (.csv)",
    fallbackTitle: "스프레드시트",
    exporting: (title: string) => `‘${title}’ 내보내는 중…`,
    progress: (done: number, total: number) =>
      `셀 ${count(done)} / ${count(total)}`,
    exported: (title: string) => `‘${title}’을(를) 내보냈습니다`,
    failed: (title: string) =>
      `‘${title}’을(를) 내보내지 못했습니다. 다시 시도하세요.`,
    leftOut: (items: string[]) =>
      `파일에 포함되지 않은 항목: ${items.join(", ")}.`,
    asValues: (items: string[]) => `값으로 저장한 항목: ${items.join(", ")}.`,
    renamed: (n: number) =>
      `Excel 이름 규칙에 맞게 탭 ${count(n)}개의 이름을 바꿨습니다.`,
    items: {
      charts: (n: number) => `차트 ${count(n)}개`,
      images: (n: number) => `이미지 ${count(n)}개`,
      shapes: (n: number) => `도형 ${count(n)}개`,
      comments: (n: number) => `댓글 ${count(n)}개`,
      conditionalFormats: (n: number) => `조건부 서식 규칙 ${count(n)}개`,
      hyperlinks: (n: number) => `링크 ${count(n)}개`,
      dataValidations: (n: number) => `데이터 확인 규칙 ${count(n)}개`,
      filters: (n: number) => `필터 조건 ${count(n)}개`,
      pivotTables: (n: number) => `피벗 테이블 ${count(n)}개`,
      tabs: (n: number) => `데이터 소스 탭 ${count(n)}개`,
      formulas: (n: number) => `수식 ${count(n)}개`,
      cellsOutsideGrid: (n: number) =>
        `Excel의 마지막 열을 벗어난 셀 ${count(n)}개`,
      truncatedCells: (n: number) => `매우 긴 셀 ${count(n)}개의 뒷부분`,
      merges: (n: number) => `겹치는 병합 ${count(n)}개`,
      emptyCellFormats: "일부 빈 셀의 서식",
    },
  },
});
