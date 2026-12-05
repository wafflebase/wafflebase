import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  DocumentSearchService,
  parseTypes,
  queryForms,
} from './document-search';

describe('queryForms', () => {
  it('returns one form for text with no decomposable characters', () => {
    expect(queryForms('budget')).toEqual(['budget']);
  });

  it('returns NFC and NFD forms for Hangul', () => {
    const [nfc, nfd] = queryForms('회의록');
    expect(nfc).toBe('회의록'.normalize('NFC'));
    expect(nfd).toBe('회의록'.normalize('NFD'));
    expect(nfc).not.toBe(nfd);
  });

  it('normalizes a decomposed query to NFC first', () => {
    expect(queryForms('회의'.normalize('NFD'))[0]).toBe(
      '회의'.normalize('NFC'),
    );
  });
});

describe('parseTypes', () => {
  it('returns no types for an absent parameter', () => {
    expect(parseTypes(undefined)).toEqual([]);
  });

  it('splits and de-duplicates a comma list', () => {
    expect(parseTypes('doc,sheet,doc')).toEqual(['doc', 'sheet']);
  });

  it('rejects an unknown type', () => {
    expect(() => parseTypes('doc,spreadsheet')).toThrow(BadRequestException);
  });
});

describe('DocumentSearchService', () => {
  function setup(ids: string[]) {
    const queryRaw = jest.fn(() => Promise.resolve(ids.map((id) => ({ id }))));
    const listDocumentsWithAuthor = jest.fn(
      ({ where }: { where: { id: { in: string[] } } }) =>
        // Return in a different order than asked, as Postgres may.
        Promise.resolve(
          [...where.id.in].reverse().map((id) => ({ id, title: id })),
        ),
    );
    const service = new DocumentSearchService(
      { $queryRaw: queryRaw } as never,
      { listDocumentsWithAuthor } as never,
    );
    const sqlOf = () => {
      const [strings, ...values] = queryRaw.mock.calls[0] as unknown as [
        TemplateStringsArray,
        ...unknown[],
      ];
      const sql = Prisma.sql(strings, ...values);
      return { text: sql.sql, values: sql.values };
    };
    return { service, queryRaw, listDocumentsWithAuthor, sqlOf };
  }

  it('rejects a blank query', async () => {
    const { service } = setup([]);
    await expect(service.search('w1', { q: '   ' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('keeps the ranked order of the id query', async () => {
    const { service, listDocumentsWithAuthor } = setup(['a', 'b', 'c']);
    const { documents, hasMore } = await service.search('w1', { q: 'x' });
    expect(documents.map((d) => d.id)).toEqual(['a', 'b', 'c']);
    expect(hasMore).toBe(false);
    // The reload is bounded to the workspace too, so a document moved
    // away between the reads is not returned.
    expect(listDocumentsWithAuthor).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b', 'c'] }, workspaceId: 'w1' },
    });
  });

  it('reports hasMore and trims the extra row', async () => {
    const { service, sqlOf } = setup(['a', 'b', 'c']);
    const { documents, hasMore } = await service.search('w1', {
      q: 'x',
      limit: 2,
    });
    expect(documents.map((d) => d.id)).toEqual(['a', 'b']);
    expect(hasMore).toBe(true);
    expect(sqlOf().values).toContain(3);
  });

  it('scopes to the workspace and live documents, escaping wildcards', async () => {
    const { service, sqlOf } = setup([]);
    await service.search('w1', { q: '100%_' });
    const { text, values } = sqlOf();
    expect(text).toContain('"deletedAt" IS NULL');
    expect(values).toContain('w1');
    expect(values).toContain('%100\\%\\_%');
    expect(values).toContain('100\\%\\_');
    expect(values).toContain('100\\%\\_%');
  });

  it('matches both NFC and NFD forms of a Hangul query', async () => {
    const { service, sqlOf } = setup([]);
    await service.search('w1', { q: '회의' });
    const { values } = sqlOf();
    expect(values).toContain(`%${'회의'.normalize('NFC')}%`);
    expect(values).toContain(`%${'회의'.normalize('NFD')}%`);
  });

  it('adds the folder subtree and type filters only when asked', async () => {
    const plain = setup([]);
    await plain.service.search('w1', { q: 'x' });
    expect(plain.sqlOf().text).not.toContain('RECURSIVE');
    expect(plain.sqlOf().text).not.toContain('d.type IN');

    const scoped = setup([]);
    await scoped.service.search('w1', {
      q: 'x',
      folderId: 'f1',
      types: 'doc,sheet',
    });
    const { text, values } = scoped.sqlOf();
    expect(text).toContain('WITH RECURSIVE subtree');
    expect(text).toContain('d.type IN');
    expect(values).toEqual(expect.arrayContaining(['f1', 'doc', 'sheet']));
  });

  it('skips the row load when nothing matched', async () => {
    const { service, listDocumentsWithAuthor } = setup([]);
    await expect(service.search('w1', { q: 'x' })).resolves.toEqual({
      documents: [],
      hasMore: false,
    });
    expect(listDocumentsWithAuthor).not.toHaveBeenCalled();
  });
});
