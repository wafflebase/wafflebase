import { defineMessages } from '@wafflebase/core/i18n';

/**
 * What an `ImportReport` notice counts. Each is a non-zero counter worth
 * telling the user about after a best-effort PPTX import.
 */
export type ImportNoticeKind =
  | 'groupsFlattened'
  | 'textBoxesPreScaled'
  | 'textColumnsReversed'
  | 'unknownShapes'
  | 'unknownLayoutTypes'
  | 'skippedImages'
  | 'svgFallbacks'
  | 'skippedFonts'
  | 'paintsApproximated'
  | 'themePicturesApproximated'
  | 'transitionsApproximated'
  | 'importedCharts'
  | 'unsupportedCharts'
  | 'animationPresetsUnmapped'
  | 'animationTargetsMissing'
  | 'animationTriggersDropped'
  | 'animationMediaDropped';

/**
 * The PPTX import summary shown after an upload. Each notice phrase is a
 * whole clause in its language; `summary` owns how a language lists them.
 */
export const pptxImportMessages = defineMessages<{
  notices: Record<ImportNoticeKind, (n: number) => string>;
  clean: string;
  summary: (notices: string[]) => string;
}>({
  en: {
    notices: {
      groupsFlattened: (n) => `${n} group(s) expanded`,
      textBoxesPreScaled: (n) => `${n} text box(es) pre-scaled`,
      textColumnsReversed: (n) => `${n} vertical text box(es) with columns from the left → from the right`,
      unknownShapes: (n) => `${n} unknown shape(s) → rect`,
      unknownLayoutTypes: (n) => `${n} unknown layout type(s)`,
      skippedImages: (n) => `${n} image(s) skipped`,
      svgFallbacks: (n) => `${n} SVG picture(s) → lower-resolution image`,
      skippedFonts: (n) => `${n} embedded font(s) skipped`,
      paintsApproximated: (n) => `${n} pattern/gradient paint(s) simplified`,
      themePicturesApproximated: (n) => `${n} theme picture fill(s) approximated`,
      transitionsApproximated: (n) => `${n} transition(s) approximated`,
      importedCharts: (n) => `${n} chart(s) imported`,
      unsupportedCharts: (n) =>
        `${n} unsupported chart/graphic(s) → placeholder`,
      animationPresetsUnmapped: (n) => `${n} animation preset(s) unmapped`,
      animationTargetsMissing: (n) => `${n} animation target(s) missing`,
      animationTriggersDropped: (n) => `${n} animation trigger(s) dropped`,
      animationMediaDropped: (n) => `${n} animation media node(s) dropped`,
    },
    clean: 'Imported with no fallbacks.',
    summary: (notices) => `Imported with ${notices.join(', ')}.`,
  },
  ko: {
    notices: {
      groupsFlattened: (n) => `그룹 ${n}개 펼침`,
      textBoxesPreScaled: (n) => `텍스트 상자 ${n}개 크기 미리 조정`,
      textColumnsReversed: (n) => `단이 왼쪽에서 시작하는 세로쓰기 텍스트 ${n}개 → 오른쪽에서 시작`,
      unknownShapes: (n) => `알 수 없는 도형 ${n}개 → 사각형`,
      unknownLayoutTypes: (n) => `알 수 없는 레이아웃 유형 ${n}개`,
      skippedImages: (n) => `이미지 ${n}개 건너뜀`,
      svgFallbacks: (n) => `SVG 그림 ${n}개 → 저해상도 이미지`,
      skippedFonts: (n) => `포함된 글꼴 ${n}개 건너뜀`,
      paintsApproximated: (n) => `패턴/그라데이션 ${n}개 단순화`,
      themePicturesApproximated: (n) => `테마 그림 채우기 ${n}개 근사 처리`,
      transitionsApproximated: (n) => `전환 효과 ${n}개 근사 처리`,
      importedCharts: (n) => `차트 ${n}개 가져옴`,
      unsupportedCharts: (n) =>
        `지원되지 않는 차트/그래픽 ${n}개 → 자리표시자`,
      animationPresetsUnmapped: (n) => `매핑되지 않은 애니메이션 프리셋 ${n}개`,
      animationTargetsMissing: (n) => `대상을 찾지 못한 애니메이션 ${n}개`,
      animationTriggersDropped: (n) => `애니메이션 트리거 ${n}개 제외`,
      animationMediaDropped: (n) => `애니메이션 미디어 노드 ${n}개 제외`,
    },
    clean: '대체 처리 없이 가져왔습니다.',
    summary: (notices) => `가져오기 완료: ${notices.join(', ')}.`,
  },
});
