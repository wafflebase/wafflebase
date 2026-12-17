import { defineMessages } from '@wafflebase/core/i18n';

/**
 * Import errors (shown to the user by the upload flow) and the names given
 * to imported sheets that have none. Names are stored, so they stay in the
 * importer's language.
 */
export const sheetsImportMessages = defineMessages({
  en: {
    names: {
      sheet: (n: number) => `Sheet${n}`,
      importedSheet: 'Imported Sheet',
      importedJson: 'Imported JSON',
      importedParquet: 'Imported Parquet',
    },
    errors: {
      tooManyColumns: (n: number) =>
        `This file has too many columns to import (${n}).`,
      rowTooLarge: 'This file has too much data in a single row to import.',
      noData: 'This file does not contain any data.',
      noRecords: (format: string) => `${format} import contains no records`,
      noColumns: (format: string) => `${format} import contains no columns`,
      jsonShape: 'JSON must be an object or an array of objects',
      jsonRecordNotObject: (n: number) => `JSON record ${n} must be an object`,
      ndjsonInvalid: (line: number, detail: string) =>
        detail
          ? `Invalid NDJSON at line ${line}: ${detail}`
          : `Invalid NDJSON at line ${line}`,
      ndjsonLineNotObject: (line: number) =>
        `NDJSON line ${line} must be a JSON object`,
      parquetCellLimit: (limit: string) =>
        `Parquet import exceeds the ${limit}-cell limit`,
      parquetSheetLimit: 'Parquet import exceeds the spreadsheet limit',
      xlsxNoWorkbook: 'Invalid .xlsx file: missing workbook metadata.',
      xlsxNoSheets: 'This .xlsx file does not contain any sheets.',
      xlsxUnresolvedSheet: (relationship: string, sheet: string) =>
        `Invalid .xlsx file: unresolved worksheet relationship "${relationship}" for sheet "${sheet}".`,
      xlsxMissingSheet: (sheet: string) =>
        `Invalid .xlsx file: missing worksheet "${sheet}".`,
      xlsxBadXml: (path: string) => `Invalid XLSX XML in ${path}.`,
    },
  },
  ko: {
    names: {
      sheet: (n: number) => `시트${n}`,
      importedSheet: '가져온 시트',
      importedJson: '가져온 JSON',
      importedParquet: '가져온 Parquet',
    },
    errors: {
      tooManyColumns: (n: number) =>
        `열이 너무 많아 이 파일을 가져올 수 없습니다(${n}개).`,
      rowTooLarge: '한 행의 데이터가 너무 많아 이 파일을 가져올 수 없습니다.',
      noData: '이 파일에는 데이터가 없습니다.',
      noRecords: (format: string) => `가져올 ${format} 레코드가 없습니다.`,
      noColumns: (format: string) => `가져올 ${format} 열이 없습니다.`,
      jsonShape: 'JSON은 객체이거나 객체의 배열이어야 합니다.',
      jsonRecordNotObject: (n: number) =>
        `JSON ${n}번째 레코드가 객체가 아닙니다.`,
      ndjsonInvalid: (line: number, detail: string) =>
        detail
          ? `NDJSON ${line}번째 줄이 올바르지 않습니다: ${detail}`
          : `NDJSON ${line}번째 줄이 올바르지 않습니다.`,
      ndjsonLineNotObject: (line: number) =>
        `NDJSON ${line}번째 줄이 JSON 객체가 아닙니다.`,
      parquetCellLimit: (limit: string) =>
        `Parquet 파일이 가져오기 한도(${limit}개 셀)를 초과합니다.`,
      parquetSheetLimit: 'Parquet 파일이 스프레드시트 한도를 초과합니다.',
      xlsxNoWorkbook:
        '올바르지 않은 .xlsx 파일입니다. 통합 문서 정보가 없습니다.',
      xlsxNoSheets: '이 .xlsx 파일에는 시트가 없습니다.',
      xlsxUnresolvedSheet: (relationship: string, sheet: string) =>
        `올바르지 않은 .xlsx 파일입니다. "${sheet}" 시트의 워크시트 관계 "${relationship}"을(를) 찾을 수 없습니다.`,
      xlsxMissingSheet: (sheet: string) =>
        `올바르지 않은 .xlsx 파일입니다. "${sheet}" 워크시트가 없습니다.`,
      xlsxBadXml: (path: string) => `${path}의 XLSX XML이 올바르지 않습니다.`,
    },
  },
});
