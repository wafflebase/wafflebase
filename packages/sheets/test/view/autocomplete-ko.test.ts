// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE, setLocale } from '@wafflebase/core/i18n';
import { FormulaAutocomplete } from '../../src/view/autocomplete';

describe('FormulaAutocomplete in Korean', () => {
  let autocomplete: FormulaAutocomplete | undefined;

  afterEach(() => {
    autocomplete?.cleanup();
    setLocale(DEFAULT_LOCALE);
  });

  it('shows Korean descriptions in the function list', () => {
    setLocale('ko');
    autocomplete = new FormulaAutocomplete('light');
    autocomplete.showList('SUMIF', { left: 0, top: 0 });

    const text = autocomplete.getContainer().textContent ?? '';
    expect(text).toContain('SUMIF');
    expect(text).toContain('범위에서 조건을 만족하는 값의 합계를 구합니다');
  });

  it('shows Korean argument names in the signature hint', () => {
    setLocale('ko');
    autocomplete = new FormulaAutocomplete('light');
    autocomplete.showHint('SUM', 1, { left: 0, top: 0 });

    const text = autocomplete.getContainer().textContent ?? '';
    expect(text).toContain('SUM(숫자1, [숫자2, ...])');
    expect(text).toContain('일련의 숫자의 합계를 반환합니다');
  });
});
