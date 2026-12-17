import { defineMessages } from "@wafflebase/core/i18n";

/**
 * The emoji picker, the `:` suggestions, and adding a workspace's own emoji.
 * Emoji names and picker categories come from emojibase's English data.
 */
export const emojiMessages = defineMessages({
  en: {
    picker: {
      search: "Search emoji",
      skinTone: "Skin tone",
      recent: "Recently used",
      workspace: "Workspace",
      add: "Add emoji",
      loading: "Loading emoji…",
      noMatch: (query: string) => `No emoji match “${query}”`,
      list: "Emoji",
      footer: "Pick an emoji · Shift to add several",
      addReaction: "Add reaction",
      sheetDescription: "Search or pick an emoji",
      insert: "Insert emoji",
    },
    suggestions: {
      label: "Emoji suggestions",
      found: (n: number) => (n === 1 ? "1 emoji found" : `${n} emoji found`),
    },
    dialog: {
      title: "Add emoji",
      description:
        "Everyone in this workspace can use it in messages and reactions.",
      image: "Image",
      chooseAnother: "Choose another image",
      choose: "Choose image",
      preparing: "Preparing the image…",
      fileHint:
        "PNG, GIF or WebP, up to 256 KB. Still images are resized to 128 × 128.",
      name: "Name",
      namePlaceholder: "e.g. shipit",
      nameHint:
        "Lowercase letters, numbers, hyphens and underscores. People type it as :name:.",
      cancel: "Cancel",
      adding: "Adding…",
      add: "Add",
      uploadFailed: "Couldn't upload the emoji. Try again.",
    },
    errors: {
      name: "Use 2 to 32 lowercase letters, numbers, hyphens or underscores.",
      taken: (name: string) => `:${name}: is already in this workspace.`,
      type: "Use a PNG, GIF or WebP image.",
      size: "That image is too large. Emoji must be 256 KB or smaller.",
    },
  },
  ko: {
    picker: {
      search: "이모지 검색",
      skinTone: "피부색",
      recent: "최근 사용",
      workspace: "워크스페이스",
      add: "이모지 추가",
      loading: "이모지를 불러오는 중…",
      noMatch: (query: string) => `“${query}”와(과) 일치하는 이모지가 없습니다`,
      list: "이모지",
      footer: "이모지 선택 · 여러 개를 추가하려면 Shift",
      addReaction: "반응 추가",
      sheetDescription: "이모지를 검색하거나 선택하세요",
      insert: "이모지 삽입",
    },
    suggestions: {
      label: "이모지 추천",
      found: (n: number) => `이모지 ${n}개를 찾았습니다`,
    },
    dialog: {
      title: "이모지 추가",
      description:
        "이 워크스페이스의 모든 사람이 메시지와 반응에 사용할 수 있습니다.",
      image: "이미지",
      chooseAnother: "다른 이미지 선택",
      choose: "이미지 선택",
      preparing: "이미지를 준비하는 중…",
      fileHint:
        "PNG, GIF, WebP 형식, 최대 256KB입니다. 정지 이미지는 128 × 128로 크기가 조정됩니다.",
      name: "이름",
      namePlaceholder: "예: shipit",
      nameHint:
        "영문 소문자, 숫자, 하이픈, 밑줄을 쓸 수 있습니다. :이름: 형태로 입력해 사용합니다.",
      cancel: "취소",
      adding: "추가하는 중…",
      add: "추가",
      uploadFailed: "이모지를 업로드하지 못했습니다. 다시 시도하세요.",
    },
    errors: {
      name: "영문 소문자, 숫자, 하이픈, 밑줄로 2~32자를 입력하세요.",
      taken: (name: string) => `:${name}:은(는) 이미 이 워크스페이스에 있습니다.`,
      type: "PNG, GIF 또는 WebP 이미지를 사용하세요.",
      size: "이미지가 너무 큽니다. 이모지는 256KB 이하여야 합니다.",
    },
  },
});
