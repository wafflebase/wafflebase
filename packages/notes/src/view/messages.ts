import { defineMessages } from '@wafflebase/core/i18n';

/**
 * Text the note editor paints itself: the source pane placeholder, preview
 * chrome (code copy buttons, diagram errors), the upload placeholder and the
 * blame gutter. Read at draw time, never at module scope.
 */
export const notesEditorMessages = defineMessages({
  en: {
    placeholder: 'Start writing. Markdown works: # heading, - list, **bold**',
    copy: 'Copy',
    copyCode: 'Copy code',
    copied: 'Copied',
    uploading: (name: string) => `Uploading ${name}…`,
    imageFallbackName: 'image',
    anonymous: 'Anonymous',
    selfReportedName: (name: string) => `${name} (self-reported)`,
    diagram: {
      error: 'Diagram error',
      withDetail: (detail: string) => `Diagram error: ${detail}`,
      tooLong: (max: number) =>
        `Diagram error: source is longer than ${max} characters`,
      tooManyDirectives: 'Diagram error: too many stacked config directives',
      htmlFetch: 'Diagram error: HTML that loads a URL is not allowed',
      imageShapes: 'Diagram error: image shapes are not allowed',
      actorIcons: 'Diagram error: actor icons are not allowed',
      cssFetch: 'Diagram error: CSS that loads a URL is not allowed',
    },
  },
  ko: {
    placeholder: '입력을 시작하세요. Markdown을 쓸 수 있습니다: # 제목, - 목록, **굵게**',
    copy: '복사',
    copyCode: '코드 복사',
    copied: '복사됨',
    uploading: (name: string) => `${name} 업로드 중…`,
    imageFallbackName: '이미지',
    anonymous: '익명',
    selfReportedName: (name: string) => `${name} (본인이 입력한 이름)`,
    diagram: {
      error: '다이어그램 오류',
      withDetail: (detail: string) => `다이어그램 오류: ${detail}`,
      tooLong: (max: number) =>
        `다이어그램 오류: 소스가 ${max}자를 넘습니다`,
      tooManyDirectives: '다이어그램 오류: 겹쳐 쓴 설정 지시문이 너무 많습니다',
      htmlFetch: '다이어그램 오류: URL을 불러오는 HTML은 허용되지 않습니다',
      imageShapes: '다이어그램 오류: 이미지 도형은 허용되지 않습니다',
      actorIcons: '다이어그램 오류: 액터 아이콘은 허용되지 않습니다',
      cssFetch: '다이어그램 오류: URL을 불러오는 CSS는 허용되지 않습니다',
    },
  },
});
