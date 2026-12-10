import { useLocation } from "react-router-dom";

import { sendMemberViewEvents } from "@/api/analytics";
import { documentIdOfPath } from "@/components/chat/use-presence-reporter";
import { useRecordViews } from "@/hooks/use-record-views";
import {
  useViewSession,
  type ViewSessionSender,
} from "@/hooks/use-view-analytics";

const sendMemberEvent: ViewSessionSender = (documentId, event) =>
  sendMemberViewEvents({
    documentId,
    sessionId: event.sessionId,
    eventType: event.eventType,
    target: event.target,
    beacon: event.beacon,
  });

/**
 * Records a signed-in member's view of the document the route shows
 * (docs/design/workspace-analytics-tabs.md § Frontend), mounted once in
 * `PrivateRoute`. Moving to another document closes one session and opens
 * the next; any other page records nothing and does not fetch the setting.
 * Nothing is sent until "Record my document views" has loaded as on, nor
 * against a backend without it.
 */
export function MemberViewTracker(): null {
  const documentId = documentIdOfPath(useLocation().pathname);
  const recordViews = useRecordViews(documentId !== null);
  useViewSession({
    sessionKey: documentId ?? "",
    enabled: recordViews === true && documentId !== null,
    send: sendMemberEvent,
  });
  return null;
}
