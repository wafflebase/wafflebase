import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  defineMessages,
  findUntranslated,
  getLocale,
  matchLocale,
  resolveLocale,
  setLocale,
} from '../src/i18n/index.js';

afterEach(() => setLocale(DEFAULT_LOCALE));

describe('matchLocale', () => {
  it('matches by language subtag', () => {
    expect(matchLocale('ko-KR')).toBe('ko');
    expect(matchLocale('en_GB')).toBe('en');
    expect(matchLocale('KO')).toBe('ko');
  });

  it('returns null for unsupported or empty tags', () => {
    expect(matchLocale('ja-JP')).toBeNull();
    expect(matchLocale('')).toBeNull();
    expect(matchLocale(undefined)).toBeNull();
  });
});

describe('resolveLocale', () => {
  it('picks the first supported preference', () => {
    expect(resolveLocale([null, 'ja', 'ko-KR', 'en'])).toBe('ko');
  });

  it('falls back to English', () => {
    expect(resolveLocale(['fr', 'ja'])).toBe('en');
    expect(resolveLocale([])).toBe('en');
  });
});

describe('defineMessages', () => {
  const messages = defineMessages({
    en: { title: 'Hello', rows: (n: number) => `${n} rows` },
    ko: { title: '안녕하세요', rows: (n: number) => `${n}행` },
  });

  it('follows the current locale', () => {
    expect(getLocale()).toBe('en');
    expect(messages().title).toBe('Hello');
    setLocale('ko');
    expect(messages().title).toBe('안녕하세요');
    expect(messages().rows(3)).toBe('3행');
  });

  it('reads a specific locale', () => {
    expect(messages.in('ko').title).toBe('안녕하세요');
    expect(messages.tables.en.rows(1)).toBe('1 rows');
  });
});

describe('findUntranslated', () => {
  it('reports empty and copied strings by path', () => {
    const en = { a: 'Save', b: { c: 'Cancel', d: '—' }, e: 'Wafflebase' };
    const ko = { a: '', b: { c: 'Cancel', d: '—' }, e: 'Wafflebase' };
    expect(findUntranslated(en, ko, ['Wafflebase'])).toEqual(['a', 'b.c']);
  });

  it('honours path allowances', () => {
    expect(findUntranslated({ a: { b: 'PDF' } }, { a: { b: 'PDF' } }, ['a.b'])).toEqual([]);
  });
});
