import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module';
import { ApiV1DocumentsController } from './documents.controller';
import { ApiV1TabsController } from './tabs.controller';
import { ApiV1CellsController } from './cells.controller';
import { ApiV1WorksheetController } from './worksheet.controller';
import { ApiV1WorksheetRulesController } from './worksheet-rules.controller';
import { ApiV1WorksheetFilterPivotController } from './worksheet-filter-pivot.controller';
import { ApiV1WorksheetStylesController } from './worksheet-styles.controller';
import { ApiV1WorksheetDimensionsController } from './worksheet-dimensions.controller';
import { ApiV1WorksheetChartsController } from './worksheet-charts.controller';
import { ApiV1WorksheetStructureController } from './worksheet-structure.controller';
import { ApiV1DocsContentController } from './docs-content.controller';
import { ApiV1DocsEditController } from './docs-edit.controller';
import { ApiV1FieldsController } from './fields.controller';
import { ApiV1CommentsController } from './comments.controller';
import { ApiV1SlidesController } from './slides.controller';
import { ApiV1BoardController } from './board.controller';
import { ApiV1WorksheetImagesController } from './worksheet-images.controller';
import { ApiV1ImagesController } from './images.controller';
import { ApiV1FontsController } from './fonts.controller';
import { ApiV1ImageReadController } from './image-read.controller';
import { ApiV1ShareImageUploadController } from './image-share-upload.controller';
import { ApiV1FilesController } from './files.controller';
import { ApiV1MediaController } from './media.controller';
import { ApiV1FoldersController } from './folders.controller';
import { ApiV1AgentTasksController } from './agent-tasks.controller';
import { ApiV1SlidesElementsController } from './slides-elements.controller';
import { ApiV1ChatController } from './chat.controller';
import { ApiV1RevisionsController } from './revisions.controller';
import { ApiV1TemplatesController } from './templates.controller';
import { ApiV1PreviewController } from './preview.controller';
import { ApiV1DocsExportController } from './docs-export.controller';
import { DocsRenderModule } from '../../docs-render/docs-render.module';
// `templates` routes run the web gallery's `TemplateService`.
import { TemplateModule } from '../../template/template.module';
// `GET documents?q=` runs the web title search (documents.controller.ts).
import { DocumentSearchService } from '../../document/document-search';
// API-key chat posts go through the web's chat services (chat.controller.ts).
import { ChatModule } from '../../chat/chat.module';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { DocumentService } from '../../document/document.service';
import { PrismaService } from '../../database/prisma.service';
import { WorkspaceModule } from '../../workspace/workspace.module';
import { ApiKeyModule } from '../../api-key/api-key.module';
import { ImageModule } from '../../image/image.module';
import { FileModule } from '../../file/file.module';
import { FolderModule } from '../../folder/folder.module';
import { UserModule } from '../../user/user.module';
// Comment writes notify the same way the editor's do, through the same
// service — see `comments.controller.ts`.
import { NotificationModule } from '../../notification/notification.module';
// For `DocumentCopyService` — `POST /documents/:id/copy` runs the same engine
// the web "Make a copy" does rather than a second implementation of it.
import { DocumentModule } from '../../document/document.module';
import { ShareLinkModule } from '../../share-link/share-link.module';
import { WebhookEventModule } from '../../webhook/webhook-event.module';
// A bot's work queue (`agent/tasks/*`); see `agent-tasks.controller.ts`.
import { AgentModule } from '../../agent/agent.module';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../../auth/optional-jwt-auth.guard';
import { ApiKeyAuthGuard } from '../../api-key/api-key-auth.guard';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { OptionalCombinedAuthGuard } from '../../api-key/optional-combined-auth.guard';

@Module({
  imports: [
    AuditModule,
    WorkspaceModule,
    ApiKeyModule,
    ImageModule,
    FileModule,
    FolderModule,
    UserModule,
    NotificationModule,
    DocumentModule,
    ShareLinkModule,
    // This module provides its own `DocumentService`, which emits.
    WebhookEventModule,
    AgentModule,
    ChatModule,
    TemplateModule,
    DocsRenderModule,
  ],
  controllers: [
    ApiV1DocumentsController,
    ApiV1TabsController,
    ApiV1CellsController,
    ApiV1WorksheetController,
    ApiV1WorksheetRulesController,
    ApiV1WorksheetFilterPivotController,
    ApiV1WorksheetStylesController,
    ApiV1WorksheetDimensionsController,
    ApiV1WorksheetChartsController,
    ApiV1WorksheetStructureController,
    ApiV1WorksheetImagesController,
    ApiV1DocsContentController,
    ApiV1DocsEditController,
    ApiV1FieldsController,
    ApiV1CommentsController,
    ApiV1SlidesController,
    ApiV1BoardController,
    ApiV1ImagesController,
    ApiV1FontsController,
    ApiV1ImageReadController,
    ApiV1ShareImageUploadController,
    ApiV1FilesController,
    ApiV1MediaController,
    ApiV1FoldersController,
    ApiV1AgentTasksController,
    ApiV1SlidesElementsController,
    ApiV1ChatController,
    ApiV1RevisionsController,
    ApiV1TemplatesController,
    ApiV1PreviewController,
    ApiV1DocsExportController,
  ],
  providers: [
    DocumentService,
    DocumentSearchService,
    PrismaService,
    WorkspaceScopeGuard,
    JwtAuthGuard,
    OptionalJwtAuthGuard,
    ApiKeyAuthGuard,
    CombinedAuthGuard,
    OptionalCombinedAuthGuard,
  ],
})
export class ApiV1Module {}
