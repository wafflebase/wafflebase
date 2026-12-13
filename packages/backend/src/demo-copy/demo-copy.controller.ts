import {
  Body,
  Controller,
  NotFoundException,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { Document as DocumentModel } from '@prisma/client';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { AuthenticatedRequest } from 'src/auth/auth.types';
import { UserThrottlerGuard } from 'src/notification/user-throttler.guard';
import { DocumentCopyService } from 'src/document/document-copy.service';
import {
  type WithThumbnail,
  withThumbnail,
} from 'src/document/document-thumbnail';
import { ShareLinkService } from 'src/share-link/share-link.service';
import { WorkspaceService } from 'src/workspace/workspace.service';
import { DemoCopyDto } from './demo-copy.dto';
import { demoCopyTokens } from './demo-copy-tokens';

/**
 * "Copy to my workspace" on the homepage's live demo
 * (docs/design/onboarding.md §5).
 */
@Controller()
export class DemoCopyController {
  constructor(
    private readonly config: ConfigService,
    private readonly workspaceService: WorkspaceService,
    private readonly shareLinkService: ShareLinkService,
    private readonly documentCopyService: DocumentCopyService,
  ) {}

  /**
   * Copy a demo document into a workspace the caller belongs to.
   *
   * Throttled per user like `POST /templates/:id/use`, and for the same
   * reason: each call is a Yorkie read, a write, and any image re-hosting.
   * The allow-list and membership checks run first, so a refused caller costs
   * no share-link lookup and no Yorkie read.
   */
  @Post('demo/copy')
  @UseGuards(JwtAuthGuard, UserThrottlerGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async copy(
    @Req() req: AuthenticatedRequest,
    @Body() dto: DemoCopyDto,
  ): Promise<WithThumbnail<DocumentModel>> {
    const userId = Number(req.user.id);
    const allowed = demoCopyTokens((key) => this.config.get<string>(key));
    if (!allowed.has(dto.token)) {
      throw new NotFoundException('Demo not found');
    }

    // `assertMember` resolves a slug, so its `workspaceId` — not the body's —
    // is the canonical destination.
    const member = await this.workspaceService.assertMember(
      dto.workspaceId,
      userId,
    );

    // Live-only: a trashed or expired demo link is refused here, exactly as
    // the share page refuses it.
    const link = await this.shareLinkService.findByToken(dto.token);

    // Cross-workspace copy: re-hosts images and rolls itself back on failure.
    // The copy carries the demo's preview, so its row has blob ids to hide.
    return withThumbnail(
      await this.documentCopyService.copy(link.document, userId, {
        workspaceId: member.workspaceId,
        folderId: null,
        title: link.document.title,
      }),
    );
  }
}
