import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  FormAnswers,
  FormDefinition,
  FormSlotCounts,
  FormSubmitResponse,
  PublicFormView,
} from '@wafflebase/core/forms';
import { validateFormAnswers } from '@wafflebase/core/forms';
import { PrismaService } from '../database/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { buildDisplay } from './form-sheet';
import {
  bookSlots,
  countSlots,
  parseSlotWindow,
  slotRequests,
} from './form-slots';

/** Largest accepted submit body, serialized. Answers cap at 10k chars each. */
export const MAX_SUBMIT_BYTES = 64 * 1024;
/** Submissions per form per member per window. */
export const SUBMIT_LIMIT = 10;
/**
 * Submissions per form per IP per window for anonymous (`link`) respondents.
 * Higher than the member limit because one IP is often a whole office or
 * classroom behind NAT: an all-hands survey must not lock out its eleventh
 * respondent. The global 120/min per-IP bucket still applies on top.
 */
export const SUBMIT_LIMIT_PER_IP = 60;
export const SUBMIT_WINDOW_MS = 60_000;
/** Slot-count reads per form per minute, per member or per IP. */
export const SLOTS_LIMIT_PER_IP = 60;
/** Keys the limiter tracks before it sweeps expired ones. */
const LIMITER_SWEEP_AT = 10_000;

/**
 * A per-key sliding-window counter, in memory like the global
 * `ThrottlerModule` bucket. Kept separate from that bucket on purpose: a
 * `@Throttle` override would tighten the per-IP limit for the route across
 * every form, while this one is per form, so one busy form behind an office
 * NAT does not lock out another.
 */
export class SubmitRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit = SUBMIT_LIMIT,
    private readonly windowMs = SUBMIT_WINDOW_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** Records a hit for `key`; false when the key is over `limit`. */
  take(key: string, limit = this.limit): boolean {
    const now = this.now();
    const since = now - this.windowMs;
    if (this.hits.size >= LIMITER_SWEEP_AT) this.sweep(since);
    const recent = (this.hits.get(key) ?? []).filter((at) => at > since);
    if (recent.length >= limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  private sweep(since: number): void {
    for (const [key, times] of this.hits) {
      if (times[times.length - 1] <= since) this.hits.delete(key);
    }
  }
}

/** The caller as the optional JWT guard leaves it. */
export type OptionalUser = { id: number | string } | undefined;

type LoadedPublication = Prisma.FormPublicationGetPayload<{
  include: {
    form: {
      select: {
        deletedAt: true;
        workspaceId: true;
        workspace: { select: { name: true } };
      };
    };
  };
}>;

/**
 * The respondent side of forms (docs/design/forms/forms.md § Submission
 * path). Respondents never touch Yorkie: they read the published snapshot and
 * submit into the `FormSubmission` inbox, which the materializer drains into
 * the linked sheet.
 */
@Injectable()
export class FormSubmitService {
  private readonly logger = new Logger(FormSubmitService.name);
  /** Replaceable in tests. */
  limiter = new SubmitRateLimiter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  /** The publication behind a live form, or 404. */
  private async load(publicId: string): Promise<LoadedPublication> {
    const publication = await this.prisma.formPublication.findUnique({
      where: { publicId },
      include: {
        form: {
          select: {
            deletedAt: true,
            workspaceId: true,
            workspace: { select: { name: true } },
          },
        },
      },
    });
    if (!publication || publication.form.deletedAt) {
      throw new NotFoundException('Form not found');
    }
    return publication;
  }

  /**
   * The `members` audience gate: 401 `sign-in-required` without a session,
   * 404 for a session outside the workspace. Returns the
   * member's id, or null for a `link` form (anonymous by design: a signed-in
   * respondent to a link form is not recorded).
   */
  private async gate(
    publication: LoadedPublication,
    user: OptionalUser,
  ): Promise<number | null> {
    if (publication.audience !== 'members') return null;
    const userId = user ? Number(user.id) : NaN;
    if (!Number.isInteger(userId)) {
      throw new UnauthorizedException({
        code: 'sign-in-required',
        message: 'Sign in to respond to this form',
      });
    }
    const member = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: publication.form.workspaceId,
          userId,
        },
      },
    });
    // A form the caller may not see answers as missing (.claude/rules).
    if (!member) throw new NotFoundException('Form not found');
    return userId;
  }

  private async hasResponded(formId: string, userId: number): Promise<boolean> {
    const row = await this.prisma.formRespondent.findUnique({
      where: { formId_userId: { formId, userId } },
    });
    return row !== null;
  }

  async view(publicId: string, user: OptionalUser): Promise<PublicFormView> {
    const publication = await this.load(publicId);
    const memberId = await this.gate(publication, user);
    const definition = publication.definition as unknown as FormDefinition;
    const alreadyResponded =
      memberId !== null && definition.settings.oneResponsePerMember
        ? await this.hasResponded(publication.formId, memberId)
        : false;
    return {
      publicId: publication.publicId,
      version: publication.version,
      workspaceName: publication.form.workspace.name,
      definition,
      accepting: publication.accepting,
      alreadyResponded,
    };
  }

  /**
   * Booking counts of the published form's capacity questions for slots
   * dated `from`..`to` (`GET .../slots`). Same access as {@link view}: a
   * closed form still answers, so its page can label what was taken.
   */
  async slots(
    publicId: string,
    user: OptionalUser,
    from: unknown,
    to: unknown,
    ip?: string,
  ): Promise<FormSlotCounts> {
    const publication = await this.load(publicId);
    const memberId = await this.gate(publication, user);
    // Per form like submit, keyed apart from it: the page reads one month
    // at a time, so this bound is generous for people and tight for a loop.
    const key =
      memberId !== null
        ? `${publication.formId}|slots|u:${memberId}`
        : `${publication.formId}|slots|ip:${ip ?? 'unknown'}`;
    if (!this.limiter.take(key, SLOTS_LIMIT_PER_IP)) {
      throw new HttpException(
        'Too many requests; try again in a minute',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const window = parseSlotWindow(from, to);
    return countSlots(
      this.prisma,
      publication.formId,
      publication.definition as unknown as FormDefinition,
      window,
    );
  }

  /**
   * Accept one submission into the inbox: 202 `{ accepted, seq }`. In
   * order: size cap (413), 404, audience (401/404), per-form rate limit
   * (429), honeypot (a fake 202), closed (409), a stale `version` (409
   * `form-updated` with the current one), body shape (400), answers
   * against the published definition (422 `{ errors }`), then the insert —
   * which re-checks `accepting` and one-response-per-member under the
   * publication's row lock (409) and seats capacity-limited slots under the
   * same lock (409 `slot-full`, or `bookings` in the response).
   */
  async submit(
    publicId: string,
    body: unknown,
    user: OptionalUser,
    ip: string | undefined,
  ): Promise<FormSubmitResponse> {
    if (JSON.stringify(body ?? null).length > MAX_SUBMIT_BYTES) {
      throw new PayloadTooLargeException('Response is too large');
    }
    const publication = await this.load(publicId);
    const memberId = await this.gate(publication, user);

    const allowed =
      memberId !== null
        ? this.limiter.take(`${publication.formId}|u:${memberId}`)
        : this.limiter.take(
            `${publication.formId}|ip:${ip ?? 'unknown'}`,
            SUBMIT_LIMIT_PER_IP,
          );
    if (!allowed) {
      throw new HttpException(
        'Too many responses; try again in a minute',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const request = isObject(body) ? body : {};
    // Honeypot: a field the page hides from people. Answer like a success so
    // the bot learns nothing, and store nothing.
    if (typeof request.website === 'string' && request.website.trim() !== '') {
      return { accepted: true, seq: 0 };
    }

    if (!publication.accepting) throw closed();
    // A respondent who loaded an older version answered a different form:
    // validating those answers against the new one would report errors for
    // questions they never saw. The page reloads the definition and keeps
    // the answers, keyed by stable question ids.
    if (request.version !== undefined && request.version !== null) {
      if (!Number.isInteger(request.version)) {
        throw new BadRequestException("'version' must be an integer");
      }
      if (request.version !== publication.version) {
        throw formUpdated(publication.version);
      }
    }
    const definition = publication.definition as unknown as FormDefinition;
    const answers = parseAnswers(request.answers);
    // Author regex rules are skipped here: they would run author-controlled
    // patterns on respondent text on the event loop (ReDoS). The browser
    // enforces them (`FormCheckOptions`).
    const result = validateFormAnswers(definition, answers, {
      patterns: false,
    });
    if (!result.ok) {
      throw new UnprocessableEntityException({ errors: result.errors });
    }

    const oneResponse =
      memberId !== null && definition.settings.oneResponsePerMember;
    const requests = slotRequests(definition, result.answers);
    const { seq, bookings } = await this.prisma.$transaction(async (tx) => {
      // Takes the publication's row lock until commit: seq is gapless and
      // ordered, and a concurrent close or a second response from the same
      // member is decided against committed state.
      const locked = await tx.formPublication.update({
        where: { formId: publication.formId },
        data: { lastSeq: { increment: 1 } },
        select: { lastSeq: true, accepting: true, version: true },
      });
      if (!locked.accepting) throw closed();
      // The answers were checked, and seats are counted, against the version
      // loaded before the lock. A publish that landed in between may have
      // changed the questions or added, changed or removed a capacity, so
      // the submit is refused like a stale page (the page reloads the form
      // and the respondent submits again).
      if (locked.version !== publication.version) {
        throw formUpdated(locked.version);
      }
      if (memberId !== null) {
        if (oneResponse) {
          try {
            await tx.formRespondent.create({
              data: { formId: publication.formId, userId: memberId },
            });
          } catch (err) {
            if (isUniqueViolation(err)) throw alreadyResponded();
            throw err;
          }
        } else {
          // Recorded anyway, so turning the setting on later counts the
          // members who already answered.
          await tx.formRespondent.createMany({
            data: [{ formId: publication.formId, userId: memberId }],
            skipDuplicates: true,
          });
        }
      }
      // Still under the row lock, so seats are decided one submission at a
      // time; a full slot rolls back the respondent row and the seq too.
      const bookings = await bookSlots(
        tx,
        publication.formId,
        locked.lastSeq,
        requests,
      );
      await tx.formSubmission.create({
        data: {
          formId: publication.formId,
          seq: locked.lastSeq,
          version: publication.version,
          answers: result.answers as Prisma.InputJsonValue,
          display: buildDisplay(
            definition,
            result.answers,
            bookings,
          ) as unknown as Prisma.InputJsonValue,
          respondentUserId: memberId,
        },
      });
      return { seq: locked.lastSeq, bookings };
    });
    if (definition.settings.notify) {
      // After the commit, and not awaited: the respondent's 202 must not
      // wait on, or fail over, the author's bell.
      this.notifications
        .createFormResponse({
          formId: publication.formId,
          seq,
          respondentId: memberId,
        })
        .catch((err: unknown) => {
          this.logger.warn(
            `form_response for form ${publication.formId} failed: ${String(err)}`,
          );
        });
    }
    return requests.length > 0
      ? { accepted: true, seq, bookings }
      : { accepted: true, seq };
  }
}

function closed(): ConflictException {
  return new ConflictException({
    code: 'closed',
    message: 'This form is no longer accepting responses',
  });
}

function alreadyResponded(): ConflictException {
  return new ConflictException({
    code: 'already-responded',
    message: 'You have already responded to this form',
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

/**
 * `answers` as `validateFormAnswers` expects it: an object of strings and
 * string arrays. Anything else is a malformed request (400), not an invalid
 * answer (422) — no form produces it.
 */
export function parseAnswers(raw: unknown): FormAnswers {
  if (raw === undefined) return {};
  if (!isObject(raw)) {
    throw new BadRequestException("'answers' must be an object");
  }
  const answers: FormAnswers = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') {
      answers[key] = value;
    } else if (
      Array.isArray(value) &&
      value.every((v): v is string => typeof v === 'string')
    ) {
      answers[key] = value;
    } else {
      throw new BadRequestException(
        `'answers.${key}' must be a string or an array of strings`,
      );
    }
  }
  return answers;
}

/** 409 `form-updated`: the respondent answered an older version. */
function formUpdated(version: number): ConflictException {
  return new ConflictException({
    code: 'form-updated',
    message: 'This form was updated; review your answers and submit again',
    version,
  });
}
