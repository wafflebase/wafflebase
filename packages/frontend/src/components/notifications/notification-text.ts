import type { Notification } from "@/api/notifications";
import {
  formResponseCount as coreFormResponseCount,
  notificationHref,
  notificationSentence,
} from "@wafflebase/core/notification";

/** How many responses a `form_response` row stands for (see core). */
export function formResponseCount(
  n: Pick<Notification, "threadId" | "commentId">,
): number {
  return coreFormResponseCount(n);
}

/** The row's sentence, the same one the backend sends as a push. */
export function rowSentence(n: Notification): string {
  return notificationSentence(n);
}

/** Where the row opens, the same route the push opens. */
export function rowHref(n: Notification): string | null {
  return notificationHref(n);
}
