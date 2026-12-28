import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ChatModule } from '../chat/chat.module';
import { PrismaService } from '../database/prisma.service';
import { DocumentService } from '../document/document.service';
import { FileModule } from '../file/file.module';
import { FolderModule } from '../folder/folder.module';
import { WebhookEventModule } from '../webhook/webhook-event.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { ShareController } from './share.controller';
import { ShareTokenController } from './share-token.controller';
import { ShareTokenGuard } from './share-token.guard';
import { ShareTokenService } from './share-token.service';
import { ShareService } from './share.service';

/**
 * The iOS share extension's backend (docs/design/ios-share-extension.md):
 * its token, minted from a cookie session, and the `/share` routes that
 * token alone opens. Provides its own `DocumentService`, as `ApiV1Module`
 * does, with `WebhookEventModule` so its creates emit `document.created`.
 */
@Module({
  imports: [
    AuditModule,
    ChatModule,
    FileModule,
    FolderModule,
    WebhookEventModule,
    WorkspaceModule,
  ],
  controllers: [ShareTokenController, ShareController],
  providers: [
    DocumentService,
    PrismaService,
    ShareService,
    ShareTokenGuard,
    ShareTokenService,
  ],
})
export class ShareModule {}
