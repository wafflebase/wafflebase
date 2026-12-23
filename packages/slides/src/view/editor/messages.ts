import { defineMessages } from '@wafflebase/core/i18n';

/**
 * Slides editor chrome: context menus (canvas, element, table, guide,
 * thumbnail), panel labels and tooltips. Looked up when a menu opens or a
 * panel renders, never at module scope.
 */
export const slidesEditorMessages = defineMessages({
  en: {
    // Clipboard / element actions
    copy: 'Copy',
    cut: 'Cut',
    paste: 'Paste',
    duplicate: 'Duplicate',
    delete: 'Delete',
    selectAll: 'Select all',
    group: 'Group',
    ungroup: 'Ungroup',
    bringForward: 'Bring forward',
    sendBackward: 'Send backward',
    bringToFront: 'Bring to front',
    sendToBack: 'Send to back',

    // Text box vertical anchor
    alignTextTop: 'Align text top',
    alignTextMiddle: 'Align text middle',
    alignTextBottom: 'Align text bottom',

    // Connector routing
    routingStraight: 'Straight',
    routingElbow: 'Elbow',
    routingCurved: 'Curved',

    // Table structure
    insertRowsAbove: (n: number) =>
      n > 1 ? `Insert ${n} rows above` : 'Insert row above',
    insertRowsBelow: (n: number) =>
      n > 1 ? `Insert ${n} rows below` : 'Insert row below',
    insertColumnsLeft: (n: number) =>
      n > 1 ? `Insert ${n} columns left` : 'Insert column left',
    insertColumnsRight: (n: number) =>
      n > 1 ? `Insert ${n} columns right` : 'Insert column right',
    deleteRows: (n: number) => (n > 1 ? `Delete ${n} rows` : 'Delete row'),
    deleteColumns: (n: number) =>
      n > 1 ? `Delete ${n} columns` : 'Delete column',
    mergeCells: 'Merge cells',
    unmergeCells: 'Unmerge cells',
    fillNone: 'Fill: none',
    fillWhite: 'Fill: white',
    fillLightGray: 'Fill: light gray',
    fillYellow: 'Fill: yellow',
    fillBlue: 'Fill: blue',
    fillGreen: 'Fill: green',
    fillRed: 'Fill: red',
    alignCellTop: 'Align cell top',
    alignCellMiddle: 'Align cell middle',
    alignCellBottom: 'Align cell bottom',
    cellBorderAll: 'Cell border: all',
    cellBorderOuter: 'Cell border: outer',
    cellBorderClear: 'Cell border: clear',
    distributeColumns: 'Distribute columns evenly',
    distributeRows: 'Distribute rows evenly',
    deleteTable: 'Delete table',

    // Guides
    deleteGuide: 'Delete guide',
    deleteAllVerticalGuides: 'Delete all vertical guides',
    deleteAllHorizontalGuides: 'Delete all horizontal guides',
    deleteAllGuides: 'Delete all guides',

    // Empty-canvas menu
    fitToContent: 'Fit to content',
    changeLayout: 'Change layout…',
    insertRectangle: 'Insert rectangle',
    insertEllipse: 'Insert ellipse',
    insertText: 'Insert text',

    // Thumbnail panel
    slidesPanel: 'Slides',
    newSlide: 'New slide',
    duplicateSlides: (n: number) =>
      n > 1 ? `Duplicate ${n} slides` : 'Duplicate slide',
    deleteSlides: (n: number) =>
      n > 1 ? `Delete ${n} slides` : 'Delete slide',
    moveSlidesUp: 'Move up',
    moveSlidesDown: 'Move down',
    /** Accessible name of a thumbnail; `title` is empty when the slide has none. */
    slideOption: (position: number, total: number, title: string) =>
      title
        ? `Slide ${position} of ${total}: ${title}`
        : `Slide ${position} of ${total}`,
    /** Wraps {@link slideOption} for a slide the slideshow skips. */
    hiddenSlideOption: (label: string) => `${label} (hidden)`,

    // Layout picker / list, menus, notes
    chooseLayout: 'Choose a layout',
    layoutsPanel: 'Layouts',
    selected: 'Selected',
    speakerNotesPlaceholder: 'Speaker notes…',

    // Text autofit toggle
    autofitNoneTitle:
      'Do not autofit (click to switch to shrink text on overflow)',
    autofitShrinkTitle:
      'Shrink text on overflow (click to switch to resize shape to fit text)',
    autofitGrowTitle:
      'Resize shape to fit text (click to switch to do not autofit)',
    autofitNoneLabel:
      'Autofit mode: do not autofit. Click to switch to shrink text.',
    autofitShrinkLabel:
      'Autofit mode: shrink text. Click to switch to resize shape.',
    autofitGrowLabel:
      'Autofit mode: resize shape. Click to switch to do not autofit.',

    /**
     * Axis names in the shape-adjustment drag tooltip ("head: 50% / tail:
     * 30%"), keyed by the lower-case English word the shape spec carries.
     * Words without an entry show as authored.
     */
    adjustmentAxes: {
      angle: 'angle',
      bottom: 'bottom',
      cut: 'cut',
      depth: 'depth',
      end: 'end',
      extent: 'extent',
      fold: 'fold',
      gap: 'gap',
      head: 'head',
      height: 'height',
      left: 'left',
      length: 'length',
      position: 'position',
      radius: 'radius',
      size: 'size',
      start: 'start',
      tail: 'tail',
      thickness: 'thickness',
      top: 'top',
      width: 'width',
    } as Record<string, string>,
  },
  ko: {
    copy: '복사',
    cut: '잘라내기',
    paste: '붙여넣기',
    duplicate: '복제',
    delete: '삭제',
    selectAll: '모두 선택',
    group: '그룹화',
    ungroup: '그룹 해제',
    bringForward: '앞으로 가져오기',
    sendBackward: '뒤로 보내기',
    bringToFront: '맨 앞으로 가져오기',
    sendToBack: '맨 뒤로 보내기',

    alignTextTop: '텍스트 위쪽 맞춤',
    alignTextMiddle: '텍스트 가운데 맞춤',
    alignTextBottom: '텍스트 아래쪽 맞춤',

    routingStraight: '직선',
    routingElbow: '꺾은선',
    routingCurved: '곡선',

    insertRowsAbove: (n: number) =>
      n > 1 ? `위에 행 ${n}개 삽입` : '위에 행 삽입',
    insertRowsBelow: (n: number) =>
      n > 1 ? `아래에 행 ${n}개 삽입` : '아래에 행 삽입',
    insertColumnsLeft: (n: number) =>
      n > 1 ? `왼쪽에 열 ${n}개 삽입` : '왼쪽에 열 삽입',
    insertColumnsRight: (n: number) =>
      n > 1 ? `오른쪽에 열 ${n}개 삽입` : '오른쪽에 열 삽입',
    deleteRows: (n: number) => (n > 1 ? `행 ${n}개 삭제` : '행 삭제'),
    deleteColumns: (n: number) => (n > 1 ? `열 ${n}개 삭제` : '열 삭제'),
    mergeCells: '셀 병합',
    unmergeCells: '셀 병합 해제',
    fillNone: '채우기: 없음',
    fillWhite: '채우기: 흰색',
    fillLightGray: '채우기: 연한 회색',
    fillYellow: '채우기: 노란색',
    fillBlue: '채우기: 파란색',
    fillGreen: '채우기: 초록색',
    fillRed: '채우기: 빨간색',
    alignCellTop: '셀 위쪽 맞춤',
    alignCellMiddle: '셀 가운데 맞춤',
    alignCellBottom: '셀 아래쪽 맞춤',
    cellBorderAll: '셀 테두리: 전체',
    cellBorderOuter: '셀 테두리: 바깥쪽',
    cellBorderClear: '셀 테두리: 지우기',
    distributeColumns: '열 너비 균등하게 맞추기',
    distributeRows: '행 높이 균등하게 맞추기',
    deleteTable: '표 삭제',

    deleteGuide: '안내선 삭제',
    deleteAllVerticalGuides: '세로 안내선 모두 삭제',
    deleteAllHorizontalGuides: '가로 안내선 모두 삭제',
    deleteAllGuides: '안내선 모두 삭제',

    fitToContent: '콘텐츠에 맞추기',
    changeLayout: '레이아웃 변경…',
    insertRectangle: '사각형 삽입',
    insertEllipse: '타원 삽입',
    insertText: '텍스트 삽입',

    slidesPanel: '슬라이드',
    newSlide: '새 슬라이드',
    duplicateSlides: (n: number) =>
      n > 1 ? `슬라이드 ${n}개 복제` : '슬라이드 복제',
    deleteSlides: (n: number) =>
      n > 1 ? `슬라이드 ${n}개 삭제` : '슬라이드 삭제',
    moveSlidesUp: '위로 이동',
    moveSlidesDown: '아래로 이동',
    slideOption: (position: number, total: number, title: string) =>
      title
        ? `슬라이드 ${position}/${total}: ${title}`
        : `슬라이드 ${position}/${total}`,
    hiddenSlideOption: (label: string) => `${label} (숨김)`,

    chooseLayout: '레이아웃 선택',
    layoutsPanel: '레이아웃',
    selected: '선택됨',
    speakerNotesPlaceholder: '발표자 노트…',

    autofitNoneTitle: '자동 맞춤 안 함 (클릭하면 넘치는 텍스트 축소로 전환)',
    autofitShrinkTitle:
      '넘치는 텍스트 축소 (클릭하면 텍스트에 맞게 도형 크기 조정으로 전환)',
    autofitGrowTitle:
      '텍스트에 맞게 도형 크기 조정 (클릭하면 자동 맞춤 안 함으로 전환)',
    autofitNoneLabel:
      '자동 맞춤 모드: 자동 맞춤 안 함. 클릭하면 텍스트 축소로 전환합니다.',
    autofitShrinkLabel:
      '자동 맞춤 모드: 텍스트 축소. 클릭하면 도형 크기 조정으로 전환합니다.',
    autofitGrowLabel:
      '자동 맞춤 모드: 도형 크기 조정. 클릭하면 자동 맞춤 안 함으로 전환합니다.',

    adjustmentAxes: {
      angle: '각도',
      bottom: '아래',
      cut: '모서리 잘림',
      depth: '깊이',
      end: '끝',
      extent: '범위',
      fold: '접힘',
      gap: '간격',
      head: '화살촉',
      height: '높이',
      left: '왼쪽',
      length: '길이',
      position: '위치',
      radius: '반경',
      size: '크기',
      start: '시작',
      tail: '꼬리',
      thickness: '두께',
      top: '위',
      width: '너비',
    },
  },
});
