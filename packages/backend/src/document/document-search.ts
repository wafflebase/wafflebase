import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { likePattern } from '../chat/chat-search';
import { DOCUMENT_TYPES, DocumentType } from './document.dto';
import { DocumentService, DocumentWithAuthor } from './document.service';

const SEARCH_DEFAULT_LIMIT = 50;
const SEARCH_MAX_LIMIT = 100;

/** `q` with `%`, `_` and `\` escaped, for `ILIKE … ESCAPE '\'`. */
function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * The forms of `q` a title may be stored in. Titles typed in the browser
 * are NFC, but a file uploaded from macOS keeps its NFD name, and `ILIKE`
 * compares code points: "회의" typed (NFC) never matches "회의" decomposed.
 * Matching both forms keeps the trigram index usable, which an expression
 * index on `normalize(title)` would also do at the cost of a raw-SQL index
 * Prisma cannot describe.
 */
export function queryForms(q: string): string[] {
  const nfc = q.normalize('NFC');
  const nfd = q.normalize('NFD');
  return nfc === nfd ? [nfc] : [nfc, nfd];
}

/**
 * The `types` query parameter as document types: a comma list, each one a
 * known type. Unknown names are a 400 rather than silently matching
 * nothing, so a client typo is visible.
 */
export function parseTypes(types: string | undefined): DocumentType[] {
  if (!types) return [];
  const list = [...new Set(types.split(','))];
  for (const t of list) {
    if (!(DOCUMENT_TYPES as readonly string[]).includes(t)) {
      throw new BadRequestException(`Unknown document type: ${t}`);
    }
  }
  return list as DocumentType[];
}

/**
 * Title search across a workspace (docs/design/document-search.md): a
 * case-insensitive substring over live documents' titles, optionally
 * narrowed to a folder and everything under it, and to some types.
 *
 * Ranked exact title, then prefix, then substring; within a tier, most
 * recently modified first. The `pg_trgm` GIN index on `Document.title`
 * serves the `ILIKE` (three characters and up; shorter queries scan the
 * workspace's rows, which `workspaceId` already bounds). `tsvector` is not
 * used for the reason chat search gives: the stock configurations do not
 * segment Korean.
 *
 * Any member may see every live document of the workspace, so the caller's
 * membership (checked by the controller) is the whole permission filter.
 */
@Injectable()
export class DocumentSearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: DocumentService,
  ) {}

  async search(
    workspaceId: string,
    query: { q: string; folderId?: string; types?: string; limit?: number },
  ): Promise<{ documents: DocumentWithAuthor[]; hasMore: boolean }> {
    const q = query.q.trim();
    if (q.length === 0) {
      throw new BadRequestException('Search for at least 1 character');
    }
    const types = parseTypes(query.types);
    const limit = Math.min(
      Math.max(query.limit ?? SEARCH_DEFAULT_LIMIT, 1),
      SEARCH_MAX_LIMIT,
    );
    const forms = queryForms(q);
    const anyOf = (pattern: (form: string) => string) =>
      Prisma.join(
        forms.map((f) => Prisma.sql`d.title ILIKE ${pattern(f)} ESCAPE '\\'`),
        ' OR ',
      );

    // The subtree is bounded to this workspace, so a folder id from another
    // workspace scopes to nothing rather than leaking its documents. UNION
    // (not UNION ALL) ends the walk even if a cycle ever slipped past the
    // move guard.
    const scope = query.folderId
      ? Prisma.sql`AND d."folderId" IN (
          WITH RECURSIVE subtree AS (
            SELECT f.id FROM "Folder" f
            WHERE f.id = ${query.folderId} AND f."workspaceId" = ${workspaceId}
            UNION
            SELECT c.id FROM "Folder" c JOIN subtree s ON c."parentId" = s.id
          )
          SELECT id FROM subtree)`
      : Prisma.empty;
    const typeFilter =
      types.length > 0
        ? Prisma.sql`AND d.type IN (${Prisma.join(types)})`
        : Prisma.empty;

    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT d.id
      FROM "Document" d
      WHERE d."workspaceId" = ${workspaceId}
        AND d."deletedAt" IS NULL
        AND (${anyOf(likePattern)})
        ${scope}
        ${typeFilter}
      ORDER BY
        CASE
          WHEN ${anyOf(escapeLike)} THEN 0
          WHEN ${anyOf((f) => `${escapeLike(f)}%`)} THEN 1
          ELSE 2
        END,
        d."updatedAt" DESC,
        d.id
      LIMIT ${limit + 1}`;
    const ids = rows.slice(0, limit).map((r) => r.id);
    if (ids.length === 0) return { documents: [], hasMore: false };

    // Bounded to the workspace again: a document moved to another workspace
    // between the two reads must not come back with it.
    const loaded = await this.documents.listDocumentsWithAuthor({
      where: { id: { in: ids }, workspaceId },
    });
    const byId = new Map(loaded.map((d) => [d.id, d]));
    // A row trashed or moved between the two reads drops out rather than
    // failing.
    const documents = ids.flatMap((id) => {
      const doc = byId.get(id);
      return doc ? [doc] : [];
    });
    return { documents, hasMore: rows.length > limit };
  }
}
