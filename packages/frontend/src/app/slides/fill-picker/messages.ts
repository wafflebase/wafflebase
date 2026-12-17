import { defineMessages } from "@wafflebase/core/i18n";

/** The Solid / Gradient fill picker and its gradient editor. */
export const fillPickerMessages = defineMessages({
  en: {
    solid: "Solid",
    gradient: "Gradient",
    editor: "Gradient editor",
    stops: "Gradient stops",
    stop: (n: number) => `Gradient stop ${n}`,
    directions: {
      "up-left": "Direction up-left",
      up: "Direction up",
      "up-right": "Direction up-right",
      left: "Direction left",
      right: "Direction right",
      "down-left": "Direction down-left",
      down: "Direction down",
      "down-right": "Direction down-right",
    },
    angle: "Angle",
    position: "Position",
    stopPosition: "Stop position",
    deleteStop: "Delete stop",
  },
  ko: {
    solid: "단색",
    gradient: "그라데이션",
    editor: "그라데이션 편집기",
    stops: "그라데이션 중지점",
    stop: (n: number) => `그라데이션 중지점 ${n}`,
    directions: {
      "up-left": "왼쪽 위 방향",
      up: "위쪽 방향",
      "up-right": "오른쪽 위 방향",
      left: "왼쪽 방향",
      right: "오른쪽 방향",
      "down-left": "왼쪽 아래 방향",
      down: "아래쪽 방향",
      "down-right": "오른쪽 아래 방향",
    },
    angle: "각도",
    position: "위치",
    stopPosition: "중지점 위치",
    deleteStop: "중지점 삭제",
  },
});
