import 'reflect-metadata';
import type { PrismaService } from '../database/prisma.service';
import { MAX_AUDIT_EXPORT_ROWS } from './audit-log.dto';
import { AuditLogService } from './audit-log.service';

/** A log of `total` rows, of which a query gets the page it asks for. */
function serviceOver(total: number) {
  let served = 0;
  const findMany = jest.fn(
    ({ skip = 0, take }: { skip?: number; take: number }) => {
      const count = Math.max(0, Math.min(take, total - skip - served));
      if (!skip) served += count;
      return Promise.resolve(
        Array.from({ length: count }, () => ({
          id: 1,
          createdAt: new Date(0),
          action: 'document.trashed',
          metadata: null,
        })),
      );
    },
  );
  return new AuditLogService({
    auditLog: { findMany },
  } as unknown as PrismaService);
}

async function exportedRows(service: AuditLogService): Promise<number> {
  let lines = 0;
  for await (const chunk of service.exportCsv('ws', {})) {
    lines += chunk.split('\r\n').length - 1;
  }
  return lines - 1; // the header
}

describe('AuditLogService export', () => {
  it('holds a log of exactly the limit whole', async () => {
    const service = serviceOver(MAX_AUDIT_EXPORT_ROWS);
    expect(await service.exceedsExport('ws', {})).toBe(false);
    expect(await exportedRows(service)).toBe(MAX_AUDIT_EXPORT_ROWS);
  });

  it('stops at the limit, and says that rows are left out', async () => {
    const service = serviceOver(MAX_AUDIT_EXPORT_ROWS + 1);
    expect(await service.exceedsExport('ws', {})).toBe(true);
    expect(await exportedRows(service)).toBe(MAX_AUDIT_EXPORT_ROWS);
  });
});
