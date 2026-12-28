import { AsyncLocalStorage } from 'node:async_hooks';
import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { apiWriterOf } from '../webhook/api-writer-context';

/** How the actor was signed in when they acted. */
export type AuditVia =
  | { via: 'session' }
  | { via: 'api_key'; apiKeyId: string }
  | { via: 'oauth'; clientId: string; clientName: string };

const storage = new AsyncLocalStorage<AuditVia>();

/** How the current request signed in; undefined in a job or a public route. */
export function currentAuditVia(): AuditVia | undefined {
  return storage.getStore();
}

export function runWithAuditVia<T>(via: AuditVia, fn: () => T): T {
  return storage.run(via, fn);
}

/** Reads the credential off what the auth guards put on `req.user`. */
export function auditViaOf(user: unknown): AuditVia | undefined {
  if (!user) return undefined;
  const writer = apiWriterOf(user);
  if (writer) {
    return 'apiKeyId' in writer
      ? { via: 'api_key', apiKeyId: writer.apiKeyId }
      : {
          via: 'oauth',
          clientId: writer.oauthClient.id,
          clientName: writer.oauthClient.name,
        };
  }
  // Neither a key we could not identify nor a share token is a session; say
  // nothing instead.
  const { isApiKey, isShareToken } = user as {
    isApiKey?: boolean;
    isShareToken?: boolean;
  };
  return isApiKey || isShareToken ? undefined : { via: 'session' };
}

/**
 * Carries the credential to `AuditService` in async context, so no service
 * has to pass it along and no new route can forget to. MCP needs nothing of
 * its own: its tools call `/api/v1` over loopback with the caller's token.
 */
@Injectable()
export class AuditContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const via = auditViaOf(
      context.switchToHttp().getRequest<{ user?: unknown }>()?.user,
    );
    if (!via) return next.handle();
    // As in `ApiWriterInterceptor`: the handler binds to the async context
    // in which `next.handle()` is called.
    return new Observable((subscriber) =>
      storage.run(via, () => next.handle().subscribe(subscriber)),
    );
  }
}
