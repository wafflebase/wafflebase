import { Logger } from '@nestjs/common';
import { Observable } from 'rxjs';
import type { ChatPresenceService } from './chat-presence.service';
import { PresenceState } from './chat.types';

const logger = new Logger('ChatPresenceStream');

/**
 * Tie a presence row to a stream's life: the row is created when the stream
 * is subscribed and deleted when it is torn down (Nest unsubscribes when the
 * response closes). The delete waits for the insert, so a stream that closes
 * at once cannot leave its row behind. Both are best effort: a failure costs
 * a wrong dot until the TTL or the next heartbeat, never the stream.
 */
export function withPresence<T>(
  presence: Pick<ChatPresenceService, 'connect' | 'disconnect'>,
  userId: number,
  connectionId: string,
  state: PresenceState,
  stream: Observable<T>,
): Observable<T> {
  return new Observable<T>((observer) => {
    const connected = presence
      .connect(userId, connectionId, state)
      .catch((err: unknown) => {
        logger.warn(`presence connect failed: ${String(err)}`);
      });
    const sub = stream.subscribe(observer);
    return () => {
      sub.unsubscribe();
      void connected.then(() =>
        presence.disconnect(userId, connectionId).catch((err: unknown) => {
          logger.warn(`presence disconnect failed: ${String(err)}`);
        }),
      );
    };
  });
}
