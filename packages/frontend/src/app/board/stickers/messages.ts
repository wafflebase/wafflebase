import { defineMessages } from "@wafflebase/core/i18n";

/**
 * Decorative stickers. In Korean a sticky note is already 스티커 메모, so the
 * tool is 꾸미기 스티커 (decorating sticker) to keep the two apart.
 */
export const stickersMessages = defineMessages({
  en: {
    sticker: "Sticker",
    stickers: "Stickers",
    categories: { animals: "Animals" },
    names: { dolphin: "Dolphin", "red-octopus": "Red octopus" },
  },
  ko: {
    sticker: "꾸미기 스티커",
    stickers: "꾸미기 스티커",
    categories: { animals: "동물" },
    names: { dolphin: "돌고래", "red-octopus": "빨간 문어" },
  },
});
