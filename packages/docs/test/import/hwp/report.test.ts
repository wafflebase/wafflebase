import { describe, it, expect } from 'vitest';
import { HwpImportReport, NOTICE_KINDS } from '../../../src/import/hwp/report.js';
import { hwpImportMessages } from '../../../src/import/hwp/report-messages.js';

describe('HwpImportReport.summary', () => {
  it('reports a clean import', () => {
    const r = new HwpImportReport();
    expect(r.summary('en')).toBe('Imported everything as is.');
    expect(r.summary('ko')).toBe('모든 내용을 그대로 가져왔습니다.');
  });

  it('lists non-zero notices in display order, in both languages', () => {
    const r = new HwpImportReport();
    r.imagesSkipped = 2;
    r.equations = 1;
    r.charRatioDropped = 1;
    expect(r.summary('en')).toBe(
      'Imported with 1 equation(s) converted to text, 2 image(s) could not be imported, character width ratio ignored.',
    );
    expect(r.summary('ko')).toBe('가져오기 완료: 수식 1개를 텍스트로 변환함, 이미지 2개 가져오지 못함, 장평 무시.');
  });

  it('has a message for every notice kind in every locale', () => {
    for (const locale of ['en', 'ko'] as const) {
      const t = hwpImportMessages.in(locale);
      for (const kind of NOTICE_KINDS) expect(typeof t.notices[kind](1)).toBe('string');
    }
  });
});
