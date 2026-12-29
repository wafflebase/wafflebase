import { defineMessages } from '@wafflebase/core/i18n';
import type { HwpNoticeKind } from './report.js';

/**
 * The Hangul import summary shown after an upload (pattern: slides
 * `pptxImportMessages`). Each notice phrase is a whole clause in its
 * language; `summary` owns how a language lists them.
 */
export const hwpImportMessages = defineMessages<{
  notices: Record<HwpNoticeKind, (n: number) => string>;
  clean: string;
  summary: (notices: string[]) => string;
}>({
  en: {
    notices: {
      equations: (n) => `${n} equation(s) converted to text`,
      footnotes: (n) => `${n} footnote(s) moved to the end`,
      endnotes: (n) => `${n} endnote(s) moved to the end`,
      shapes: (n) => `${n} drawing shape(s) dropped`,
      textBoxesFlattened: (n) => `${n} text box(es) turned into paragraphs`,
      floatingObjectsInlined: (n) => `${n} floating object(s) placed inline`,
      oleObjects: (n) => `${n} embedded object(s) dropped`,
      charts: (n) => `${n} chart(s) dropped`,
      unsupportedImages: (n) => `${n} image(s) in an unsupported format skipped`,
      imagesSkipped: (n) => `${n} image(s) could not be imported`,
      nestedTablesFlattened: (n) => `${n} deeply nested table(s) flattened`,
      cellCenterLinesDropped: (n) => `${n} table cell(s) without their center line`,
      sectionsMerged: (n) => `${n} section(s) using the first section's page size and margins`,
      multiColumnFlattened: (n) => `${n} multi-column section(s) shown as one column`,
      fieldsDropped: (n) => `${n} field(s) reduced to text`,
      unknownControls: (n) => `${n} unsupported object(s) skipped`,
      evenOddHeaderFooterDropped: (n) => `${n} even/odd-page header/footer(s) dropped`,
      sectionHeaderFooterDropped: (n) => `${n} header/footer(s) of later sections dropped`,
      masterPagesDropped: (n) => `${n} master page(s) dropped`,
      pageMasterPagesDropped: (n) =>
        `${n} master page(s) for the last page or a given page dropped (one header applies to every page)`,
      distributionDecrypted: () => 'distribution document opened',
    },
    clean: 'Imported everything as is.',
    summary: (notices) => `Imported with ${notices.join(', ')}.`,
  },
  ko: {
    notices: {
      equations: (n) => `수식 ${n}개를 텍스트로 변환함`,
      footnotes: (n) => `각주 ${n}개 문서 끝으로 이동`,
      endnotes: (n) => `미주 ${n}개 문서 끝으로 이동`,
      shapes: (n) => `그리기 개체 ${n}개 제외`,
      textBoxesFlattened: (n) => `글상자 ${n}개 문단으로 변환`,
      floatingObjectsInlined: (n) => `떠 있는 개체 ${n}개 본문에 배치`,
      oleObjects: (n) => `OLE 개체 ${n}개 제외`,
      charts: (n) => `차트 ${n}개 제외`,
      unsupportedImages: (n) => `지원하지 않는 형식의 이미지 ${n}개 건너뜀`,
      imagesSkipped: (n) => `이미지 ${n}개 가져오지 못함`,
      nestedTablesFlattened: (n) => `깊게 중첩된 표 ${n}개 펼침`,
      cellCenterLinesDropped: (n) => `표 셀 ${n}개의 중심선 제외`,
      sectionsMerged: (n) => `구역 ${n}개에 첫 구역의 용지·여백 적용`,
      multiColumnFlattened: (n) => `다단 구역 ${n}개 한 단으로 표시`,
      fieldsDropped: (n) => `필드 ${n}개 텍스트로 변환`,
      unknownControls: (n) => `지원하지 않는 개체 ${n}개 건너뜀`,
      evenOddHeaderFooterDropped: (n) => `홀수/짝수 쪽 머리말·꼬리말 ${n}개 제외`,
      sectionHeaderFooterDropped: (n) => `뒤 구역의 머리말·꼬리말 ${n}개 제외`,
      masterPagesDropped: (n) => `바탕쪽 ${n}개 제외`,
      pageMasterPagesDropped: (n) => `마지막 쪽·특정 쪽 바탕쪽 ${n}개 제외(모든 쪽에 같은 머리말만 지원)`,
      distributionDecrypted: () => '배포용 문서 열림',
    },
    clean: '모든 내용을 그대로 가져왔습니다.',
    summary: (notices) => `가져오기 완료: ${notices.join(', ')}.`,
  },
});
