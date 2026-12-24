import type { Server } from 'http';

/**
 * How long an idle keep-alive connection stays open. It has to outlast every
 * caller's own idle timeout, so that the caller retires the connection and
 * never sends a request on one this server is closing. The longest known is
 * 90s: Yorkie's webhook client uses Go's `http.DefaultTransport`, and it does
 * not retry the EOF it gets from a closed connection. AWS ALB defaults to 60s.
 *
 * The 30s above that is the event-loop stall it absorbs. After a stall Node
 * runs expired socket timers before it reads what arrived meanwhile, so a
 * request sent on a 90s-old connection is dropped if the stall runs past this.
 */
export const KEEP_ALIVE_TIMEOUT_MS = 120_000;

/**
 * Also bounds a connection that was opened but has not carried a request yet,
 * which a client may pool like any other. Node's 60s default would answer 408
 * and close it before a 90s caller lets go. Must stay below Node's
 * `requestTimeout` (300s).
 */
export const HEADERS_TIMEOUT_MS = KEEP_ALIVE_TIMEOUT_MS + 5_000;

/** Makes callers, not this server, the side that closes idle connections. */
export function configureKeepAlive(server: Server): void {
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
}
