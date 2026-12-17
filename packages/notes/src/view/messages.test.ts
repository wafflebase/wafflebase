import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  findUntranslated,
  setLocale,
} from '@wafflebase/core/i18n';
import { notesEditorMessages } from './messages.js';
import { prepareFenceSource } from './mermaid.js';
import { initialize } from './editor.js';
import { MemNoteStore } from '../store/memory.js';

describe('notes editor messages', () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it('translates every English string into Korean', () => {
    const { en, ko } = notesEditorMessages.tables;
    expect(findUntranslated(en, ko)).toEqual([]);
  });

  it('paints the placeholder and diagram errors in Korean', () => {
    setLocale('ko');
    expect(prepareFenceSource('graph TD\n  A["<img src=x>"]')).toEqual({
      error: '다이어그램 오류: URL을 불러오는 HTML은 허용되지 않습니다',
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const api = initialize(host, new MemNoteStore(''), 'light');
    expect(host.querySelector('.cm-placeholder')?.textContent).toContain(
      '입력을 시작하세요',
    );
    api.dispose();
    host.remove();
  });
});
