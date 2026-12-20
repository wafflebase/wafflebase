import { frontendOrigin } from '../chat/chat-document-refs';
import { documentUrl } from '../webhook/webhook-config';

/**
 * The editor link for a document (`https://app…/d/<id>`), so an authoring
 * tool can hand the user something to open. The same link webhooks and chat
 * document cards build from `FRONTEND_URL`; read at call time and omitted
 * (undefined) when that is unset or not http(s), or the type has no editor
 * route.
 */
export function webUrl(doc: { id: string; type?: string }): string | undefined {
  if (!doc.type) return undefined;
  return documentUrl(
    { frontendOrigin: frontendOrigin(process.env.FRONTEND_URL) },
    { id: doc.id, type: doc.type },
  );
}

/** `doc` plus its `url` when one can be built. */
export function withUrl<T extends { id: string; type?: string }>(
  doc: T,
): T & { url?: string } {
  const url = webUrl(doc);
  return url ? { ...doc, url } : doc;
}
