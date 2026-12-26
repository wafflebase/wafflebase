import { defineMessages } from '@wafflebase/core/i18n';
import type { RangeOpRefusal } from '../model/worksheet/sheet';

/**
 * Text the sheets view paints or puts in the DOM: the filter popup, the
 * resize and validation tooltips, gesture refusal notices, the date picker
 * and the formula bar. Read at draw time; see docs/design/i18n.md.
 */
export const sheetsViewMessages = defineMessages({
  en: {
    nameBox: 'Name box',
    resize: {
      width: (px: number) => `Width: ${px}px`,
      height: (px: number) => `Height: ${px}px`,
      widthOfColumns: (px: number, n: number) =>
        `Width: ${px}px (${n} columns)`,
      heightOfRows: (px: number, n: number) => `Height: ${px}px (${n} rows)`,
    },
    validation: {
      notInList: 'does not match a value in the dropdown list',
      /** Toast when a typed value is rejected: `"abc" must be a number.` */
      rejected: (value: string, detail: string) => `"${value}" ${detail}.`,
      /** Hover tooltip over a cell holding a value its rule does not allow. */
      invalidEntry: (detail: string) => `Invalid entry — ${detail}.`,
      invalidListEntry: (options: string) =>
        `Invalid entry — must be one of: ${options}`,
    },
    refusal: {
      'merge-source-split':
        "Can't move part of a merged cell. Select the whole merge first.",
      'merge-dest-partial':
        "Can't drop onto part of a merged cell. Unmerge the destination first.",
      'merge-paste-partial':
        "Can't paste over part of a merged cell. Unmerge the destination first.",
      'merge-paste-frozen':
        "Can't paste a merged cell across a frozen row or column.",
      'merge-move-frozen':
        "Can't move a merged cell across a frozen row or column.",
      'merge-autofill':
        "Can't autofill across merged cells. Unmerge them first.",
      'insert-off-grid':
        "Can't insert here. It would push cells past the end of the sheet.",
    } satisfies Record<RangeOpRefusal, string>,
    datePicker: {
      previousMonth: 'Previous month',
      nextMonth: 'Next month',
    },
    filter: {
      title: (column: string) => `Filter ${column}`,
      sort: 'Sort',
      sortAsc: 'Sort A to Z',
      sortDesc: 'Sort Z to A',
      filter: 'Filter',
      byValues: 'Filter by values',
      byCondition: 'Filter by condition',
      searchValues: 'Search values',
      selected: (selected: number, total: number) =>
        `Selected ${selected} / ${total}`,
      selectAll: 'Select all',
      noValues: 'No values',
      blanks: '(Blanks)',
      enterValue: 'Enter value',
      clear: 'Clear',
      cancel: 'Cancel',
      apply: 'Apply',
      conditions: {
        contains: 'Contains',
        notContains: 'Does not contain',
        equals: 'Equals',
        notEquals: 'Does not equal',
        isEmpty: 'Is empty',
        isNotEmpty: 'Is not empty',
      },
    },
  },
  ko: {
    nameBox: '이름 상자',
    resize: {
      width: (px: number) => `너비: ${px}px`,
      height: (px: number) => `높이: ${px}px`,
      widthOfColumns: (px: number, n: number) => `너비: ${px}px (${n}개 열)`,
      heightOfRows: (px: number, n: number) => `높이: ${px}px (${n}개 행)`,
    },
    validation: {
      notInList: '드롭다운 목록에 없는 값입니다',
      rejected: (value: string, detail: string) => `"${value}": ${detail}.`,
      invalidEntry: (detail: string) => `잘못된 입력: ${detail}.`,
      invalidListEntry: (options: string) =>
        `잘못된 입력: 다음 중 하나여야 합니다. ${options}`,
    },
    refusal: {
      'merge-source-split':
        '병합된 셀의 일부만 옮길 수 없습니다. 병합된 셀 전체를 선택하세요.',
      'merge-dest-partial':
        '병합된 셀의 일부에는 놓을 수 없습니다. 대상 셀의 병합을 먼저 해제하세요.',
      'merge-paste-partial':
        '병합된 셀의 일부에는 붙여넣을 수 없습니다. 대상 셀의 병합을 먼저 해제하세요.',
      'merge-paste-frozen':
        '병합된 셀은 고정된 행이나 열에 걸쳐 붙여넣을 수 없습니다.',
      'merge-move-frozen':
        '병합된 셀은 고정된 행이나 열에 걸쳐 옮길 수 없습니다.',
      'merge-autofill':
        '병합된 셀에 걸쳐 자동 채우기를 할 수 없습니다. 병합을 먼저 해제하세요.',
      'insert-off-grid':
        '여기에 삽입하면 셀이 시트 끝을 벗어나므로 삽입할 수 없습니다.',
    },
    datePicker: {
      previousMonth: '이전 달',
      nextMonth: '다음 달',
    },
    filter: {
      title: (column: string) => `${column}열 필터`,
      sort: '정렬',
      sortAsc: '오름차순 정렬',
      sortDesc: '내림차순 정렬',
      filter: '필터',
      byValues: '값으로 필터링',
      byCondition: '조건으로 필터링',
      searchValues: '값 검색',
      selected: (selected: number, total: number) =>
        `${total}개 중 ${selected}개 선택됨`,
      selectAll: '모두 선택',
      noValues: '값 없음',
      blanks: '(빈 셀)',
      enterValue: '값 입력',
      clear: '지우기',
      cancel: '취소',
      apply: '적용',
      conditions: {
        contains: '포함',
        notContains: '포함하지 않음',
        equals: '같음',
        notEquals: '같지 않음',
        isEmpty: '비어 있음',
        isNotEmpty: '비어 있지 않음',
      },
    },
  },
});
