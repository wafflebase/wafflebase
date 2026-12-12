import { ConfigService } from '@nestjs/config';
import {
  boundSummaryKeys,
  MAX_SUMMARY_KEYS,
  parseTimestamp,
  projectSummary,
  YorkieAdminService,
} from './yorkie-admin.service';

describe('projectSummary', () => {
  it('reads the last-modified time from camelCase `updatedAt`', () => {
    // Yorkie's connect-go protojson response marshals fields as camelCase.
    // Regression guard: reading snake_case here silently loses the value.
    const summary = projectSummary({
      key: 'doc-1',
      updatedAt: '2024-03-04T05:06:07.000Z',
    });
    expect(summary.updatedAt).toBe('2024-03-04T05:06:07.000Z');
  });

  it('falls back to snake_case `updated_at` when present', () => {
    const summary = projectSummary({
      key: 'doc-1',
      updated_at: '2024-03-04T05:06:07.000Z',
    });
    expect(summary.updatedAt).toBe('2024-03-04T05:06:07.000Z');
  });

  it('leaves updatedAt undefined when the document has no timestamp', () => {
    expect(projectSummary({ key: 'doc-1' }).updatedAt).toBeUndefined();
  });

  it('projects the currently-editing users from presences', () => {
    const summary = projectSummary({
      key: 'doc-1',
      presences: {
        c1: { data: { username: '"alice"', email: '"a@x.io"' } },
      },
    });
    expect(summary.editors).toEqual([
      { username: 'alice', email: 'a@x.io', photo: undefined },
    ]);
  });
});

describe('parseTimestamp', () => {
  it('normalizes an RFC3339 timestamp to an ISO string', () => {
    expect(parseTimestamp('2024-01-02T03:04:05.678Z')).toBe(
      '2024-01-02T03:04:05.678Z',
    );
  });

  it('normalizes a non-UTC offset to UTC ISO', () => {
    expect(parseTimestamp('2024-01-02T12:00:00+09:00')).toBe(
      '2024-01-02T03:00:00.000Z',
    );
  });

  it('returns undefined for missing or empty values', () => {
    expect(parseTimestamp(undefined)).toBeUndefined();
    expect(parseTimestamp('')).toBeUndefined();
  });

  it('returns undefined for epoch-zero (Yorkie "unset") timestamps', () => {
    expect(parseTimestamp('1970-01-01T00:00:00Z')).toBeUndefined();
  });

  it('returns undefined for unparseable values', () => {
    expect(parseTimestamp('not-a-date')).toBeUndefined();
  });
});

describe('boundSummaryKeys', () => {
  it('drops keys of document types nothing attaches', () => {
    expect(
      boundSummaryKeys(['image-a', 'doc-b', 'file-c', 'pdf-d', 'bogus-e']),
    ).toEqual(['doc-b', 'pdf-d']);
  });

  it('keeps only the first MAX_SUMMARY_KEYS keys, in caller order', () => {
    const keys = Array.from(
      { length: MAX_SUMMARY_KEYS + 10 },
      (_, i) => `sheet-${i}`,
    );
    expect(boundSummaryKeys(keys)).toEqual(keys.slice(0, MAX_SUMMARY_KEYS));
  });

  it('applies the cap after filtering, so skipped keys do not use it up', () => {
    const keys = [
      ...Array.from({ length: 5 }, (_, i) => `image-${i}`),
      ...Array.from({ length: MAX_SUMMARY_KEYS }, (_, i) => `doc-${i}`),
    ];
    expect(boundSummaryKeys(keys)).toHaveLength(MAX_SUMMARY_KEYS);
    expect(boundSummaryKeys(keys)[0]).toBe('doc-0');
  });
});

describe('YorkieAdminService.getSummaries request bound', () => {
  const makeService = () => {
    const config = {
      get: (name: string) =>
        name === 'YORKIE_SECRET_KEY' ? 'secret' : undefined,
    } as unknown as ConfigService;
    const service = new YorkieAdminService(config);
    const request = jest
      .spyOn(
        service as unknown as {
          requestGetDocuments: (
            keys: ReadonlyArray<string>,
          ) => Promise<unknown>;
        },
        'requestGetDocuments',
      )
      .mockResolvedValue({ documents: [] });
    return { service, request };
  };

  it('never sends keys of non-attachable document types', async () => {
    const { service, request } = makeService();
    await service.getEditors(['image-a', 'sheet-b', 'file-c', 'board-d']);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(['sheet-b', 'board-d']);
  });

  it('sends one request with only the first MAX_SUMMARY_KEYS keys', async () => {
    const { service, request } = makeService();
    const keys = Array.from({ length: 330 }, (_, i) => `doc-${i}`);
    await service.getSummaries(keys);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(keys.slice(0, MAX_SUMMARY_KEYS));
  });

  it('still maps the Yorkie response for the keys it sent', async () => {
    const { service, request } = makeService();
    request.mockResolvedValueOnce({
      documents: [
        {
          key: 'sheet-b',
          presences: { c1: { data: { username: '"alice"' } } },
          updatedAt: '2026-12-12T00:00:00Z',
        },
      ],
    });
    const summaries = await service.getSummaries(['image-a', 'sheet-b']);
    expect(request).toHaveBeenCalledWith(['sheet-b']);
    expect(summaries.get('sheet-b')).toEqual({
      editors: [{ username: 'alice', photo: undefined, email: undefined }],
      updatedAt: '2026-12-12T00:00:00.000Z',
    });
    expect(summaries.size).toBe(1);
  });

  it('makes no request when nothing attachable is left', async () => {
    const { service, request } = makeService();
    const result = await service.getEditors(['image-a', 'file-b']);
    expect(request).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
  });
});
