import { defineMessages } from "@wafflebase/core/i18n";

/** Board rituals: comments, stamps and dot voting. */
export const boardRitualsMessages = defineMessages({
  en: {
    comment: "Comment",
    commentTooltip: (key: string) => `Comment (${key}) — click to drop a pin`,
    newComment: "New comment",
    commentPin: (count: number, orphan: boolean) =>
      `Comment thread, ${count === 1 ? "1 comment" : `${count} comments`}${
        orphan ? ", object deleted" : ""
      }`,
    threadDetail: "Comment thread detail",
    closePanel: "Close comments panel",
    back: "Back",
    anchor: {
      board: "On the board",
      object: "On an object",
      deleted: "Object deleted",
    },
    element: {
      deleted: "Deleted object",
      emptySticky: "Empty sticky",
      shape: "Shape",
      image: "Image",
      object: "Object",
    },
    stamps: {
      label: "Stamps",
      stamp: "Stamp",
      stampKind: (kind: string) => `Stamp ${kind}`,
      kinds: {
        plus1: "+1",
        heart: "Heart",
        star: "Star",
        question: "Question",
        check: "Check",
        cross: "Cross",
      },
      someone: "Someone",
      summary: (kind: string, names: string) => `${kind}: ${names}`,
      stampTooltip: (label: string) =>
        `${label} — click an object to stamp it, click your stamp to remove it`,
    },
    voting: {
      vote: "Vote",
      voteLeft: (left: number) => `Vote (${left} left)`,
      voteTooltip: (label: string) =>
        `${label} — click an object to vote, click your dot to take it back`,
      onlyStickies: "Only sticky notes take votes in this session.",
      noneLeft: "You've used all your votes. Click one of your dots to take it back.",
      voting: "Voting",
      votesLeft: (left: number, total: number) => `${left} of ${total} votes left`,
      youreDone: "You're done",
      participation: (voters: number, done: number) =>
        `${voters} voting · ${done} done`,
      changeVotes: "Change my votes",
      done: "Done",
      end: "End voting",
      runBy: (name: string) => `Voting in progress, run by ${name}`,
      results: "Voting results",
      resultsTitle: (prompt: string) => `Results: ${prompt}`,
      votersCount: (n: number) =>
        n === 1 ? "1 person voted" : `${n} people voted`,
      voteCount: (n: number) => (n === 1 ? "1 vote" : `${n} votes`),
      noVotes: "No votes were cast.",
      clear: "Clear results",
      start: "Start voting",
      startDescription:
        "Everyone with edit access gets the same number of votes. Votes stay hidden until you end the session. They are hidden in the app only: anyone attached to the board can read them from the document data.",
      prompt: "What are we voting on?",
      promptPlaceholder: "e.g. Which idea should we build first?",
      perPerson: "Votes per person",
      onlyStickiesOption: "Only sticky notes",
      cancel: "Cancel",
      startButton: "Start",
    },
  },
  ko: {
    comment: "댓글",
    commentTooltip: (key: string) => `댓글 (${key}) — 클릭해 핀 놓기`,
    newComment: "새 댓글",
    commentPin: (count: number, orphan: boolean) =>
      `댓글 스레드, 댓글 ${count}개${orphan ? ", 개체 삭제됨" : ""}`,
    threadDetail: "댓글 스레드 상세",
    closePanel: "댓글 패널 닫기",
    back: "뒤로",
    anchor: {
      board: "보드에 작성",
      object: "개체에 작성",
      deleted: "삭제된 개체",
    },
    element: {
      deleted: "삭제된 개체",
      emptySticky: "빈 스티커 메모",
      shape: "도형",
      image: "이미지",
      object: "개체",
    },
    stamps: {
      label: "스탬프",
      stamp: "스탬프",
      stampKind: (kind: string) => `스탬프 ${kind}`,
      kinds: {
        plus1: "+1",
        heart: "하트",
        star: "별",
        question: "물음표",
        check: "체크",
        cross: "엑스",
      },
      someone: "알 수 없는 사용자",
      summary: (kind: string, names: string) => `${kind}: ${names}`,
      stampTooltip: (label: string) =>
        `${label} — 개체를 클릭해 스탬프를 찍고, 내 스탬프를 클릭해 지우세요`,
    },
    voting: {
      vote: "투표",
      voteLeft: (left: number) => `투표 (${left}표 남음)`,
      voteTooltip: (label: string) =>
        `${label} — 개체를 클릭해 투표하고, 내 점을 클릭해 취소하세요`,
      onlyStickies: "이번 투표에서는 스티커 메모에만 투표할 수 있습니다.",
      noneLeft: "투표권을 모두 사용했습니다. 내 점을 클릭하면 취소할 수 있습니다.",
      voting: "투표",
      votesLeft: (left: number, total: number) => `${total}표 중 ${left}표 남음`,
      youreDone: "투표를 마쳤습니다",
      participation: (voters: number, done: number) =>
        `${voters}명 투표 중 · ${done}명 완료`,
      changeVotes: "투표 변경",
      done: "완료",
      end: "투표 종료",
      runBy: (name: string) => `투표 진행 중 (진행자: ${name})`,
      results: "투표 결과",
      resultsTitle: (prompt: string) => `결과: ${prompt}`,
      votersCount: (n: number) => `${n}명 투표함`,
      voteCount: (n: number) => `${n}표`,
      noVotes: "투표한 사람이 없습니다.",
      clear: "결과 지우기",
      start: "투표 시작",
      startDescription:
        "편집 권한이 있는 모든 사람이 같은 수의 투표권을 받습니다. 투표는 세션을 종료할 때까지 숨겨집니다. 앱에서만 숨겨지므로 보드에 연결된 사람은 누구나 문서 데이터에서 투표를 볼 수 있습니다.",
      prompt: "무엇에 대해 투표하나요?",
      promptPlaceholder: "예: 어떤 아이디어를 먼저 만들까요?",
      perPerson: "1인당 투표 수",
      onlyStickiesOption: "스티커 메모만",
      cancel: "취소",
      startButton: "시작",
    },
  },
});
