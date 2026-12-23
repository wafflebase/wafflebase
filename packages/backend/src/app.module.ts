import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { SentryModule } from '@sentry/nestjs/setup';
import { SentryServerErrorFilter } from './sentry-exception.filter';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AuthModule } from './auth/auth.module';
import { DocumentModule } from './document/document.module';
import { ShareLinkModule } from './share-link/share-link.module';
import { DataSourceModule } from './datasource/datasource.module';
import { BigQueryModule } from './bigquery/bigquery.module';
import { WorkspaceModule } from './workspace/workspace.module';
import { ApiKeyModule } from './api-key/api-key.module';
import { YorkieModule } from './yorkie/yorkie.module';
import { ApiV1Module } from './api/v1/api-v1.module';
import { ImageModule } from './image/image.module';
import { FileModule } from './file/file.module';
import { HealthModule } from './health/health.module';
import { UserDocStylesModule } from './user-doc-styles/user-doc-styles.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { FolderModule } from './folder/folder.module';
import { MiroModule } from './miro/miro.module';
import { NotificationModule } from './notification/notification.module';
import { logSafeUrl } from './logging/log-safe-url';
import { LakehouseModule } from './lakehouse/lakehouse.module';
import { TemplateModule } from './template/template.module';
import { DemoResetModule } from './demo-reset/demo-reset.module';
import { ChatModule } from './chat/chat.module';
import { WebhookModule } from './webhook/webhook.module';
import { BotModule } from './bot/bot.module';
import { ModerationModule } from './moderation/moderation.module';
import { AdminModule } from './admin/admin.module';
import { ShareModule } from './share/share.module';
import { OAuthModule } from './oauth/oauth.module';
import { McpModule } from './mcp/mcp.module';
import { DomainVerificationModule } from './domain-verification/domain-verification.module';
import { FormModule } from './form/form.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? 'info',
        autoLogging:
          process.env.NODE_ENV === 'test'
            ? false
            : {
                // Liveness / readiness probes fire every few seconds and
                // are not interesting at info level — skip to keep the
                // signal-to-noise ratio sane.
                ignore: (req) =>
                  req.url === '/health' || req.url === '/health/ready',
              },
        // Default access log → debug (silent at info). Every mutation
        // (POST/PUT/PATCH/DELETE) gets info so the audit trail covers
        // doc create, import, share, invite, api-key, datasource, etc.
        // Three paths stay at debug because they're high-volume and not
        // individually audit-worthy: image and font upload/fetch, document preview
        // upload/fetch, and cell-level CRUD via CLI. 5xx pages on-call, 4xx
        // warns.
        customLogLevel: (req, res, err) => {
          if (err || res.statusCode >= 500) return 'error';
          if (res.statusCode >= 400) return 'warn';
          const isHighVolumePath =
            /\/(?:images|fonts)(?:\/|$)/.test(req.url ?? '') ||
            /\/thumbnail(?:\?|$)/.test(req.url ?? '') ||
            /\/cells(?:\/|$)/.test(req.url ?? '');
          if (isHighVolumePath) return 'debug';
          const isMutation =
            req.method !== 'GET' &&
            req.method !== 'HEAD' &&
            req.method !== 'OPTIONS';
          return isMutation ? 'info' : 'debug';
        },
        // Slim request/response shape: pino-http's default serializer
        // dumps every header (sec-ch-ua-*, accept-encoding, if-none-match,
        // etc.) and inflates each log line. Keep only what's useful for
        // an access log; full headers stay reachable via debug if needed.
        serializers: {
          req: (req) => ({
            id: req.id,
            method: req.method,
            url: logSafeUrl(req.url),
            remoteAddress: req.remoteAddress,
            userAgent: req.headers?.['user-agent'],
          }),
          res: (res) => ({
            statusCode: res.statusCode,
          }),
        },
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'res.headers["set-cookie"]',
          ],
          censor: '[redacted]',
        },
        transport:
          process.env.NODE_ENV === 'production'
            ? undefined
            : {
                target: 'pino-pretty',
                options: { singleLine: true, translateTime: 'SYS:HH:MM:ss' },
              },
      },
    }),
    ThrottlerModule.forRoot({
      // Single bucket: named throttlers stack across every route, so a
      // second strict bucket would cap all routes at the lowest limit.
      // Auth routes tighten per-route via @Throttle; image routes raise
      // the ceiling to absorb doc-open upload/fetch bursts.
      throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
      skipIf: () => process.env.NODE_ENV === 'test',
    }),
    AuthModule,
    DocumentModule,
    ShareLinkModule,
    DataSourceModule,
    BigQueryModule,
    WorkspaceModule,
    ApiKeyModule,
    YorkieModule,
    ApiV1Module,
    ImageModule,
    FileModule,
    HealthModule,
    UserDocStylesModule,
    AnalyticsModule,
    FolderModule,
    MiroModule,
    NotificationModule,
    LakehouseModule,
    TemplateModule,
    DemoResetModule,
    ChatModule,
    WebhookModule,
    BotModule,
    ModerationModule,
    AdminModule,
    ShareModule,
    OAuthModule,
    McpModule,
    DomainVerificationModule,
    FormModule,
    // Wires the SDK that `instrument.ts` already initialized into Nest's
    // lifecycle, so spans carry the handler that produced them. A no-op when
    // no `SENTRY_DSN` was configured — `Sentry.init` was never called, and the
    // module has nothing to attach to.
    SentryModule.forRoot(),
  ],
  controllers: [],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      // This backend had no global exception filter, so nothing is displaced.
      // Reports and then delegates to Nest's default handling.
      //
      // NOT the stock `SentryGlobalFilter`: its "is this expected?" check
      // ignores the status code and so drops every `HttpException`, 5xx
      // included — which would have hidden exactly the failures this is for.
      // See `sentry-exception.filter.ts`.
      provide: APP_FILTER,
      useClass: SentryServerErrorFilter,
    },
  ],
})
export class AppModule {}
