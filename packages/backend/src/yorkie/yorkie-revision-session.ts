import { randomUUID } from 'node:crypto';

/** A revision's metadata, without its snapshot. */
export type RevisionInfo = {
  id: string;
  label: string;
  description: string;
  createdAt: string;
};

/** The per-document revision calls {@link openRevisionSession} serves. */
export interface RevisionSession {
  /** Newest first. */
  listRevisions(page: {
    pageSize: number;
    offset: number;
  }): Promise<RevisionInfo[]>;
  /** Snapshot the document as it stands on the server. */
  createRevision(label: string, description?: string): Promise<RevisionInfo>;
  /** Replace the document's content with that of one of its revisions. */
  restoreRevision(revisionId: string): Promise<void>;
}

/** A failed Yorkie RPC. */
export class YorkieRpcError extends Error {
  constructor(
    method: string,
    /** Connect error code (`not_found`), or `http_<status>` from a proxy. */
    readonly code: string,
    message: string,
  ) {
    super(`Yorkie ${method} failed: [${code}] ${message}`);
    this.name = 'YorkieRpcError';
  }
}

export interface RevisionSessionOptions {
  rpcAddr: string;
  apiKey?: string;
  docKey: string;
  authTokenInjector?: () => Promise<string>;
}

/**
 * Attach to a document for its revision RPCs only, without building the
 * document in this process.
 *
 * Yorkie requires an attached client for those RPCs, but reads and writes the
 * content itself. The SDK's `attach` also applies the document it gets back,
 * on the event loop: each restore adds a rewrite of the whole document to the
 * change log, so for a document restored daily that grows to seconds in which
 * this backend answers nothing — Yorkie's own auth webhook included, which
 * then fails the restore. The SDK has no option to skip it, so this speaks the
 * same Connect JSON protocol directly and keeps only the document id.
 *
 * The caller must `close` the session, which detaches the document too.
 */
export async function openRevisionSession(
  options: RevisionSessionOptions,
): Promise<RevisionSession & { close(): Promise<void> }> {
  const { docKey, apiKey, authTokenInjector } = options;
  const baseUrl = options.rpcAddr.replace(/\/+$/, '');
  const clientKey = randomUUID();

  const call = async <T>(
    method: string,
    body: Record<string, unknown>,
    shardKey = docKey,
  ): Promise<T> => {
    const token = await authTokenInjector?.();
    const res = await fetch(`${baseUrl}/yorkie.v1.YorkieService/${method}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'connect-protocol-version': '1',
        // Routes to the node that owns the document, as the SDK does.
        'x-shard-key': `${apiKey ?? ''}/${shardKey}`,
        ...(apiKey && { 'x-api-key': apiKey }),
        ...(token && { authorization: token }),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const { code, message } = parseError(await res.text());
      throw new YorkieRpcError(
        method,
        code ?? `http_${res.status}`,
        message ?? res.statusText,
      );
    }
    return (await res.json()) as T;
  };

  const { clientId } = await call<{ clientId: string }>(
    'ActivateClient',
    { clientKey },
    clientKey,
  );
  // Synchronous, so the document is detached once this resolves.
  const close = async () => {
    await call('DeactivateClient', { clientId, synchronous: true }, clientKey);
  };

  let documentId: string;
  try {
    ({ documentId } = await call<{ documentId: string }>('AttachDocument', {
      clientId,
      changePack: {
        documentKey: docKey,
        checkpoint: { serverSeq: '0', clientSeq: 0 },
      },
      // This client edits nothing, so it must not hold garbage collection back.
      disableGc: true,
    }));
  } catch (err) {
    await close().catch(() => undefined);
    throw err;
  }

  return {
    async listRevisions({ pageSize, offset }) {
      const { revisions } = await call<{ revisions?: WireRevision[] }>(
        'ListRevisions',
        { clientId, documentId, pageSize, offset, isForward: false },
      );
      return (revisions ?? []).map(toRevisionInfo);
    },
    async createRevision(label, description = '') {
      const { revision } = await call<{ revision: WireRevision }>(
        'CreateRevision',
        { clientId, documentId, label, description },
      );
      return toRevisionInfo(revision);
    },
    async restoreRevision(revisionId) {
      await call('RestoreRevision', { clientId, documentId, revisionId });
    },
    close,
  };
}

/** Proto JSON omits empty strings. */
type WireRevision = Pick<RevisionInfo, 'id' | 'createdAt'> &
  Partial<RevisionInfo>;

function toRevisionInfo(revision: WireRevision): RevisionInfo {
  return {
    id: revision.id,
    label: revision.label ?? '',
    description: revision.description ?? '',
    createdAt: revision.createdAt,
  };
}

/** Connect's `{code, message}`; empty for a proxy's non-JSON error page. */
function parseError(text: string): { code?: string; message?: string } {
  try {
    return (JSON.parse(text) ?? {}) as { code?: string; message?: string };
  } catch {
    return {};
  }
}
