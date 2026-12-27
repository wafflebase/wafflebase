import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { YorkieService } from '../yorkie/yorkie.service';
import { YORKIE_DOC_KEY_PREFIXES } from '../yorkie/yorkie-doc-key';
import { NoteYorkieRoot, writeNoteRoot } from '../yorkie/note-content';
import {
  SAMPLE_WELCOME_KEY,
  WELCOME_NOTE_TITLE,
  welcomeNoteMarkdown,
} from './welcome-note';

/**
 * How long sign-up waits for the seed. A Yorkie attach + push is normally
 * well under a second; past this the seed is abandoned so a slow or absent
 * Yorkie never holds up the first login.
 */
export const SAMPLE_SEED_TIMEOUT_MS = 5000;

/** A unique-constraint violation: the sample already exists. */
function isUniqueConflict(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'P2002';
}

/**
 * Seeds sample documents into a new workspace (docs/design/onboarding.md
 * § 2). Runs after the workspace-creating transaction commits, because a
 * Yorkie document cannot be written inside a Prisma transaction.
 *
 * Every method here is best-effort: it never throws, so a failed seed can
 * never fail sign-up or workspace creation. The worst outcome is a workspace
 * without its sample.
 */
@Injectable()
export class SampleSeedService {
  private readonly logger = new Logger(SampleSeedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly yorkie: YorkieService,
  ) {}

  /**
   * Seed the "Welcome to Wafflebase" note into `workspaceId`. Idempotent:
   * `@@unique([workspaceId, sampleKey])` turns a second seed into a no-op.
   * Resolves within {@link SAMPLE_SEED_TIMEOUT_MS} whatever happens, to
   * whether there is nothing left to seed.
   */
  async seedWelcome(workspaceId: string): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), SAMPLE_SEED_TIMEOUT_MS);
    });
    const seed = this.seedWelcomeUnbounded(workspaceId).then(
      () => 'done' as const,
      (error: unknown) => {
        this.logger.warn(
          `welcome sample seed failed for workspace ${workspaceId}: ${String(error)}`,
        );
        return 'failed' as const;
      },
    );
    try {
      const outcome = await Promise.race([seed, timeout]);
      if (outcome === 'timeout') {
        // The row is inserted only after the content lands, so a write that
        // finishes late still yields a whole sample and one that never does
        // yields none, never an empty one.
        this.logger.warn(
          `welcome sample seed for workspace ${workspaceId} timed out after ` +
            `${SAMPLE_SEED_TIMEOUT_MS} ms`,
        );
      }
      return outcome === 'done';
    } finally {
      clearTimeout(timer);
    }
  }

  private async seedWelcomeUnbounded(workspaceId: string): Promise<void> {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { slug: true },
    });
    if (!workspace) return;

    const existing = await this.prisma.document.findFirst({
      where: { workspaceId, sampleKey: SAMPLE_WELCOME_KEY },
      select: { id: true },
    });
    if (existing) return; // Already seeded.

    // Content first, row second. The row is what makes the note visible (and
    // what the unique index uses to stop a re-seed), so it must only exist
    // once its content has landed. Written the other way round, a Yorkie
    // write that hangs past the timeout — or fails after the content synced
    // — leaves either an empty "Sample" note nothing ever re-seeds, or a
    // rollback that deletes content that did land. A Yorkie document with no
    // row is invisible and harmless.
    const documentId = randomUUID();
    const content = welcomeNoteMarkdown({ workspaceSlug: workspace.slug });
    await this.yorkie.withDocument<void, NoteYorkieRoot>(
      documentId,
      (doc) => {
        doc.update((root) => {
          writeNoteRoot(root, { content });
        });
      },
      { docKeyPrefix: YORKIE_DOC_KEY_PREFIXES.note },
    );

    try {
      await this.prisma.document.create({
        data: {
          id: documentId,
          title: WELCOME_NOTE_TITLE,
          type: 'note',
          workspaceId,
          // Nobody wrote it: owners manage it through the owner branch of
          // `isDocumentManager`, and it never counts as "created a document".
          authorID: null,
          sampleKey: SAMPLE_WELCOME_KEY,
        },
        select: { id: true },
      });
    } catch (error) {
      // A concurrent seed won the race; its note is the sample.
      if (isUniqueConflict(error)) return;
      throw error;
    }
  }
}
