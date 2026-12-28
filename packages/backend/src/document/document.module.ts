import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DocumentController } from './document.controller';
import { DocumentFileController } from './document-file.controller';
import { YorkieEventController } from './yorkie-event.controller';
import { YorkieAuthController } from './yorkie-auth.controller';
import { YorkieSignatureGuard } from './yorkie-signature.guard';
import { DocumentService } from './document.service';
import { DocumentCopyService } from './document-copy.service';
import { DocumentSearchService } from './document-search';
import { PrismaService } from 'src/database/prisma.service';
import { AuthModule } from '../auth/auth.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { FileModule } from '../file/file.module';
import { ShareLinkModule } from '../share-link/share-link.module';
import { FolderModule } from '../folder/folder.module';
import { ImageModule } from '../image/image.module';
import { TemplateSyncModule } from '../template/template-sync.module';
import { WebhookEventModule } from '../webhook/webhook-event.module';
import { NotificationModule } from '../notification/notification.module';
import { UserModule } from '../user/user.module';
import { DemoCopyController } from '../demo-copy/demo-copy.controller';

@Module({
  imports: [
    AuditModule,
    AuthModule,
    WorkspaceModule,
    FileModule,
    ShareLinkModule,
    FolderModule,
    // A copy that crosses a workspace boundary re-hosts the source's
    // workspace-scoped images (docs/design/template-gallery.md).
    ImageModule,
    // The Yorkie edit webhook returns an approved public listing to review.
    // A dedicated module rather than `TemplateModule`, which imports this one.
    TemplateSyncModule,
    // Lifecycle and content events (docs/design/webhooks.md).
    WebhookEventModule,
    // Comment events Yorkie delivers as `DocumentChangeEvent`
    // (docs/design/notifications.md). Imports only `PushModule`, so no cycle.
    NotificationModule,
    // The Yorkie auth webhook refuses a suspended account.
    UserModule,
  ],
  controllers: [
    DocumentController,
    DocumentFileController,
    YorkieEventController,
    YorkieAuthController,
    // "Copy to my workspace" on the homepage demo: a share-link read plus
    // this module's copy engine (docs/design/onboarding.md).
    DemoCopyController,
  ],
  providers: [
    DocumentService,
    DocumentCopyService,
    DocumentSearchService,
    PrismaService,
    YorkieSignatureGuard,
  ],
  // The template gallery's "use this template" is this same copy engine with a
  // destination (docs/design/template-gallery.md).
  exports: [DocumentCopyService],
})
export class DocumentModule {}
