import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { FormDefinition } from '@wafflebase/core/forms';
import type { SpreadsheetDocument } from '@wafflebase/sheets';
import { PrismaService } from '../database/prisma.service';
import { LIVE_DOCUMENT } from '../document/live-document';
import { YorkieService } from '../yorkie/yorkie.service';
import {
  applySubmissions,
  formTabMeta,
  type FormDisplayEntry,
  yorkieDocBytes,
} from './form-sheet';

/** How often the inbox is polled. */
export const MATERIALIZE_INTERVAL_MS = 3_000;
/** Sheets materialized per tick, one Yorkie write each. */
const SHEETS_PER_TICK = 20;
/** Submissions written per form per tick; the rest wait for the next. */
export const SUBMISSIONS_PER_BATCH = 500;
/** A sheet whose link resolves to no tab is retried after this long. */
export const BROKEN_LINK_RETRY_MS = 60_000;
/** Applied submissions are kept this long for recovery, then deleted. */
export const APPLIED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;
/**
 * First key of the two-key advisory lock taken per sheet (the second is the
 * sheet id's hash). The two-key space is separate from the one-key space the
 * webhook worker's claim lock lives in. 'frm1'.
 */
const SHEET_LOCK_CLASS = 0x66726d31;
/** A sheet write holds its lock and transaction through the Yorkie sync. */
const SHEET_TX_TIMEOUT_MS = 120_000;

type PendingRow = {
  id: string;
  formId: string;
  seq: number;
  display: unknown;
  submittedAt: Date;
};

/** What one sheet's run did, for tests and logs. */
export type SheetRunResult =
  | { kind: 'locked' }
  | { kind: 'idle' }
  | {
      kind: 'applied';
      forms: Record<string, { lastAppliedSeq: number; marked: number }>;
    }
  | { kind: 'unbound' };

/**
 * Drains the `FormSubmission` inbox into linked sheet tabs
 * (docs/design/forms/forms.md § Submission path).
 *
 * Batched **per sheet**: one attach and one `doc.update` write every pending
 * submission of every form linked to that sheet, so a burst costs one Yorkie
 * write per tick, not one per response.
 *
 * Exactly-once rows come from two guards:
 *
 * - Across replicas, a transaction-scoped advisory lock per sheet, held
 *   through the Yorkie write; a replica that cannot take it skips the sheet
 *   this tick. Two writers appending the same submissions would both
 *   survive the CRDT merge, so this cannot be optimistic.
 * - Across crashes, the tab's `lastAppliedSeq`, advanced in the same
 *   `doc.update` as the rows. A crash after the Yorkie sync but before
 *   `appliedAt` is committed leaves the rows pending; the next run skips
 *   every seq at or below `lastAppliedSeq` and only marks them.
 *
 * A link whose tab is gone (deleted, or the meta no longer names the form)
 * leaves its submissions pending — the inbox keeps them until the author
 * links a new tab — and the sheet is retried every minute rather than every
 * tick.
 */
@Injectable()
export class FormMaterializerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FormMaterializerService.name);
  private timer?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  private running = false;
  private lastPurgeAt = 0;
  /** Sheet id → when a sheet whose links resolved to no tab may be retried. */
  private readonly retryAt = new Map<string, number>();

  /** Overridable in tests. */
  now: () => Date = () => new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly yorkieService: YorkieService,
  ) {}

  onModuleInit(): void {
    // Unit and e2e suites drive `runOnce` / `materializeSheet` directly.
    if (process.env.NODE_ENV === 'test') return;
    if (process.env.FORMS_MATERIALIZER_ENABLED === 'false') return;
    this.schedule(MATERIALIZE_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(delay: number): void {
    if (this.destroyed) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.runOnce().finally(() => this.schedule(MATERIALIZE_INTERVAL_MS));
    }, delay);
    this.timer.unref?.();
  }

  /** One tick: materialize every sheet with pending work, then purge. */
  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const now = this.now();
      let sheetIds: string[] = [];
      try {
        sheetIds = await this.sheetsWithPending(now);
      } catch (err) {
        this.logger.error(`form materializer scan failed: ${String(err)}`);
      }
      for (const sheetId of sheetIds) {
        try {
          const result = await this.materializeSheet(sheetId);
          if (result.kind === 'unbound') {
            this.retryAt.set(sheetId, now.getTime() + BROKEN_LINK_RETRY_MS);
          } else {
            this.retryAt.delete(sheetId);
          }
        } catch (err) {
          // Pending rows stay pending; the next tick retries.
          this.logger.error(
            `form materializer failed for sheet ${sheetId}: ${String(err)}`,
          );
        }
      }
      if (now.getTime() - this.lastPurgeAt >= PURGE_INTERVAL_MS) {
        this.lastPurgeAt = now.getTime();
        try {
          await this.purgeApplied(now);
        } catch (err) {
          this.logger.error(`form inbox purge failed: ${String(err)}`);
        }
      }
    } finally {
      this.running = false;
    }
  }

  /**
   * Live linked sheets with at least one pending submission from a live form,
   * minus backed-off ones. The backoff is excluded in the query, not after
   * `take`, so backed-off sheets never use up the tick's quota.
   *
   * A trashed form or sheet is skipped: its pending rows stay pending (the
   * 30-day sweep deletes only applied rows) and apply if it is restored; a
   * permanent delete cascades them away.
   */
  async sheetsWithPending(now: Date): Promise<string[]> {
    const backedOff: string[] = [];
    for (const [sheetId, at] of this.retryAt) {
      if (at > now.getTime()) backedOff.push(sheetId);
      else this.retryAt.delete(sheetId);
    }
    const links = await this.prisma.formLink.findMany({
      where: {
        ...(backedOff.length > 0 && { sheetId: { notIn: backedOff } }),
        sheet: LIVE_DOCUMENT,
        form: {
          ...LIVE_DOCUMENT,
          formPublication: { submissions: { some: { appliedAt: null } } },
        },
      },
      select: { sheetId: true },
      distinct: ['sheetId'],
      orderBy: { sheetId: 'asc' },
      take: SHEETS_PER_TICK,
    });
    return links.map((l) => l.sheetId);
  }

  /**
   * Write one sheet's pending submissions, under that sheet's advisory lock.
   * Public so tests and an operator can drive a single sheet.
   */
  async materializeSheet(sheetId: string): Promise<SheetRunResult> {
    return this.prisma.$transaction(
      async (tx) => {
        const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT pg_try_advisory_xact_lock(${SHEET_LOCK_CLASS}::int, hashtext(${sheetId})) AS locked`;
        if (!lock?.locked) return { kind: 'locked' } as const;

        const links = await tx.formLink.findMany({
          where: { sheetId, sheet: LIVE_DOCUMENT, form: LIVE_DOCUMENT },
        });
        if (links.length === 0) return { kind: 'idle' } as const;
        const formIds = links.map((l) => l.formId);
        const publications = await tx.formPublication.findMany({
          where: { formId: { in: formIds } },
          select: { formId: true, definition: true },
        });
        // Each form gets its own quota of its oldest pending rows, in seq
        // order (so `lastAppliedSeq` only moves forward). A shared quota
        // would let one form whose tab is gone fill every batch with rows
        // that never leave the inbox, starving the sheet's other forms.
        const pending: PendingRow[] = [];
        for (const formId of formIds) {
          pending.push(
            ...(await tx.formSubmission.findMany({
              where: { formId, appliedAt: null },
              orderBy: { seq: 'asc' },
              take: SUBMISSIONS_PER_BATCH,
              select: {
                id: true,
                formId: true,
                seq: true,
                display: true,
                submittedAt: true,
              },
            })),
          );
        }
        if (pending.length === 0) return { kind: 'idle' } as const;

        const definitions = new Map(
          publications.map((p) => [
            p.formId,
            p.definition as unknown as FormDefinition,
          ]),
        );
        const byForm = new Map<string, PendingRow[]>();
        for (const row of pending) {
          const list = byForm.get(row.formId) ?? [];
          list.push(row);
          byForm.set(row.formId, list);
        }

        const applied = await this.yorkieService.withDocument(
          sheetId,
          (doc) => {
            const root = doc.getRoot() as unknown as SpreadsheetDocument;
            const ready = links.filter(
              (l) =>
                byForm.has(l.formId) &&
                definitions.has(l.formId) &&
                formTabMeta(root, l.tabId, l.formId) !== null,
            );
            const seqs: Record<string, number> = {};
            if (ready.length === 0) return { seqs, bytes: null };
            doc.update((draft) => {
              for (const link of ready) {
                const bound = formTabMeta(
                  draft as unknown as SpreadsheetDocument,
                  link.tabId,
                  link.formId,
                );
                if (!bound) continue;
                const result = applySubmissions(
                  bound.meta,
                  bound.ws,
                  definitions.get(link.formId)!,
                  byForm.get(link.formId)!.map((s) => ({
                    seq: s.seq,
                    display: s.display as FormDisplayEntry[],
                    submittedAt: s.submittedAt,
                  })),
                );
                seqs[link.formId] = result.lastAppliedSeq;
              }
            });
            return { seqs, bytes: yorkieDocBytes(doc) };
          },
        );

        const formsApplied = Object.keys(applied.seqs);
        if (formsApplied.length === 0) return { kind: 'unbound' } as const;
        const appliedAt = this.now();
        // Every form linked to this sheet shares its size, for
        // `FormStatus.capacity`. An unreadable size keeps the last one.
        if (applied.bytes !== null) {
          await tx.formLink.updateMany({
            where: { sheetId },
            data: { sheetBytes: applied.bytes, sheetBytesAt: appliedAt },
          });
        }
        const forms: Record<
          string,
          { lastAppliedSeq: number; marked: number }
        > = {};
        for (const formId of formsApplied) {
          const lastAppliedSeq = applied.seqs[formId];
          const ids = byForm
            .get(formId)!
            .filter((s) => s.seq <= lastAppliedSeq)
            .map((s) => s.id);
          const { count } = await tx.formSubmission.updateMany({
            where: { id: { in: ids } },
            data: { appliedAt },
          });
          forms[formId] = { lastAppliedSeq, marked: count };
        }
        return { kind: 'applied', forms } as const;
      },
      { timeout: SHEET_TX_TIMEOUT_MS, maxWait: 10_000 },
    );
  }

  /** Delete submissions applied more than 30 days ago (OPEN-2). */
  async purgeApplied(now: Date): Promise<number> {
    const { count } = await this.prisma.formSubmission.deleteMany({
      where: {
        appliedAt: { lt: new Date(now.getTime() - APPLIED_RETENTION_MS) },
      },
    });
    return count;
  }
}
