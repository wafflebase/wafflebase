// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOCALE, setLocale } from '@wafflebase/core/i18n';
import { FunctionCatalog } from '../../src/formula/function-catalog';
import { FunctionBrowser } from '../../src/view/function-browser';

describe('FunctionBrowser', () => {
  let browser: FunctionBrowser;

  beforeEach(() => {
    browser = new FunctionBrowser('light');
    document.body.appendChild(browser.getContainer());
  });

  afterEach(() => {
    browser.cleanup();
    document.body.innerHTML = '';
  });

  it('shows all functions by default', () => {
    browser.show();

    const rows = browser.getContainer().querySelectorAll('[data-func-name]');
    expect(rows).toHaveLength(FunctionCatalog.length);
  });

  it('tells the host it covers the screen', () => {
    expect(browser.getContainer().dataset.coversScreen).toBe('');
    expect(browser.getContainer().style.display).toBe('none');
    browser.show();
    expect(browser.getContainer().style.display).not.toBe('none');
  });

  it('filters functions by search input', () => {
    browser.show();

    const input = browser.getContainer().querySelector('input');
    expect(input).toBeTruthy();
    input!.value = 'countif';
    input!.dispatchEvent(new Event('input', { bubbles: true }));

    const rows = Array.from(
      browser.getContainer().querySelectorAll('[data-func-name]'),
    ).map((row) => (row as HTMLElement).dataset.funcName);

    expect(rows).toContain('COUNTIF');
    expect(rows).toContain('COUNTIFS');
    expect(rows).not.toContain('SUM');
  });

  it('does not render category selection control', () => {
    browser.show();

    const categoryFilter = browser
      .getContainer()
      .querySelector('[data-function-category-filter]');
    expect(categoryFilter).toBeNull();
  });

  it('renders category headers in the list', () => {
    browser.show();

    const headers = Array.from(
      browser.getContainer().querySelectorAll('[data-func-category-header]'),
    ).map((header) => (header as HTMLElement).dataset.funcCategoryHeader);

    expect(headers).toContain('Math');
    expect(headers).toContain('Lookup');
  });

  it('updates highlighted row on hover without rebuilding list rows', () => {
    browser.show();

    const rows = browser
      .getContainer()
      .querySelectorAll('[data-func-name]') as NodeListOf<HTMLElement>;
    expect(rows.length).toBeGreaterThan(1);

    const firstRow = rows[0];
    const secondRow = rows[1];
    secondRow.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

    const firstRowAfter = browser.getContainer().querySelectorAll(
      '[data-func-name]',
    )[0];
    expect(firstRowAfter).toBe(firstRow);
    expect(secondRow.style.backgroundColor).not.toBe('transparent');
  });

  it('inserts selected function on Enter key', () => {
    const onInsert = vi.fn();
    browser.setOnInsert(onInsert);
    browser.show();

    const input = browser.getContainer().querySelector('input');
    expect(input).toBeTruthy();
    input!.value = 'trunc';
    input!.dispatchEvent(new Event('input', { bubbles: true }));
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onInsert.mock.calls[0][0].name).toBe('TRUNC');
    expect(browser.isVisible()).toBe(false);
  });

  it('inserts selected function on row pointer down', () => {
    const onInsert = vi.fn();
    browser.setOnInsert(onInsert);
    browser.show();

    const row = browser
      .getContainer()
      .querySelector('[data-func-name="SUM"]') as HTMLElement | null;
    expect(row).toBeTruthy();
    row!.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, button: 0 }),
    );

    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onInsert.mock.calls[0][0].name).toBe('SUM');
    expect(browser.isVisible()).toBe(false);
  });

  it('inserts selected function on row click', () => {
    const onInsert = vi.fn();
    browser.setOnInsert(onInsert);
    browser.show();

    const row = browser
      .getContainer()
      .querySelector('[data-func-name="SUM"]') as HTMLElement | null;
    expect(row).toBeTruthy();
    row!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));

    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onInsert.mock.calls[0][0].name).toBe('SUM');
    expect(browser.isVisible()).toBe(false);
  });
});

describe('FunctionBrowser in Korean', () => {
  let browser: FunctionBrowser;

  beforeEach(() => {
    setLocale('ko');
    browser = new FunctionBrowser('light');
    document.body.appendChild(browser.getContainer());
  });

  afterEach(() => {
    browser.cleanup();
    document.body.innerHTML = '';
    setLocale(DEFAULT_LOCALE);
  });

  function search(query: string): string[] {
    const input = browser.getContainer().querySelector('input')!;
    input.value = query;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return Array.from(
      browser.getContainer().querySelectorAll('[data-func-name]'),
    ).map((row) => (row as HTMLElement).dataset.funcName!);
  }

  it('renders the dialog chrome and categories in Korean', () => {
    browser.show();
    const container = browser.getContainer();

    expect(container.textContent).toContain('함수');
    expect(container.querySelector('button')!.textContent).toBe('닫기');
    expect(container.querySelector('input')!.placeholder).toBe(
      '이름 또는 설명으로 검색',
    );
    const mathHeader = container.querySelector(
      '[data-func-category-header="Math"]',
    );
    expect(mathHeader!.textContent).toBe('수학');
    const sumRow = container.querySelector('[data-func-name="SUM"]');
    expect(sumRow!.textContent).toContain('일련의 숫자의 합계를 반환합니다');
  });

  it('matches both Korean and English descriptions', () => {
    browser.show();

    expect(search('표준편차')).toContain('STDEV');
    expect(search('standard deviation')).toContain('STDEV');
  });

  it('shows the Korean empty state', () => {
    browser.show();

    expect(search('zzzz-no-such-function')).toEqual([]);
    expect(browser.getContainer().textContent).toContain(
      '일치하는 함수가 없습니다',
    );
  });
});
