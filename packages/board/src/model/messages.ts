import { defineMessages } from '@wafflebase/core/i18n';

/**
 * Board model text shown in the UI: palette colour names (sticky, section
 * and ink palettes) and the title a new section is created with. Colour
 * entries keep their English `name` as a stable id; the label is looked up
 * here at render time.
 */
export const boardMessages = defineMessages({
  en: {
    colors: {
      Black: 'Black',
      Gray: 'Gray',
      Red: 'Red',
      Yellow: 'Yellow',
      Green: 'Green',
      Blue: 'Blue',
      Pink: 'Pink',
      Orange: 'Orange',
      Purple: 'Purple',
    },
    defaultSectionTitle: 'Section',
  },
  ko: {
    colors: {
      Black: '검은색',
      Gray: '회색',
      Red: '빨간색',
      Yellow: '노란색',
      Green: '초록색',
      Blue: '파란색',
      Pink: '분홍색',
      Orange: '주황색',
      Purple: '보라색',
    },
    defaultSectionTitle: '섹션',
  },
});

/** The display label of a sticky or section palette colour, by its `name`. */
export function boardColorLabel(name: string): string {
  const colors: Partial<Record<string, string>> = boardMessages().colors;
  return colors[name] ?? name;
}
