import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ApiKeyModule } from '../api-key/api-key.module';
import { ApiKeyAuthGuard } from '../api-key/api-key-auth.guard';
import { CombinedAuthGuard } from '../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from '../api/v1/workspace-scope.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { PrismaService } from '../database/prisma.service';
import { DocumentService } from '../document/document.service';
import { NotificationModule } from '../notification/notification.module';
import { WebhookEventModule } from '../webhook/webhook-event.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { FormController } from './form.controller';
import { FormMaterializerService } from './form-materializer.service';
import { FormService } from './form.service';
import { FormSubmitService } from './form-submit.service';
import { PublicFormController } from './public-form.controller';

/**
 * Forms (docs/design/forms/forms.md): author routes, respondent routes, and
 * the materializer that drains the submission inbox into linked sheets.
 * `YorkieService` comes from the global `YorkieModule`.
 */
@Module({
  imports: [
    AuditModule,
    WorkspaceModule,
    ApiKeyModule,
    // `form_response` notifications for forms with `settings.notify`.
    NotificationModule,
    // `DocumentService` (provided here, as `ApiV1Module` does) emits
    // `document.created` for the response sheet `link` creates.
    WebhookEventModule,
  ],
  controllers: [FormController, PublicFormController],
  providers: [
    FormService,
    FormSubmitService,
    FormMaterializerService,
    DocumentService,
    PrismaService,
    WorkspaceScopeGuard,
    JwtAuthGuard,
    OptionalJwtAuthGuard,
    ApiKeyAuthGuard,
    CombinedAuthGuard,
  ],
})
export class FormModule {}
