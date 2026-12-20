import { defineMessages } from '@wafflebase/core/i18n';

/** The shared image lightbox (`image-lightbox.tsx`). */
export const imageLightboxMessages = defineMessages({
  en: {
    close: 'Close',
    previous: 'Previous image',
    next: 'Next image',
    open: 'Open',
    unavailable: "This image couldn't be loaded",
    position: (n: number, total: number) => `${n} of ${total}`,
  },
  ko: {
    close: '닫기',
    previous: '이전 이미지',
    next: '다음 이미지',
    open: '열기',
    unavailable: '이미지를 불러오지 못했습니다',
    position: (n: number, total: number) => `${total}개 중 ${n}번째`,
  },
});
