// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import '../src/view/canvas/test-canvas-env';
import {
  DEFAULT_LOCALE,
  findUntranslated,
  setLocale,
  type MessagesGetter,
} from '@wafflebase/core/i18n';
import { pptxImportMessages } from '../src/import/pptx/messages';
import { ImportReport } from '../src/import/pptx/report';
import { defaultPresentationTitle, slidesModelMessages } from '../src/model/messages';
import { createBuiltInLayouts, BUILT_IN_LAYOUTS } from '../src/model/layout';
import { placeholderHintFor } from '../src/model/placeholder-hints';
import { MemSlidesStore } from '../src/store/memory';
import { slidesCanvasMessages } from '../src/view/canvas/messages';
import { initialize } from '../src/view/editor/editor';
import { formatAdjustments } from '../src/view/editor/interactions/adjustment';
import { slidesEditorMessages } from '../src/view/editor/messages';
import {
  SHORTCUTS,
  shortcutCategoryLabel,
} from '../src/view/editor/shortcuts-catalog';
import { slidesShortcutMessages } from '../src/view/editor/shortcuts.messages';
import { mountThumbnailPanel } from '../src/view/editor/thumbnail-panel';
import { slidesPresentMessages } from '../src/view/present/messages';

afterEach(() => {
  setLocale(DEFAULT_LOCALE);
  document.body.innerHTML = '';
});

const TABLES: Record<string, MessagesGetter<unknown>> = {
  slidesModelMessages,
  slidesCanvasMessages,
  slidesEditorMessages,
  slidesShortcutMessages,
  slidesPresentMessages,
  pptxImportMessages,
};

describe('slides message tables', () => {
  it.each(Object.entries(TABLES))('%s translates every string', (_, getter) => {
    const { en, ko } = getter.tables;
    expect(findUntranslated(en, ko)).toEqual([]);
  });

  it('names every built-in layout in both languages', () => {
    for (const locale of ['en', 'ko'] as const) {
      const names = slidesModelMessages.in(locale).layoutNames;
      expect(Object.keys(names).sort()).toEqual(
        BUILT_IN_LAYOUTS.map((l) => l.id).sort(),
      );
    }
  });
});

describe('Korean UI', () => {
  it('paints placeholder hints and shortcut text in Korean', () => {
    setLocale('ko');
    expect(placeholderHintFor('title')).toBe('클릭하여 제목 추가');
    const undo = SHORTCUTS.find((s) => s.keys.includes('Mod+Z'))!;
    expect(undo.description).toBe('실행 취소');
    expect(shortcutCategoryLabel('Present')).toBe('발표');
  });

  it('labels multi-axis adjustment tooltips in Korean', () => {
    setLocale('ko');
    expect(
      formatAdjustments(
        [
          { name: 'Head length', defaultValue: 0, min: 0, max: 1, axisLabel: 'head' },
          { name: 'Tail length', defaultValue: 0, min: 0, max: 1, axisLabel: 'tail' },
        ],
        [1, 0],
      ),
    ).toBe('화살촉: 1 / 꼬리: 0');
  });

  it('creates a new deck with Korean defaults, leaving English decks alone', () => {
    setLocale('ko');
    const doc = new MemSlidesStore().read();
    expect(doc.meta.title).toBe('제목 없는 프레젠테이션');
    expect(doc.layouts.find((l) => l.id === 'title-slide')?.name).toBe(
      '제목 슬라이드',
    );
    // An explicit locale wins over the UI one, and the shared reference
    // set keeps its English names.
    expect(defaultPresentationTitle('en')).toBe('Untitled presentation');
    expect(createBuiltInLayouts('en')[1].name).toBe('Title slide');
    expect(BUILT_IN_LAYOUTS[1].name).toBe('Title slide');
  });

  it('summarizes a PPTX import in Korean from the structured notices', () => {
    const report = new ImportReport();
    expect(report.hasNotices()).toBe(false);
    expect(report.notices()).toEqual([]);
    setLocale('ko');
    expect(report.summary()).toBe('대체 처리 없이 가져왔습니다.');

    report.skippedImages = 2;
    report.groupsFlattened = 1;
    expect(report.hasNotices()).toBe(true);
    expect(report.notices()).toEqual([
      { kind: 'groupsFlattened', count: 1 },
      { kind: 'skippedImages', count: 2 },
    ]);
    expect(report.summary()).toBe('가져오기 완료: 그룹 1개 펼침, 이미지 2개 건너뜀.');
    expect(report.summary('en')).toBe(
      'Imported with 1 group(s) expanded, 2 image(s) skipped.',
    );
  });

  it('shows the thumbnail context menu in Korean', () => {
    setLocale('ko');
    const canvas = document.createElement('canvas');
    const overlay = document.createElement('div');
    const panel = document.createElement('div');
    document.body.append(canvas, overlay, panel);
    const store = new MemSlidesStore();
    store.batch(() => {
      store.addSlide('blank');
      store.addSlide('blank');
    });
    const editor = initialize({
      canvas,
      overlay,
      store,
      hostWidth: 960,
      hostHeight: 540,
      dpr: 1,
    });
    mountThumbnailPanel(panel, store, editor);

    const thumb = panel.querySelector<HTMLElement>('[data-slide-id]')!;
    expect(thumb.getAttribute('aria-label')).toBe('슬라이드 1/2');
    thumb.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }),
    );
    const labels = Array.from(
      document.body.querySelectorAll('.wfb-slides-context-menu li'),
    ).map((li) => li.textContent ?? '');
    expect(labels).toContain('새 슬라이드');
    expect(labels).toContain('슬라이드 복제');
    expect(labels).toContain('레이아웃 변경…');
  });
});
