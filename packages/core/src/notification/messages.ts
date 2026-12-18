import { defineMessages } from '../i18n/index';

/**
 * The names a notification sentence refers to. Null when the row carries no
 * usable value, so each language picks its own fallback and grammar ("Someone
 * mentioned you" vs "누군가가 회원님을 멘션했습니다").
 */
export interface NotificationWords {
  actor: string | null;
  document: string | null;
  workspace: string | null;
}

type Sentence = (w: NotificationWords) => string;

/** English fallbacks for missing names. */
const EN_ACTOR = 'Someone';
const EN_DOCUMENT = 'a document';
const EN_WORKSPACE = 'the workspace';

const enActor = (w: NotificationWords) => w.actor ?? EN_ACTOR;
const enDocument = (w: NotificationWords) => w.document ?? EN_DOCUMENT;
const enWorkspace = (w: NotificationWords) => w.workspace ?? EN_WORKSPACE;

/** Korean: "<name> 님이", or "누군가가" when the actor is gone. */
const koActor = (w: NotificationWords) =>
  w.actor ? `${w.actor} 님이` : '누군가가';
const koDocument = (w: NotificationWords) => w.document ?? '문서';
const koWorkspace = (w: NotificationWords) => w.workspace ?? '워크스페이스';

/**
 * One sentence per notification type. The comments on each type's meaning
 * live in `notificationSentence`; this table is only the wording.
 */
export const notificationMessages = defineMessages<{
  comment_mention: Sentence;
  comment_reply: Sentence;
  thread_resolved: Sentence;
  workspace_member_joined: Sentence;
  template_approved: Sentence;
  template_rejected: Sentence;
  template_removed: Sentence;
  template_needs_review: Sentence;
  template_review_queued: Sentence;
  chat_mention: Sentence;
  chat_thread_reply: Sentence;
  chat_dm: Sentence;
  webhook_failing: Sentence;
  webhook_disabled: Sentence;
  comment_reported: Sentence;
  message_reported: Sentence;
  content_report_queued: string;
  form_response: (count: number) => string;
  unknown: Sentence;
}>({
  en: {
    comment_mention: (w) => `${enActor(w)} mentioned you in ${enDocument(w)}`,
    comment_reply: (w) =>
      `${enActor(w)} replied to your comment in ${enDocument(w)}`,
    thread_resolved: (w) =>
      `${enActor(w)} resolved your comment in ${enDocument(w)}`,
    workspace_member_joined: (w) => `${enActor(w)} joined ${enWorkspace(w)}`,
    template_approved: (w) =>
      `Your template ${enDocument(w)} is now in the public gallery`,
    template_rejected: (w) =>
      `Your template ${enDocument(w)} was not accepted into the gallery`,
    template_removed: (w) =>
      `Your template ${enDocument(w)} was removed from the gallery`,
    template_needs_review: (w) =>
      `${enDocument(w)} left the public gallery for review after it changed`,
    template_review_queued: (w) =>
      `${enDocument(w)} is waiting in the template review queue`,
    chat_mention: (w) => `${enActor(w)} mentioned you in chat`,
    chat_thread_reply: (w) => `${enActor(w)} replied to a thread you're in`,
    chat_dm: (w) => `${enActor(w)} sent you a direct message`,
    webhook_failing: (w) =>
      `A webhook in ${enWorkspace(w)} has been failing and will be turned off soon`,
    webhook_disabled: (w) => `A webhook in ${enWorkspace(w)} was turned off`,
    comment_reported: (w) => `A comment in ${enDocument(w)} was reported`,
    message_reported: (w) => `A message in ${enWorkspace(w)} was reported`,
    content_report_queued: 'A report is waiting in the moderation queue',
    form_response: (count) =>
      count === 1 ? 'New form response' : `${count} new form responses`,
    unknown: (w) => `${enActor(w)} sent you a notification`,
  },
  // Titles are followed by a fixed noun ("템플릿이", "문서에서") or a particle
  // that does not change with the final consonant ("에서", "에", "의"), so
  // no sentence needs 이(가)-style alternation.
  ko: {
    comment_mention: (w) =>
      `${koActor(w)} ${koDocument(w)}에서 회원님을 멘션했습니다`,
    comment_reply: (w) =>
      `${koActor(w)} ${koDocument(w)}에서 회원님의 댓글에 답글을 남겼습니다`,
    thread_resolved: (w) =>
      `${koActor(w)} ${koDocument(w)}에서 회원님의 댓글을 해결했습니다`,
    workspace_member_joined: (w) =>
      `${koActor(w)} ${koWorkspace(w)}에 참여했습니다`,
    template_approved: (w) =>
      `회원님의 ${koDocument(w)} 템플릿이 공개 갤러리에 게시되었습니다`,
    template_rejected: (w) =>
      `회원님의 ${koDocument(w)} 템플릿이 갤러리 게시 승인을 받지 못했습니다`,
    template_removed: (w) =>
      `회원님의 ${koDocument(w)} 템플릿이 갤러리에서 삭제되었습니다`,
    template_needs_review: (w) =>
      `${koDocument(w)} 템플릿이 변경되어 검토를 위해 공개 갤러리에서 내려졌습니다`,
    template_review_queued: (w) =>
      `${koDocument(w)} 템플릿이 검토 대기열에서 기다리고 있습니다`,
    chat_mention: (w) => `${koActor(w)} 채팅에서 회원님을 멘션했습니다`,
    chat_thread_reply: (w) =>
      `${koActor(w)} 회원님이 참여한 스레드에 답글을 남겼습니다`,
    chat_dm: (w) => `${koActor(w)} 다이렉트 메시지를 보냈습니다`,
    webhook_failing: (w) =>
      `${koWorkspace(w)}의 웹훅이 계속 실패하고 있어 곧 꺼집니다`,
    webhook_disabled: (w) => `${koWorkspace(w)}의 웹훅이 꺼졌습니다`,
    comment_reported: (w) => `${koDocument(w)}의 댓글이 신고되었습니다`,
    message_reported: (w) => `${koWorkspace(w)}의 메시지가 신고되었습니다`,
    content_report_queued: '신고가 검토 대기열에서 기다리고 있습니다',
    form_response: (count) =>
      count === 1 ? '새 설문 응답이 있습니다' : `새 설문 응답 ${count}개`,
    unknown: (w) => `${koActor(w)} 알림을 보냈습니다`,
  },
});
