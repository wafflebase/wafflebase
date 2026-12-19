/**
 * Form definition types shared by the builder (frontend), the submit and
 * materializer paths (backend) and the CLI. The definition is the Yorkie root
 * of a `form-<id>` document and, snapshotted, the body of a publication.
 */

export type FormQuestionType =
  | 'short'
  | 'paragraph'
  | 'choice'
  | 'checkboxes'
  | 'dropdown'
  | 'scale'
  | 'rating'
  | 'date'
  | 'time'
  | 'datetime';

/** Where a page goes next. Absent means the following page. */
export type SectionTarget =
  | { kind: 'next' }
  | { kind: 'section'; sectionId: string }
  | { kind: 'submit' };

export type FormOption = {
  id: string;
  label: string;
  /** Branch taken when this option is chosen (choice and dropdown only). */
  goTo?: SectionTarget;
};

export type FormValidation =
  | { kind: 'number'; min?: number; max?: number }
  | { kind: 'length'; min?: number; max?: number }
  | { kind: 'email' }
  | { kind: 'url' }
  | { kind: 'regex'; pattern: string };

/**
 * When a `datetime` question may be answered. Dates are `YYYY-MM-DD` and
 * times `HH:MM`, both in the form's time zone (`settings.timeZone`, else
 * UTC). Slots start at `from` and repeat every `step` minutes while before
 * `to`, so 09:00–18:00 by 30 offers 09:00 … 17:30.
 */
export type FormDateTimeRange = {
  /**
   * First allowed date, or `today` for the day the respondent answers (which
   * also hides today's slots that have passed). Absent: no lower bound.
   */
  start?: string;
  /** Last allowed date. Absent: no upper bound. */
  end?: string;
  /** Allowed weekdays, 0 (Sunday) to 6. Absent: every day. */
  weekdays?: number[];
  from: string;
  /** Exclusive; may be `24:00`. */
  to: string;
  step: FormDateTimeStep;
  /**
   * People each slot takes, first come first served (1 to
   * `MAX_SLOT_CAPACITY`). Absent: no limit, and no counts are kept.
   */
  capacity?: number;
  /**
   * With `capacity`: a full slot still takes answers, queued as a waitlist
   * in arrival order. Absent or false: a full slot closes.
   */
  waitlist?: boolean;
};

export type FormDateTimeStep = 15 | 30 | 60;

export type FormQuestion = {
  /** Stable for the life of the form; never reused. Keys answers and columns. */
  id: string;
  kind: 'question';
  type: FormQuestionType;
  title: string;
  description?: string;
  required: boolean;
  /** choice, checkboxes, dropdown. */
  options?: FormOption[];
  /** scale: low and high ends (low 0 or 1, high 2..10) with optional labels. */
  scale?: { min: number; max: number; minLabel?: string; maxLabel?: string };
  /** rating: number of stars, 3..10. */
  rating?: { max: number };
  /** short and paragraph only. */
  validation?: FormValidation;
  /** datetime only. */
  dateTime?: FormDateTimeRange;
  /**
   * choice and dropdown: whether answered options' `goTo` targets apply
   * (Google's "Go to section based on answer"). Absent means on exactly when
   * some option has a `goTo`, so definitions written before the toggle keep
   * branching; `false` keeps the targets but ignores them.
   */
  branching?: boolean;
};

/** A section break. It starts a new page holding the questions after it. */
export type FormSection = {
  id: string;
  kind: 'section';
  title: string;
  description?: string;
  /** Page after this one when no answered option branches. */
  next?: SectionTarget;
};

export type FormItem = FormQuestion | FormSection;

export type FormThemePresetId =
  | 'maple'
  | 'denim'
  | 'leaf'
  | 'berry'
  | 'charcoal'
  | 'plain';

/**
 * Theme type pairings, all bundled webfonts (no runtime CDN):
 * `sans` Modern (Pretendard), `serif-title` Editorial (serif titles over
 * Pretendard body), `rounded` Friendly (rounded sans throughout). `serif`
 * is a legacy value from before bundled fonts and resolves to Editorial.
 */
export type FormFontPairing = 'sans' | 'serif-title' | 'rounded' | 'serif';

export type FormTheme = {
  preset: FormThemePresetId;
  /** Image URL served by the workspace's own file storage. */
  headerImage?: string;
  /** One of `FORM_ACCENTS`; anything else falls back to the preset's accent. */
  accent?: string;
  fonts?: FormFontPairing;
  background?: 'plain' | 'tinted';
};

export type FormAudience = 'members' | 'link';

export type FormSettings = {
  /** `members` requires sign-in and workspace membership. */
  audience: FormAudience;
  /** Only meaningful for `members`; anonymous respondents cannot be counted. */
  oneResponsePerMember: boolean;
  /** Whether submissions are accepted at all. */
  accepting: boolean;
  confirmationMessage: string;
  closedMessage: string;
  /**
   * IANA time zone the response sheet's Timestamp column is written in
   * (e.g. `Asia/Seoul`). Absent or unknown means UTC, labeled as such.
   */
  timeZone?: string;
  /** Whether the form's author gets an in-app notification per response. */
  notify?: boolean;
};

/** The Yorkie root of a form document. */
export type FormDefinition = {
  title: string;
  description: string;
  items: FormItem[];
  theme: FormTheme;
  settings: FormSettings;
};

/**
 * An answer as submitted: an option id for choice and dropdown, option ids
 * for checkboxes, a decimal string for scale and rating, `YYYY-MM-DD` for
 * date, `HH:MM` for time, `YYYY-MM-DD HH:MM` for datetime (in the form's
 * time zone), and text otherwise.
 */
export type FormAnswerValue = string | string[];
export type FormAnswers = Record<string, FormAnswerValue>;

export type FormAnswerError =
  | 'required'
  | 'invalid-option'
  | 'invalid-value'
  | 'too-long'
  | 'number'
  | 'length'
  | 'email'
  | 'url'
  | 'pattern'
  | 'out-of-range';

/** A page as respondents see it: an optional section header and its questions. */
export type FormPage = {
  section: FormSection | null;
  questions: FormQuestion[];
};

// ---------------------------------------------------------------------------
// REST contract (`/api/v1`). Shapes the backend returns and clients read.
// ---------------------------------------------------------------------------

export type FormPublicationSummary = {
  publicId: string;
  version: number;
  publishedAt: string;
  accepting: boolean;
  audience: FormAudience;
};

export type FormLinkSummary = {
  sheetId: string;
  tabId: string;
  sheetTitle: string;
};

/** `GET /workspaces/:wid/forms/:documentId` and the result of every mutation. */
export type FormStatus = {
  documentId: string;
  publication: FormPublicationSummary | null;
  link: FormLinkSummary | null;
  /**
   * The respondent page, `<FRONTEND_URL origin>/r/<publicId>`; null when
   * unpublished or when the backend has no `FRONTEND_URL`.
   */
  respondUrl: string | null;
  /** Submissions accepted but not yet written to the sheet, and written. */
  counts: { pending: number; applied: number };
  /**
   * How full the linked sheet's Yorkie document is, in bytes, as of the last
   * write to it; null until measured or with no link. `budget` is the
   * working budget the form warns against, below the hard document cap.
   */
  capacity: { used: number; budget: number } | null;
};

/** `GET /public/forms/:publicId`: what a respondent needs to render the form. */
export type PublicFormView = {
  publicId: string;
  version: number;
  workspaceName: string;
  definition: FormDefinition;
  /** False when closed; the page shows `definition.settings.closedMessage`. */
  accepting: boolean;
  /** Members only: whether this member already responded and may not again. */
  alreadyResponded: boolean;
};

/** `POST /public/forms/:publicId/responses` body. */
export type FormSubmitRequest = {
  answers: FormAnswers;
  /** Honeypot. Real respondents never fill it; a non-empty value is dropped. */
  website?: string;
  /** Publication version the respondent saw. */
  version?: number;
};

/** How a slotted answer was booked: in the capacity, or queued behind it. */
export type FormBooking =
  | { status: 'confirmed' }
  | { status: 'waitlisted'; position: number };

export type FormSubmitResponse = {
  accepted: true;
  seq: number;
  /** One entry per `datetime` question with a `capacity`, by question id. */
  bookings?: Record<string, FormBooking>;
};

/** Bookings so far on one slot. */
export type FormSlotCount = { booked: number; waiting: number };

/**
 * `GET /public/forms/:publicId/slots?from=YYYY-MM-DD&to=YYYY-MM-DD`: counts
 * for the published form's capacity questions, by question id, then by the
 * slot's answer string (`YYYY-MM-DD HH:MM`). Slots with no booking are
 * omitted. A full slot without a waitlist answers `409 { code: 'slot-full',
 * questionId }` on submit.
 */
export type FormSlotCounts = Record<string, Record<string, FormSlotCount>>;

/** `GET /workspaces/:wid/forms/:documentId/responses`. */
export type FormResponsesPage = {
  /** Header titles, `Timestamp` first, in sheet order. */
  columns: Array<{ key: string; title: string }>;
  /** Cell display values, one array per response, oldest first. */
  rows: string[][];
  /**
   * The sheet row id of each entry in `rows`, parallel to it, so a client can
   * deep-link one response's row (`?at=` anchor). Empty when unlinked.
   */
  rowIds: string[];
  /**
   * A live column id in the response tab (the leftmost bound column), which
   * a sheet `?at=` row anchor needs alongside the row id. Null when unlinked.
   */
  anchorColId: string | null;
  total: number;
};
