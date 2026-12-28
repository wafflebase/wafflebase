import { defineMessages } from '@wafflebase/core/i18n';
import type { HwpxNoticeKind } from './report.js';

/** What an HWPX export left out. Each phrase is a whole clause in its language. */
export const hwpxExportMessages = defineMessages<{
  notices: Record<HwpxNoticeKind, (n: number) => string>;
  clean: string;
  summary: (notices: string[]) => string;
}>({
  en: {
    notices: {
      imagesSkipped: (n) => `${n} image(s) could not be loaded`,
      unsupportedImages: (n) => `${n} image(s) in a format Hangul cannot open skipped`,
      imageRotations: (n) => `${n} rotated image(s) written upright`,
      firstPageRegions: (n) => `${n} first-page header/footer(s) dropped`,
      pageMarginChanges: (n) => `${n} change(s) of page margins ignored`,
      linksDropped: (n) => `${n} link(s) reduced to text`,
      textEffects: (n) => `${n} text effect(s) simplified`,
      listMarkers: (n) => `${n} list marker(s) replaced`,
      tableRowRules: (n) => `row height or page-break rules of ${n} table(s) simplified`,
    },
    clean: 'Exported everything as is.',
    summary: (notices) => `Exported with ${notices.join(', ')}.`,
  },
  ko: {
    notices: {
      imagesSkipped: (n) => `이미지 ${n}개 불러오지 못함`,
      unsupportedImages: (n) => `한글에서 열 수 없는 형식의 이미지 ${n}개 제외`,
      imageRotations: (n) => `회전한 이미지 ${n}개 회전 없이 저장`,
      firstPageRegions: (n) => `첫 쪽 전용 머리말·꼬리말 ${n}개 제외`,
      pageMarginChanges: (n) => `문서 중간의 쪽 여백 변경 ${n}곳 무시`,
      linksDropped: (n) => `링크 ${n}개 텍스트로 변환`,
      textEffects: (n) => `글자 효과 ${n}개 단순화`,
      listMarkers: (n) => `목록 기호 ${n}개 대체`,
      tableRowRules: (n) => `표 ${n}개의 행 높이·쪽 나눔 규칙 단순화`,
    },
    clean: '모든 내용을 그대로 내보냈습니다.',
    summary: (notices) => `내보내기 완료: ${notices.join(', ')}.`,
  },
});
