import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Document } from '@prisma/client';
import { readFile } from 'fs/promises';
import { documentRoute } from '@wafflebase/core/document-link';
import { PrismaService } from '../database/prisma.service';
import { ChatChannelService } from '../chat/chat-channel.service';
import { ChatMessageService } from '../chat/chat-message.service';
import { frontendOrigin } from '../chat/chat-document-refs';
import { ChatDisabledException } from '../chat/chat-enabled';
import { MAX_BODY_LENGTH } from '../chat/chat.dto';
import { ChannelKind, ChannelSummary } from '../chat/chat.types';
import {
  blobDocumentTitle,
  createBlobDocument,
} from '../document/blob-document';
import { DocumentService } from '../document/document.service';
import { FileService, uploadSizeError } from '../file/file.service';
import { FolderService } from '../folder/folder.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { ShareUploadDto } from './share.dto';
import type { ShareUser } from './share-token.guard';
import { withSniffedImageType } from './shared-image-type';

/** At most this many files per share: one message's card limit. */
export const MAX_SHARE_FILES = 10;

/** A document id's length: Prisma's `uuid()`. */
const DOCUMENT_ID_LENGTH = 36;

export interface ShareMe {
  user: { id: number; name: string; email: string };
  workspaces: { id: string; name: string }[];
}

export interface ShareChannel {
  id: string;
  kind: ChannelKind;
  name: string;
  lastMessageAt: string | null;
}

export interface ShareFolder {
  id: string;
  name: string;
  parentId: string | null;
}

export interface SharedDocument {
  id: string;
  type: string;
  title: string;
  url: string;
}

export interface ShareResult {
  documents: SharedDocument[];
  message?: { id: string; channelId: string };
}

/**
 * What the iOS share extension can do (docs/design/ios-share-extension.md
 * § API), built from the services the web app's own routes use: workspace
 * membership and channel access are chat's (`assertWorkspaceMember`,
 * `resolve`), so a workspace or channel the user cannot read is the same 404
 * here as in chat; a file becomes a document through `createBlobDocument`,
 * like `POST /files` + document create; and a message is
 * `ChatMessageService.post`, `clientId` idempotency included.
 */
@Injectable()
export class ShareService {
  private readonly logger = new Logger(ShareService.name);
  private readonly origin: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaces: WorkspaceService,
    private readonly channels: ChatChannelService,
    private readonly messages: ChatMessageService,
    private readonly folders: FolderService,
    private readonly files: FileService,
    private readonly documents: DocumentService,
    config: ConfigService,
  ) {
    this.origin = frontendOrigin(config.get<string>('FRONTEND_URL'));
  }

  async me(user: ShareUser): Promise<ShareMe> {
    const workspaces = await this.workspaces.findAllByUser(user.id);
    return {
      user: { id: user.id, name: user.username, email: user.email },
      workspaces: workspaces
        .map((w) => ({ id: w.id, name: w.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /**
   * The channels and DMs the user is in and can still post to, most recent
   * first. Public channels they have not joined are left out: the share
   * sheet offers the user's own conversations, not a directory.
   *
   * Empty, not refused, while the workspace has chat off: the share sheet
   * loads channels and folders together, and saving to a folder must still
   * work there.
   */
  async channelsOf(
    userId: number,
    workspaceIdOrSlug: string,
  ): Promise<ShareChannel[]> {
    const rows = await this.channels
      .list(userId, workspaceIdOrSlug)
      .catch((err: unknown): ChannelSummary[] => {
        if (err instanceof ChatDisabledException) return [];
        throw err;
      });
    return rows
      .filter((c) => c.isMember && !c.archived)
      .sort(
        (a, b) =>
          (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '') ||
          (a.name ?? '').localeCompare(b.name ?? ''),
      )
      .map((c) => ({
        id: c.id,
        kind: c.kind,
        name: c.kind === 'dm' ? dmName(c.members, userId) : (c.name ?? ''),
        lastMessageAt: c.lastMessageAt,
      }));
  }

  async foldersOf(
    userId: number,
    workspaceIdOrSlug: string,
  ): Promise<ShareFolder[]> {
    const { workspaceId } = await this.channels.assertWorkspaceMember(
      userId,
      workspaceIdOrSlug,
    );
    const folders = await this.folders.listByWorkspace(workspaceId);
    return folders.map((f) => ({
      id: f.id,
      name: f.name,
      parentId: f.parentId,
    }));
  }

  /**
   * Stores each file as a document and, for a channel, posts one message:
   * `text`, then each document's URL on its own line, which the server
   * turns into cards as it does a link pasted in the composer.
   *
   * Everything that can refuse the request up front is checked before the
   * first upload — membership, the folder, the channel, `post`'s own
   * archive and DM-block check, each file's size and the message length.
   * What still fails later (a store part-way, or `post` itself) removes the
   * documents this request made before the error goes out, so a refusal
   * leaves nothing behind. A retry carrying a `clientId` that already landed
   * answers the earlier message without storing the files again.
   */
  async upload(
    userId: number,
    workspaceIdOrSlug: string,
    shared: Express.Multer.File[],
    dto: ShareUploadDto,
  ): Promise<ShareResult> {
    const { workspaceId } = await this.channels.assertWorkspaceMember(
      userId,
      workspaceIdOrSlug,
    );
    if (shared.length > MAX_SHARE_FILES) {
      throw new BadRequestException(
        `Share at most ${MAX_SHARE_FILES} files at once`,
      );
    }
    // Before the size check, so an image named by its bytes gets the image
    // cap and lands as an image document.
    const files = await Promise.all(shared.map(withSniffedImageType));
    for (const file of files) {
      const tooLarge = uploadSizeError(
        file.size,
        file.mimetype ?? '',
        file.originalname,
      );
      if (tooLarge) throw new BadRequestException(tooLarge);
    }
    const text = dto.text?.trim() ?? '';

    if (dto.target === 'folder') {
      if (text) {
        throw new BadRequestException('A message is for a channel share');
      }
      if (files.length === 0) {
        throw new BadRequestException('Choose at least one file to save');
      }
      if (dto.folderId) {
        await this.folders.assertSameWorkspace(dto.folderId, workspaceId);
      }
      const docs = await this.store(userId, workspaceId, files, dto.folderId);
      return { documents: docs.map((d) => this.shared(d)) };
    }

    if (!dto.channelId) {
      throw new BadRequestException('channelId is required for a channel');
    }
    if (dto.folderId) {
      // The composer's files go to the workspace root (`share-file.ts`).
      throw new BadRequestException('A channel share goes to no folder');
    }
    if (files.length === 0 && !text) {
      throw new BadRequestException('Share some text or at least one file');
    }
    const { channel, ctx } = await this.channels.resolve(
      userId,
      dto.channelId,
      workspaceId,
    );
    if (dto.clientId) {
      const earlier = await this.replay(userId, channel.id, dto.clientId);
      if (earlier) return earlier;
    }
    await this.messages.assertCanPost(userId, channel, ctx);
    const urlLength = this.documentUrl({ id: '', type: 'file' }).length;
    const bodyLength =
      text.length +
      files.length * (urlLength + DOCUMENT_ID_LENGTH) +
      // The newlines between the parts.
      Math.max(0, files.length + (text ? 1 : 0) - 1);
    if (bodyLength > MAX_BODY_LENGTH) {
      throw new BadRequestException(
        `Message body must be at most ${MAX_BODY_LENGTH} characters`,
      );
    }

    const docs = await this.store(userId, workspaceId, files);
    const documents = docs.map((d) => this.shared(d));
    const body = [text, ...documents.map((d) => d.url)]
      .filter((part) => part !== '')
      .join('\n');
    // Always keyed, so a post that fails after its message committed (a
    // broadcast or push step past the insert) can be told from one that
    // stored nothing.
    const clientId = dto.clientId ?? randomUUID();
    let message: { id: string; channelId: string; body: string };
    try {
      message = await this.messages.post(userId, channel.id, {
        body,
        clientId,
      });
    } catch (err) {
      const committed = await this.replay(userId, channel.id, clientId).catch(
        () => null,
      );
      // The message exists and links these documents: keep them.
      if (committed) return committed;
      await this.discard(userId, docs);
      throw err;
    }
    const answer = { id: message.id, channelId: message.channelId };
    if (docs.length > 0 && !message.body.includes(docs[0].id)) {
      // A concurrent retry with the same `clientId` posted first and `post`
      // answered its message, so these documents are in no message. Answer
      // as a replay does, with that message's own documents.
      await this.discard(userId, docs);
      const earlier = await this.replay(userId, channel.id, clientId);
      return earlier ?? { documents: [], message: answer };
    }
    return { documents, message: answer };
  }

  /**
   * One at a time, in the order shared, so the message lists them as the
   * user picked them and a failure part-way stops the rest. All or nothing
   * from the caller's view: a failure removes the ones already stored. A
   * file the controller spooled to disk is read only when its turn comes,
   * so the request holds one file's bytes at a time.
   */
  private async store(
    userId: number,
    workspaceId: string,
    files: Express.Multer.File[],
    folderId?: string,
  ): Promise<Document[]> {
    const out: Document[] = [];
    try {
      for (const file of files) {
        const buffer = file.path ? await readFile(file.path) : file.buffer;
        out.push(
          await createBlobDocument(this.files, this.documents, {
            file: { ...file, buffer },
            title: blobDocumentTitle(undefined, file.originalname),
            workspaceId,
            userId,
            folderId,
          }),
        );
      }
    } catch (err) {
      await this.discard(userId, out);
      throw err;
    }
    return out;
  }

  /**
   * Best-effort removal of documents this request stored, by the app's own
   * permanent delete — trash, purge (each emitting its webhook event, as
   * the `document.created` already sent), then the blob. Never throws: the
   * caller is already failing with the error that matters, and a leftover
   * is logged.
   */
  private async discard(userId: number, docs: Document[]): Promise<void> {
    if (docs.length === 0) return;
    const ids = docs.map((d) => d.id);
    let purged: string[] = [];
    try {
      await this.documents.trashDocuments(ids, userId);
      purged = await this.documents.purgeTrashedDocuments(ids, userId);
    } catch (err) {
      this.logger.warn(
        `Failed to remove shared documents ${ids.join(', ')}: ${describe(err)}`,
      );
    }
    for (const doc of docs) {
      // The id is the one `FileService.upload` just gave this request.
      if (!doc.fileId || !purged.includes(doc.id)) continue;
      await this.files.delete(doc.fileId).catch((err: unknown) => {
        this.logger.warn(
          `Failed to delete blob ${doc.fileId}: ${describe(err)}`,
        );
      });
    }
  }

  private shared(doc: Document): SharedDocument {
    return {
      id: doc.id,
      type: doc.type,
      title: doc.title,
      url: this.documentUrl(doc),
    };
  }

  /**
   * The answer to a send that already landed under `clientId`, with the
   * documents its cards name; null when nothing did. A deleted one is the
   * same 409 `ChatMessageService.post` gives.
   */
  private async replay(
    userId: number,
    channelId: string,
    clientId: string,
  ): Promise<ShareResult | null> {
    const earlier = await this.prisma.chatMessage.findFirst({
      where: { channelId, authorId: userId, clientId },
      select: {
        id: true,
        channelId: true,
        deletedAt: true,
        refs: {
          select: {
            document: { select: { id: true, type: true, title: true } },
          },
        },
      },
    });
    if (!earlier) return null;
    if (earlier.deletedAt !== null) {
      throw new ConflictException(
        'That message was sent and has since been deleted',
      );
    }
    return {
      documents: earlier.refs.map(({ document: d }) => ({
        ...d,
        url: this.documentUrl(d),
      })),
      message: { id: earlier.id, channelId: earlier.channelId },
    };
  }

  /**
   * The link the composer would paste for `doc` (`buildDocumentUrl` in the
   * frontend's `document-link.ts`): absolute on the frontend's origin, which
   * `extractDocumentLinks` turns into a card. The router basename is not
   * known here, and the server accepts the link without it. With no
   * `FRONTEND_URL`, the root-relative path, which it also accepts.
   */
  private documentUrl(doc: { id: string; type: string }): string {
    return `${this.origin ?? ''}/${documentRoute(doc.type) ?? 's'}/${doc.id}`;
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * A DM is labelled by its members: everyone but the caller, or the caller
 * alone for a note-to-self DM.
 */
function dmName(
  members: { id: number; username: string }[],
  userId: number,
): string {
  const others = members.filter((m) => m.id !== userId);
  return (others.length > 0 ? others : members)
    .map((m) => m.username)
    .join(', ');
}
