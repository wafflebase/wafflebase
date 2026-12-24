import { defineMessages } from '@wafflebase/core/i18n';

/**
 * What an `ImportReport` notice counts. Each is a non-zero counter worth
 * telling the user about after a best-effort PPTX import.
 */
export type ImportNoticeKind =
  | 'groupsFlattened'
  | 'textBoxesPreScaled'
  | 'unknownShapes'
  | 'unknownLayoutTypes'
  | 'skippedImages'
  | 'svgFallbacks'
  | 'skippedFonts'
  | 'paintsApproximated'
  | 'picturesApproximated'
  | 'textApproximated'
  | 'linksDropped'
  | 'effectsApproximated'
  | 'linesApproximated'
  | 'transitionsApproximated'
  | 'importedCharts'
  | 'chartsSimplified'
  | 'unsupportedCharts'
  | 'smartArtPlaceholders'
  | 'smartArtApproximated'
  | 'objectsAsPictures'
  | 'metafilesApproximated'
  | 'pictureEffectsDropped'
  | 'animationPresetsUnmapped'
  | 'animationsApproximated'
  | 'animationTargetsMissing'
  | 'animationTriggersDropped'
  | 'animationMediaDropped'
  | 'commentsDropped'
  | 'commentExtrasDropped'
  | 'commentAnchorsWidened';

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
      unknownShapes: (n) => `${n} unknown shape(s) → rect`,
      unknownLayoutTypes: (n) => `${n} unknown layout type(s)`,
      skippedImages: (n) => `${n} image(s) skipped`,
      svgFallbacks: (n) => `${n} SVG picture(s) → lower-resolution image`,
      skippedFonts: (n) => `${n} embedded font(s) skipped`,
      paintsApproximated: (n) => `${n} pattern/gradient paint(s) simplified`,
      picturesApproximated: (n) => `${n} tiled picture(s) stretched`,
      textApproximated: (n) => `${n} text effect(s) simplified`,
      linksDropped: (n) => `${n} link(s) dropped`,
      effectsApproximated: (n) => `${n} 3-D or other effect(s) simplified`,
      linesApproximated: (n) => `${n} multiple table border(s) drawn as one line`,
      transitionsApproximated: (n) => `${n} transition(s) approximated`,
      importedCharts: (n) => `${n} chart(s) imported`,
      chartsSimplified: (n) => `${n} chart(s) drawn without some details`,
      unsupportedCharts: (n) =>
        `${n} unsupported chart/graphic(s) → placeholder or picture`,
      smartArtPlaceholders: (n) => `${n} SmartArt graphic(s) → placeholder`,
      smartArtApproximated: (n) => `${n} SmartArt graphic(s) laid out again, may differ slightly`,
      objectsAsPictures: (n) => `${n} embedded object(s) → picture`,
      metafilesApproximated: (n) => `${n} EMF/WMF/PICT picture(s) drawn in part`,
      pictureEffectsDropped: (n) => `${n} picture recoloring(s) dropped`,
      animationPresetsUnmapped: (n) => `${n} animation preset(s) unmapped`,
      animationsApproximated: (n) => `${n} animation(s) approximated`,
      animationTargetsMissing: (n) => `${n} animation target(s) missing`,
      animationTriggersDropped: (n) => `${n} animation trigger(s) dropped`,
      animationMediaDropped: (n) => `${n} animation media node(s) dropped`,
      commentsDropped: (n) => `${n} comment(s) dropped`,
      commentExtrasDropped: (n) =>
        `reactions or tasks of ${n} comment(s) dropped`,
      commentAnchorsWidened: (n) =>
        `${n} comment(s) moved from a text or object to its shape or slide`,
    },
    clean: 'Imported with no fallbacks.',
    summary: (notices) => `Imported with ${notices.join(', ')}.`,
  },
  ko: {
    notices: {
      groupsFlattened: (n) => `그룹 ${n}개 펼침`,
      textBoxesPreScaled: (n) => `텍스트 상자 ${n}개 크기 미리 조정`,
      unknownShapes: (n) => `알 수 없는 도형 ${n}개 → 사각형`,
      unknownLayoutTypes: (n) => `알 수 없는 레이아웃 유형 ${n}개`,
      skippedImages: (n) => `이미지 ${n}개 건너뜀`,
      svgFallbacks: (n) => `SVG 그림 ${n}개 → 저해상도 이미지`,
      skippedFonts: (n) => `포함된 글꼴 ${n}개 건너뜀`,
      paintsApproximated: (n) => `패턴/그라데이션 ${n}개 단순화`,
      picturesApproximated: (n) => `바둑판식 그림 ${n}개를 늘여서 표시`,
      textApproximated: (n) => `텍스트 효과 ${n}개 단순화`,
      linksDropped: (n) => `링크 ${n}개 제외`,
      effectsApproximated: (n) => `3차원 등 효과 ${n}개 단순화`,
      linesApproximated: (n) => `표의 겹선 테두리 ${n}개를 한 줄로 표시`,
      transitionsApproximated: (n) => `전환 효과 ${n}개 근사 처리`,
      importedCharts: (n) => `차트 ${n}개 가져옴`,
      chartsSimplified: (n) => `차트 ${n}개의 일부 요소 생략`,
      unsupportedCharts: (n) =>
        `지원되지 않는 차트/그래픽 ${n}개 → 자리표시자 또는 그림`,
      smartArtPlaceholders: (n) => `SmartArt ${n}개 → 자리표시자`,
      smartArtApproximated: (n) => `SmartArt ${n}개 다시 배치됨(조금 다를 수 있음)`,
      objectsAsPictures: (n) => `포함된 개체 ${n}개 → 그림`,
      metafilesApproximated: (n) => `EMF/WMF/PICT 그림 ${n}개 일부만 표시`,
      pictureEffectsDropped: (n) => `그림 색 변경 ${n}개 제외`,
      animationPresetsUnmapped: (n) => `매핑되지 않은 애니메이션 프리셋 ${n}개`,
      animationsApproximated: (n) => `애니메이션 ${n}개 근사 처리`,
      animationTargetsMissing: (n) => `대상을 찾지 못한 애니메이션 ${n}개`,
      animationTriggersDropped: (n) => `애니메이션 트리거 ${n}개 제외`,
      animationMediaDropped: (n) => `애니메이션 미디어 노드 ${n}개 제외`,
      commentsDropped: (n) => `댓글 ${n}개 제외`,
      commentExtrasDropped: (n) => `댓글 ${n}개의 반응 또는 작업 제외`,
      commentAnchorsWidened: (n) =>
        `댓글 ${n}개를 텍스트나 개체 대신 해당 도형 또는 슬라이드에 표시`,
    },
    clean: '대체 처리 없이 가져왔습니다.',
    summary: (notices) => `가져오기 완료: ${notices.join(', ')}.`,
  },
});
