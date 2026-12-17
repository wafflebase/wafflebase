import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The spreadsheet editor shell: toasts from the grid, comments, the link
 * card, file and image imports, and the data source / lakehouse tabs.
 * Panels and charts keep their own `*.messages.ts` tables.
 */
export const spreadsheetMessages = defineMessages({
  en: {
    selectRangeForChart: "Select a cell range to insert a chart.",
    chartNeedsRange: "Select at least 2 rows and 2 columns.",
    selectRangeForPivot: "Select a cell range to create a pivot table.",
    pivotNeedsRange: "Select at least 2 rows and 1 column.",
    imageInsertFailed:
      "Couldn't insert the image. Check your connection and try again.",
    editPivotTable: "Edit pivot table",
    comments: {
      label: "Comments",
      submit: "Comment",
      signInToComment: "Sign in to leave a comment.",
      viewOnly: "You have view-only access to this document.",
      signInRequired: "Sign in to leave a comment",
      selectCellFirst: "Select a cell before adding a comment",
      signInToReply: "Sign in to reply",
      notReady: "Spreadsheet not ready",
    },
    links: {
      label: "Links in this cell",
      copy: (url: string) => `Copy ${url}`,
    },
    imports: {
      sheet: "Imported Sheet",
      sheetN: (n: number) => `Imported Sheet ${n}`,
      json: "Imported JSON",
      parquet: "Imported Parquet",
      unterminatedQuote: "This file has an unterminated quoted field.",
      notATable:
        "This file does not look like a table. No row could be read. Check for an unterminated quote.",
    },
    image: {
      unsupportedType: (type: string) => `Unsupported file type: ${type}`,
      tooLarge: (size: string, limit: string) =>
        `Image is ${size}, over the ${limit} limit`,
      stillTooLarge: (size: string, original: string, limit: string) =>
        `Image is still ${size} after downscaling (was ${original}), over the ${limit} limit`,
      unreadable: "The file isn't a readable image",
      empty: "Image has zero dimensions",
    },
    query: {
      label: "SQL query",
      execute: "Execute",
      executing: "Executing...",
      noSource: "No data source connected to this tab",
      /** `12 rows (truncated) in 34ms` */
      summary: (rows: number, truncated: boolean, ms: number) =>
        `${rows === 1 ? "1 row" : `${rows} rows`}${truncated ? " (truncated)" : ""} in ${ms}ms`,
    },
    lakehouse: {
      noSource: "No lakehouse source connected to this tab",
      setupFailed: "Couldn't set up the lakehouse grid",
      historyFailed: "Couldn't load the commit history",
      clearFailed: "Couldn't clear the lakehouse grid",
      readFailed: "Couldn't read the lakehouse table",
      latest: "Latest",
      latestInMetadata: "Latest in configured metadata",
      loadingRows: "Loading rows…",
      noRows: "No rows loaded",
      timeTravel: "Time travel",
      commit: "Lakehouse commit",
      version: (version: string | number) => `Version ${version}`,
      snapshot: (id: string) => `Snapshot ${id}`,
      outsideHistory: (ref: string) => `${ref} · outside loaded history`,
    },
  },
  ko: {
    selectRangeForChart: "차트를 삽입할 셀 범위를 선택하세요.",
    chartNeedsRange: "2행 2열 이상을 선택하세요.",
    selectRangeForPivot: "피벗 테이블을 만들 셀 범위를 선택하세요.",
    pivotNeedsRange: "2행 1열 이상을 선택하세요.",
    imageInsertFailed:
      "이미지를 삽입하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.",
    editPivotTable: "피벗 테이블 편집",
    comments: {
      label: "댓글",
      submit: "댓글",
      signInToComment: "댓글을 남기려면 로그인하세요.",
      viewOnly: "이 문서에 대한 보기 권한만 있습니다.",
      signInRequired: "댓글을 남기려면 로그인하세요",
      selectCellFirst: "댓글을 추가하기 전에 셀을 선택하세요",
      signInToReply: "답글을 남기려면 로그인하세요",
      notReady: "스프레드시트가 아직 준비되지 않았습니다",
    },
    links: {
      label: "이 셀의 링크",
      copy: (url: string) => `${url} 복사`,
    },
    imports: {
      sheet: "가져온 시트",
      sheetN: (n: number) => `가져온 시트 ${n}`,
      json: "가져온 JSON",
      parquet: "가져온 Parquet",
      unterminatedQuote: "이 파일에 닫히지 않은 따옴표 필드가 있습니다.",
      notATable:
        "이 파일은 표 형식이 아닌 것 같습니다. 읽을 수 있는 행이 없습니다. 닫히지 않은 따옴표가 있는지 확인하세요.",
    },
    image: {
      unsupportedType: (type: string) => `지원하지 않는 파일 형식입니다: ${type}`,
      tooLarge: (size: string, limit: string) =>
        `이미지 크기(${size})가 한도(${limit})를 초과합니다`,
      stillTooLarge: (size: string, original: string, limit: string) =>
        `이미지를 줄인 후에도 크기(${size}, 원본 ${original})가 한도(${limit})를 초과합니다`,
      unreadable: "이미지로 읽을 수 없는 파일입니다",
      empty: "이미지의 크기가 0입니다",
    },
    query: {
      label: "SQL 쿼리",
      execute: "실행",
      executing: "실행 중...",
      noSource: "이 탭에 연결된 데이터 소스가 없습니다",
      summary: (rows: number, truncated: boolean, ms: number) =>
        `${rows}개 행${truncated ? "(일부만 표시)" : ""}, ${ms}ms`,
    },
    lakehouse: {
      noSource: "이 탭에 연결된 레이크하우스 소스가 없습니다",
      setupFailed: "레이크하우스 그리드를 설정하지 못했습니다",
      historyFailed: "커밋 기록을 불러오지 못했습니다",
      clearFailed: "레이크하우스 그리드를 비우지 못했습니다",
      readFailed: "레이크하우스 테이블을 읽지 못했습니다",
      latest: "최신",
      latestInMetadata: "구성된 메타데이터 기준 최신",
      loadingRows: "행 불러오는 중…",
      noRows: "불러온 행 없음",
      timeTravel: "시간 여행",
      commit: "레이크하우스 커밋",
      version: (version: string | number) => `버전 ${version}`,
      snapshot: (id: string) => `스냅샷 ${id}`,
      outsideHistory: (ref: string) => `${ref} · 불러온 기록 범위 밖`,
    },
  },
});
