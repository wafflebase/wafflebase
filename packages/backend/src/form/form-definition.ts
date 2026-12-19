import { BadRequestException } from '@nestjs/common';
import type {
  FormDateTimeRange,
  FormDateTimeStep,
  FormDefinition,
  FormFontPairing,
  FormItem,
  FormOption,
  FormQuestion,
  FormQuestionType,
  FormSection,
  FormSettings,
  FormTheme,
  FormThemePresetId,
  FormValidation,
  SectionTarget,
} from '@wafflebase/core/forms';
import {
  BRANCHING_QUESTION_TYPES,
  createDateTimeRange,
  DATETIME_STEPS,
  dateTimeSpanHasWeekday,
  isFormDate,
  MAX_SLOT_CAPACITY,
  MAX_VALIDATION_PATTERN,
  OPTION_QUESTION_TYPES,
  parseFormTime,
} from '@wafflebase/core/forms';
import { VALID_IMAGE_ID_PATTERN } from '../image/image.constants';

/**
 * Publish-time validation of a form definition read from the `form-<id>`
 * Yorkie document.
 *
 * The root is collaboratively edited by any member's client, so nothing about
 * its shape is guaranteed: a stale build, a buggy editor or a hand-crafted
 * Yorkie write can leave anything there. The snapshot becomes the contract the
 * submit path and the respondent page trust, so it is rebuilt here from known
 * fields only (unknown keys dropped, optional fields defaulted) and anything
 * that cannot be read as a form is a 400 naming the offending path.
 */

const QUESTION_TYPES: ReadonlySet<FormQuestionType> = new Set([
  'short',
  'paragraph',
  'choice',
  'checkboxes',
  'dropdown',
  'scale',
  'rating',
  'date',
  'time',
  'datetime',
]);
const PRESETS: ReadonlySet<FormThemePresetId> = new Set([
  'maple',
  'denim',
  'leaf',
  'berry',
  'charcoal',
  'plain',
]);
const FONTS: ReadonlySet<FormFontPairing> = new Set([
  'sans',
  'serif-title',
  'rounded',
  'serif',
]);

/** Items per form; far past any real form, well short of a runaway one. */
export const MAX_FORM_ITEMS = 500;
/** Options per question. */
export const MAX_FORM_OPTIONS = 500;
/** Longest id the builder could mint (it mints 8 characters). */
const MAX_ID_LENGTH = 64;
/** Longest title, description or message. */
export const MAX_TEXT_LENGTH = 10_000;
/** Serialized snapshot ceiling. */
export const MAX_DEFINITION_BYTES = 1024 * 1024;

type Obj = Record<string, unknown>;

function fail(path: string, what: string): never {
  throw new BadRequestException(`Invalid form definition: ${path} ${what}`);
}

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, path: string, fallback = ''): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string') fail(path, 'must be a string');
  if (value.length > MAX_TEXT_LENGTH) fail(path, 'is too long');
  return value;
}

function optionalText(value: unknown, path: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return text(value, path);
}

function id(value: unknown, path: string): string {
  if (typeof value !== 'string' || value === '') {
    fail(path, 'must be a non-empty string');
  }
  if (value.length > MAX_ID_LENGTH) fail(path, 'is too long');
  return value;
}

function bool(value: unknown, path: string, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') fail(path, 'must be a boolean');
  return value;
}

function int(value: unknown, path: string, min: number, max: number): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    fail(path, `must be an integer from ${min} to ${max}`);
  }
  return value;
}

function finite(value: unknown, path: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(path, 'must be a number');
  }
  return value;
}

function array(value: unknown, path: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(path, 'must be an array');
  if (value.length > max) fail(path, `must have at most ${max} entries`);
  return value;
}

function target(value: unknown, path: string): SectionTarget | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isObj(value)) fail(path, 'must be an object');
  switch (value.kind) {
    case 'next':
      return { kind: 'next' };
    case 'submit':
      return { kind: 'submit' };
    case 'section':
      return {
        kind: 'section',
        sectionId: id(value.sectionId, `${path}.sectionId`),
      };
    default:
      fail(`${path}.kind`, 'must be next, section or submit');
  }
}

function validation(value: unknown, path: string): FormValidation | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isObj(value)) fail(path, 'must be an object');
  switch (value.kind) {
    case 'number':
    case 'length': {
      const out: { kind: 'number' | 'length'; min?: number; max?: number } = {
        kind: value.kind,
      };
      const min = finite(value.min, `${path}.min`);
      const max = finite(value.max, `${path}.max`);
      if (min !== undefined) out.min = min;
      if (max !== undefined) out.max = max;
      return out as FormValidation;
    }
    case 'email':
      return { kind: 'email' };
    case 'url':
      return { kind: 'url' };
    case 'regex': {
      const pattern = text(value.pattern, `${path}.pattern`);
      // The respondent page runs this pattern on every keystroke; a long one
      // is the easy half of a ReDoS. The server never runs it at all.
      if (pattern.length > MAX_VALIDATION_PATTERN) {
        fail(`${path}.pattern`, `is longer than ${MAX_VALIDATION_PATTERN}`);
      }
      return { kind: 'regex', pattern };
    }
    default:
      fail(`${path}.kind`, 'is not a known validation');
  }
}

function date(value: unknown, path: string, or = ''): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !isFormDate(value)) {
    fail(path, `must be a YYYY-MM-DD date${or ? ` ${or}` : ''}`);
  }
  return value;
}

function time(value: unknown, path: string): number {
  const minutes = typeof value === 'string' ? parseFormTime(value) : null;
  if (minutes === null) fail(path, 'must be an HH:MM time');
  return minutes;
}

/**
 * A `datetime` question's range. Absent means the builder's default; any
 * present field must be readable. Whether it offers any day is a publish
 * check (`parseFormDefinition`'s `requireQuestion`), since the builder lets
 * a draft pass through an empty span on the way to a real one.
 */
function dateTime(value: unknown, path: string): FormDateTimeRange {
  if (value === undefined || value === null) return createDateTimeRange();
  if (!isObj(value)) fail(path, 'must be an object');
  const start =
    value.start === 'today'
      ? 'today'
      : date(value.start, `${path}.start`, 'or today');
  const end = date(value.end, `${path}.end`);
  const from = time(value.from, `${path}.from`);
  const to = time(value.to, `${path}.to`);
  if (from === 1440) fail(`${path}.from`, 'must be before 24:00');
  if (from >= to) fail(`${path}.to`, 'must be after from');
  const step = value.step as FormDateTimeStep;
  if (!DATETIME_STEPS.includes(step)) {
    fail(`${path}.step`, `must be one of ${DATETIME_STEPS.join(', ')}`);
  }
  const out: FormDateTimeRange = {
    from: value.from as string,
    to: value.to as string,
    step,
  };
  if (start !== undefined) out.start = start;
  if (end !== undefined) out.end = end;
  if (value.weekdays !== undefined && value.weekdays !== null) {
    const at = `${path}.weekdays`;
    const days = array(value.weekdays, at, 7).map((day, i) =>
      int(day, `${at}[${i}]`, 0, 6),
    );
    if (days.length === 0) fail(at, 'must not be empty');
    if (new Set(days).size !== days.length) fail(at, 'has a duplicate');
    out.weekdays = days.sort((a, b) => a - b);
  }
  // A waitlist only means something behind a capacity: without one, no
  // slot ever fills, so the flag is dropped rather than refused.
  if (value.capacity !== undefined && value.capacity !== null) {
    out.capacity = int(
      value.capacity,
      `${path}.capacity`,
      1,
      MAX_SLOT_CAPACITY,
    );
    if (bool(value.waitlist, `${path}.waitlist`, false)) out.waitlist = true;
  }
  return out;
}

function question(value: Obj, path: string, itemId: string): FormQuestion {
  const type = value.type as FormQuestionType;
  if (!QUESTION_TYPES.has(type)) fail(`${path}.type`, 'is not a question type');
  const out: FormQuestion = {
    id: itemId,
    kind: 'question',
    type,
    title: text(value.title, `${path}.title`),
    required: bool(value.required, `${path}.required`, false),
  };
  const description = optionalText(value.description, `${path}.description`);
  if (description !== undefined) out.description = description;

  if (OPTION_QUESTION_TYPES.has(type)) {
    const seen = new Set<string>();
    out.options = array(value.options, `${path}.options`, MAX_FORM_OPTIONS).map(
      (raw, i): FormOption => {
        const at = `${path}.options[${i}]`;
        if (!isObj(raw)) fail(at, 'must be an object');
        const optionId = id(raw.id, `${at}.id`);
        if (seen.has(optionId)) fail(`${at}.id`, 'is a duplicate');
        seen.add(optionId);
        const option: FormOption = {
          id: optionId,
          label: text(raw.label, `${at}.label`),
        };
        const goTo = target(raw.goTo, `${at}.goTo`);
        if (goTo) option.goTo = goTo;
        return option;
      },
    );
  }
  if (BRANCHING_QUESTION_TYPES.has(type) && value.branching !== undefined) {
    out.branching = bool(value.branching, `${path}.branching`, false);
  }
  if (type === 'scale') {
    const scale = isObj(value.scale) ? value.scale : { min: 1, max: 5 };
    out.scale = {
      min: int(scale.min ?? 1, `${path}.scale.min`, 0, 1),
      max: int(scale.max ?? 5, `${path}.scale.max`, 2, 10),
    };
    const minLabel = optionalText(scale.minLabel, `${path}.scale.minLabel`);
    const maxLabel = optionalText(scale.maxLabel, `${path}.scale.maxLabel`);
    if (minLabel !== undefined) out.scale.minLabel = minLabel;
    if (maxLabel !== undefined) out.scale.maxLabel = maxLabel;
  }
  if (type === 'rating') {
    const rating = isObj(value.rating) ? value.rating : { max: 5 };
    out.rating = { max: int(rating.max ?? 5, `${path}.rating.max`, 3, 10) };
  }
  if (type === 'short' || type === 'paragraph') {
    const rule = validation(value.validation, `${path}.validation`);
    if (rule) out.validation = rule;
  }
  if (type === 'datetime') {
    out.dateTime = dateTime(value.dateTime, `${path}.dateTime`);
  }
  return out;
}

function section(value: Obj, path: string, itemId: string): FormSection {
  const out: FormSection = {
    id: itemId,
    kind: 'section',
    title: text(value.title, `${path}.title`),
  };
  const description = optionalText(value.description, `${path}.description`);
  if (description !== undefined) out.description = description;
  const next = target(value.next, `${path}.next`);
  if (next) out.next = next;
  return out;
}

/** Where a header image may come from; see {@link isServedImageUrl}. */
export type ImageSource = {
  /** The form's workspace: a workspace image must be one of its own. */
  workspaceId?: string;
  /** This backend's public base URL (`publicApiUrl()`), for absolute URLs. */
  apiBase?: string;
};

const WORKSPACE_IMAGE_PATH =
  /^\/api\/v1\/workspaces\/([^/?#]+)\/images\/([^/?#]+)$/;
const SHARED_IMAGE_PATH = /^\/images\/([^/?#]+)$/;

/**
 * Whether `url` is an image this deployment serves: what the image upload
 * routes return — `/api/v1/workspaces/<wid>/images/<id>` (workspace-scoped)
 * or `/images/<id>` (public) — root-relative, or prefixed with this backend's
 * own base URL the way the frontend's `resolveImageUrl` stores it. Anything
 * else (another origin, a tracking pixel, `javascript:` or `data:`) is
 * refused: the public respondent page renders it as `<img src>`.
 */
export function isServedImageUrl(url: string, source: ImageSource): boolean {
  let path: string;
  if (url.startsWith('/') && !url.startsWith('//')) {
    path = url;
  } else if (source.apiBase && url.startsWith(`${source.apiBase}/`)) {
    path = url.slice(source.apiBase.length);
  } else {
    return false;
  }
  const shared = SHARED_IMAGE_PATH.exec(path);
  if (shared) return VALID_IMAGE_ID_PATTERN.test(shared[1]);
  const scoped = WORKSPACE_IMAGE_PATH.exec(path);
  if (!scoped || !VALID_IMAGE_ID_PATTERN.test(scoped[2])) return false;
  return source.workspaceId === undefined || scoped[1] === source.workspaceId;
}

function theme(value: unknown, options: ParseOptions): FormTheme {
  const raw = isObj(value) ? value : {};
  const out: FormTheme = {
    preset: PRESETS.has(raw.preset as FormThemePresetId)
      ? (raw.preset as FormThemePresetId)
      : 'maple',
  };
  // An empty or null header image means "none" (the builder clears it so).
  if (
    raw.headerImage !== undefined &&
    raw.headerImage !== null &&
    raw.headerImage !== ''
  ) {
    const url = raw.headerImage;
    if (
      typeof url === 'string' &&
      url.length <= 2048 &&
      isServedImageUrl(url, options)
    ) {
      out.headerImage = url;
    } else if (!options.dropBadHeaderImage) {
      fail('theme.headerImage', 'must be an image uploaded to this workspace');
    }
  }
  // The other theme fields degrade to the preset rather than failing: the
  // respondent page validates the accent against its own swatch list anyway.
  if (typeof raw.accent === 'string' && raw.accent.length <= 64) {
    out.accent = raw.accent;
  }
  if (FONTS.has(raw.fonts as FormFontPairing)) {
    out.fonts = raw.fonts as FormFontPairing;
  }
  if (raw.background === 'plain' || raw.background === 'tinted') {
    out.background = raw.background;
  }
  return out;
}

/** Whether `zone` is an IANA time zone this runtime's Intl knows. */
export function isValidTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || zone === '' || zone.length > 64) {
    return false;
  }
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function settings(value: unknown): FormSettings {
  const raw = isObj(value) ? value : {};
  if (
    raw.audience !== undefined &&
    raw.audience !== 'members' &&
    raw.audience !== 'link'
  ) {
    fail('settings.audience', 'must be members or link');
  }
  const out: FormSettings = {
    audience: raw.audience === 'link' ? 'link' : 'members',
    oneResponsePerMember: bool(
      raw.oneResponsePerMember,
      'settings.oneResponsePerMember',
      false,
    ),
    accepting: bool(raw.accepting, 'settings.accepting', true),
    confirmationMessage: text(
      raw.confirmationMessage,
      'settings.confirmationMessage',
    ),
    closedMessage: text(raw.closedMessage, 'settings.closedMessage'),
  };
  // An empty zone is "not set" (the builder clears it so): UTC, labeled.
  if (
    raw.timeZone !== undefined &&
    raw.timeZone !== null &&
    raw.timeZone !== ''
  ) {
    if (!isValidTimeZone(raw.timeZone)) {
      fail('settings.timeZone', 'must be an IANA time zone');
    }
    out.timeZone = raw.timeZone;
  }
  if (raw.notify !== undefined && raw.notify !== null) {
    out.notify = bool(raw.notify, 'settings.notify', false);
  }
  return out;
}

/**
 * The most questions one form may give a seat capacity: each is booked
 * under the form's row lock at submit and counted on the slots read.
 */
export const MAX_CAPACITY_QUESTIONS = 20;

export type ParseOptions = ImageSource & {
  /**
   * Publish only: a form nobody can answer is not worth a public link — it
   * needs a question, and every datetime range must hold an allowed day.
   */
  requireQuestion?: boolean;
  /**
   * Drop a header image that fails {@link isServedImageUrl} instead of
   * failing: for reads, so one bad field does not hide the whole draft.
   */
  dropBadHeaderImage?: boolean;
};

/**
 * Rebuilds `raw` as a `FormDefinition`, or throws a 400 naming the first
 * offending path. See {@link ParseOptions}.
 */
export function parseFormDefinition(
  raw: unknown,
  options: ParseOptions = {},
): FormDefinition {
  const { requireQuestion = false } = options;
  if (!isObj(raw)) fail('root', 'must be an object');
  const ids = new Set<string>();
  const items = array(raw.items, 'items', MAX_FORM_ITEMS).map(
    (value, i): FormItem => {
      const path = `items[${i}]`;
      if (!isObj(value)) fail(path, 'must be an object');
      const itemId = id(value.id, `${path}.id`);
      if (ids.has(itemId)) fail(`${path}.id`, 'is a duplicate');
      ids.add(itemId);
      if (value.kind === 'question') return question(value, path, itemId);
      if (value.kind === 'section') return section(value, path, itemId);
      fail(`${path}.kind`, 'must be question or section');
    },
  );
  if (requireQuestion && !items.some((item) => item.kind === 'question')) {
    throw new BadRequestException('A form needs at least one question');
  }
  if (requireQuestion) {
    // A range nobody can answer: an end before a fixed start, or a fixed
    // span shorter than a week that misses every allowed weekday (from < to
    // always leaves a slot on an allowed day). Publish only: reads and PUT
    // keep such a draft, which the builder passes through and warns about.
    let capacityQuestions = 0;
    items.forEach((item, i) => {
      if (item.kind !== 'question' || !item.dateTime) return;
      if (
        item.dateTime.capacity !== undefined &&
        ++capacityQuestions > MAX_CAPACITY_QUESTIONS
      ) {
        fail(
          `items[${i}].dateTime.capacity`,
          `may be set on at most ${MAX_CAPACITY_QUESTIONS} questions`,
        );
      }
      const { start, end } = item.dateTime;
      if (
        start !== undefined &&
        start !== 'today' &&
        end !== undefined &&
        start > end
      ) {
        fail(`items[${i}].dateTime.end`, 'must not be before start');
      }
      if (!dateTimeSpanHasWeekday(item.dateTime)) {
        fail(
          `items[${i}].dateTime.weekdays`,
          'match no day between start and end',
        );
      }
    });
  }
  const definition: FormDefinition = {
    title: text(raw.title, 'title'),
    description: text(raw.description, 'description'),
    items,
    theme: theme(raw.theme, options),
    settings: settings(raw.settings),
  };
  if (JSON.stringify(definition).length > MAX_DEFINITION_BYTES) {
    throw new BadRequestException('Form definition is too large');
  }
  return definition;
}
