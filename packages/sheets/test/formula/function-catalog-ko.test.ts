import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  findUntranslated,
  setLocale,
} from '@wafflebase/core/i18n';
import {
  FunctionCatalog,
  SheetsFunctionCategoryOrder,
  findFunction,
  formatSignature,
  functionCatalogMessages,
  localizeFunctionArgName,
  localizeFunctionCategory,
  localizeFunctionDescription,
} from '../../src/formula/function-catalog';
import {
  koFunctionArgNames,
  koFunctionDescriptions,
} from '../../src/formula/function-catalog.ko';

// Math symbols that read the same in Korean function hints.
const SYMBOL_ARGS = ['a', 'k', 'm', 'n', 'x', 'y', 'z'];

function argBase(name: string): string {
  return name.replace(/\d+$/, '');
}

describe('function catalog Korean table', () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it('has a Korean description for every function and no extras', () => {
    const names = FunctionCatalog.map((info) => info.name).sort();
    expect(Object.keys(koFunctionDescriptions).sort()).toEqual(names);
  });

  it('has a Korean name for every argument and no extras', () => {
    const bases = new Set(
      FunctionCatalog.flatMap((info) => info.args.map((a) => argBase(a.name))),
    );
    const missing = [...bases].filter((base) => !(base in koFunctionArgNames));
    expect(missing).toEqual([]);
    const unused = Object.keys(koFunctionArgNames).filter(
      (base) => !bases.has(base),
    );
    expect(unused).toEqual([]);
  });

  it('translates every description, category and argument name', () => {
    const { en, ko } = functionCatalogMessages.tables;
    expect(
      findUntranslated(en, ko, SYMBOL_ARGS.map((s) => `args.${s}`)),
    ).toEqual([]);
  });

  it('renders Korean text when the locale is Korean', () => {
    setLocale('ko');
    const sum = findFunction('SUM')!;
    expect(localizeFunctionDescription(sum)).toBe('일련의 숫자의 합계를 반환합니다');
    expect(localizeFunctionCategory('Math')).toBe('수학');
    expect(localizeFunctionArgName('number2')).toBe('숫자2');
    expect(formatSignature(sum)).toBe('SUM(숫자1, [숫자2, ...])');
  });

  it('keeps English text in the default locale', () => {
    const sum = findFunction('SUM')!;
    expect(localizeFunctionDescription(sum)).toBe(sum.description);
    expect(localizeFunctionCategory('Math')).toBe('Math');
    expect(formatSignature(sum)).toBe('SUM(number1, [number2, ...])');
    expect(SheetsFunctionCategoryOrder.map(localizeFunctionCategory)).toEqual([
      ...SheetsFunctionCategoryOrder,
    ]);
  });
});
