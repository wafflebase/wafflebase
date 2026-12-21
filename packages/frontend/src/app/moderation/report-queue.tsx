import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { isAuthExpiredError } from "@/api/auth";
import { ADMIN_SUMMARY_KEY } from "@/api/admin";
import { HttpError, userFacingError } from "@/api/http-error";
import {
  listContentReports,
  resolveContentReport,
  type ContentReportView,
} from "@/api/moderation";
import { Loader } from "@/components/loader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRelativeTime } from "@/lib/utils";
import { moderationMessages } from "@/components/moderation/messages";
import { reportQueueMessages } from "./messages";

const QUEUE_KEY = ["moderation", "reports", "open"] as const;

type Decision = "remove" | "actioned" | "reviewed";

/**
 * `/admin/reports` — the moderators' queue of reported chat messages and
 * comments (docs/design/report-and-block.md). Like `/admin/templates`, the
 * backend's admin allowlist (`WAFFLEBASE_ADMIN_IDS`) decides who may
 * open it, so this page has no gate of its own: anybody else gets a 403 and
 * the "not a moderator" state.
 *
 * Moderators belong to none of the workspaces, so the report's snapshot is
 * what they judge; the ids say where it was posted.
 */
export function ReportQueue() {
  const queryClient = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});

  const queue = useQuery({
    queryKey: QUEUE_KEY,
    queryFn: () => listContentReports("open"),
    retry: false,
  });

  const resolve = useMutation({
    mutationFn: ({
      report,
      decision,
    }: {
      report: ContentReportView;
      decision: Decision;
    }) =>
      resolveContentReport(report.id, {
        outcome: decision === "reviewed" ? "reviewed" : "actioned",
        ...(notes[report.id]?.trim() ? { note: notes[report.id].trim() } : {}),
        ...(decision === "remove" ? { removeContent: true } : {}),
      }),
    onSuccess: (_result, { decision }) => {
      toast.success(reportQueueMessages().done[decision]);
      void queryClient.invalidateQueries({ queryKey: QUEUE_KEY });
      // The account menu's count follows the queue.
      void queryClient.invalidateQueries({ queryKey: ADMIN_SUMMARY_KEY });
    },
    onError: (error: unknown) => {
      if (isAuthExpiredError(error)) return;
      toast.error(
        userFacingError(
          error,
          reportQueueMessages().decisionFailed,
        ),
      );
    },
  });

  if (queue.isLoading) return <Loader />;

  const t = reportQueueMessages();

  if (queue.isError) {
    const forbidden =
      queue.error instanceof HttpError && queue.error.status === 403;
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-24 text-center">
        <h1 className="text-xl font-semibold">
          {forbidden ? t.notModerator : t.loadFailed}
        </h1>
        {forbidden && (
          <p className="text-sm text-muted-foreground">
            {t.allowlistOnly}
          </p>
        )}
        {!forbidden && (
          <Button size="sm" variant="secondary" onClick={() => queue.refetch()}>
            {t.tryAgain}
          </Button>
        )}
      </div>
    );
  }

  const items = queue.data ?? [];

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold">{t.title}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {t.subtitle}
      </p>

      {items.length === 0 ? (
        <p className="mt-10 text-sm text-muted-foreground">
          {t.empty}
        </p>
      ) : (
        <ul className="mt-8 flex flex-col gap-4">
          {items.map((r) => {
            const message = r.targetType === "chat_message";
            return (
              <li key={r.id} className="flex flex-col gap-3 rounded-lg border p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="font-medium">
                    {moderationMessages().reasons[r.reason] ?? r.reason}
                    <span className="font-normal text-muted-foreground">
                      {message
                        ? t.chatMessageIn(r.workspace.name)
                        : t.commentIn(r.workspace.name)}
                    </span>
                  </p>
                  <time
                    dateTime={r.createdAt}
                    className="text-xs text-muted-foreground"
                  >
                    {formatRelativeTime(Date.parse(r.createdAt))}
                  </time>
                </div>

                <figure className="flex flex-col gap-1">
                  <blockquote className="whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2 text-sm">
                    {r.snapshot}
                  </blockquote>
                  <figcaption className="text-xs text-muted-foreground">
                    {t.by(r.targetAuthor?.username ?? t.deletedUser)}
                    {message
                      ? t.inChannel(r.channelId ?? "?")
                      : t.inDocument(r.documentId ?? "?")}
                  </figcaption>
                </figure>

                <p className="text-sm text-muted-foreground">
                  {t.reportedBy(r.reporter?.username ?? t.deletedUser)}
                  {r.note ? `: “${r.note}”` : ""}
                </p>

                <Input
                  value={notes[r.id] ?? ""}
                  onChange={(e) =>
                    setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                  }
                  placeholder={t.resolutionPlaceholder}
                  aria-label={t.resolutionLabel}
                />

                <div className="flex flex-wrap gap-2">
                  {message && (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={resolve.isPending}
                      onClick={() =>
                        resolve.mutate({ report: r, decision: "remove" })
                      }
                    >
                      {t.removeMessage}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={resolve.isPending}
                    onClick={() =>
                      resolve.mutate({ report: r, decision: "actioned" })
                    }
                  >
                    {t.markActioned}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={resolve.isPending}
                    onClick={() =>
                      resolve.mutate({ report: r, decision: "reviewed" })
                    }
                  >
                    {t.dismiss}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default ReportQueue;
