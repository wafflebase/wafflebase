import { defineMessages } from "@wafflebase/core/i18n";

/** The grid's right-click menu (`components/sheet-context-menu.tsx`). */
export const sheetContextMenuMessages = defineMessages({
  en: {
    cut: "Cut",
    copy: "Copy",
    paste: "Paste",
    pasteValues: "Paste values only",
    deleteValues: "Delete values",
    fillDown: "Fill down",
    fillRight: "Fill right",
    insertComment: "Insert comment",
    sendToChat: "Send to chat",
    dataValidation: "Data validation",
    insertPivotTable: "Insert pivot table",
    deleteImage: "Delete image",
    insertRowsAbove: (n: number) =>
      n > 1 ? `Insert ${n} rows above` : "Insert row above",
    insertRowsBelow: (n: number) =>
      n > 1 ? `Insert ${n} rows below` : "Insert row below",
    insertColumnsLeft: (n: number) =>
      n > 1 ? `Insert ${n} columns left` : "Insert column left",
    insertColumnsRight: (n: number) =>
      n > 1 ? `Insert ${n} columns right` : "Insert column right",
    deleteRows: (n: number) => (n > 1 ? `Delete ${n} rows` : "Delete row"),
    deleteColumns: (n: number) =>
      n > 1 ? `Delete ${n} columns` : "Delete column",
    hideRows: (n: number) => (n > 1 ? `Hide ${n} rows` : "Hide row"),
    hideColumns: (n: number) =>
      n > 1 ? `Hide ${n} columns` : "Hide column",
    showRow: (row: number) => `Show row ${row}`,
    showRows: (from: number, to: number) => `Show rows ${from}–${to}`,
    showColumn: (column: string) => `Show column ${column}`,
    showColumns: (from: string, to: string) =>
      `Show columns ${from}–${to}`,
    freezeUpToRow: (row: number) => `Freeze up to row ${row}`,
    freezeUpToColumn: (column: string) => `Freeze up to column ${column}`,
    unfreezeRows: "Unfreeze rows",
    unfreezeColumns: "Unfreeze columns",
  },
  ko: {
    cut: "잘라내기",
    copy: "복사",
    paste: "붙여넣기",
    pasteValues: "값만 붙여넣기",
    deleteValues: "값 삭제",
    fillDown: "아래로 채우기",
    fillRight: "오른쪽으로 채우기",
    insertComment: "댓글 삽입",
    sendToChat: "채팅으로 보내기",
    dataValidation: "데이터 확인",
    insertPivotTable: "피벗 테이블 삽입",
    deleteImage: "이미지 삭제",
    insertRowsAbove: (n: number) =>
      n > 1 ? `위에 행 ${n}개 삽입` : "위에 행 삽입",
    insertRowsBelow: (n: number) =>
      n > 1 ? `아래에 행 ${n}개 삽입` : "아래에 행 삽입",
    insertColumnsLeft: (n: number) =>
      n > 1 ? `왼쪽에 열 ${n}개 삽입` : "왼쪽에 열 삽입",
    insertColumnsRight: (n: number) =>
      n > 1 ? `오른쪽에 열 ${n}개 삽입` : "오른쪽에 열 삽입",
    deleteRows: (n: number) => (n > 1 ? `행 ${n}개 삭제` : "행 삭제"),
    deleteColumns: (n: number) => (n > 1 ? `열 ${n}개 삭제` : "열 삭제"),
    hideRows: (n: number) => (n > 1 ? `행 ${n}개 숨기기` : "행 숨기기"),
    hideColumns: (n: number) => (n > 1 ? `열 ${n}개 숨기기` : "열 숨기기"),
    showRow: (row: number) => `${row}행 표시`,
    showRows: (from: number, to: number) => `${from}–${to}행 표시`,
    showColumn: (column: string) => `${column}열 표시`,
    showColumns: (from: string, to: string) => `${from}–${to}열 표시`,
    freezeUpToRow: (row: number) => `${row}행까지 고정`,
    freezeUpToColumn: (column: string) => `${column}열까지 고정`,
    unfreezeRows: "행 고정 해제",
    unfreezeColumns: "열 고정 해제",
  },
});
