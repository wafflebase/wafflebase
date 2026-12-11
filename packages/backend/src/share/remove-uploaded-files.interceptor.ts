import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Request } from 'express';
import { unlink } from 'fs/promises';
import { Observable, finalize } from 'rxjs';

/**
 * Deletes the files a disk-storage multer interceptor spooled for this
 * request once the request is over, whatever its outcome — the handler's
 * answer, its error, or a body the validation pipe refused before the
 * handler ran (pipes run inside `next.handle()`). List it after the
 * `FilesInterceptor` so it sees `req.files`. Multer itself removes what it
 * wrote when parsing fails.
 */
@Injectable()
export class RemoveUploadedFilesInterceptor implements NestInterceptor {
  private readonly logger = new Logger(RemoveUploadedFilesInterceptor.name);

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    return next.handle().pipe(finalize(() => void this.remove(req)));
  }

  private async remove(req: Request): Promise<void> {
    const files = Array.isArray(req.files)
      ? req.files
      : Object.values(req.files ?? {}).flat();
    await Promise.all(
      files
        .filter((f) => f.path)
        .map((f) =>
          unlink(f.path).catch((err: NodeJS.ErrnoException) => {
            if (err.code === 'ENOENT') return;
            this.logger.warn(`Failed to remove ${f.path}: ${err.message}`);
          }),
        ),
    );
  }
}
