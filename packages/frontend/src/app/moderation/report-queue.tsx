import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { isAuthExpiredError } from "@/api/auth";
import { HttpError, userFacingError } from "@/api/http-error";
import {
  listContentReports,
  REPORT_REASON_LABELS,
  resolveContentReport,
  type ContentReportView,
} from "@/api/moderation";
import { Loader } from "@/components/loader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRelativeTime } from "@/lib/utils";

const QUEUE_KEY = ["moderation", "reports", "open"] as const;

type Decision = "remove" | "actioned" | "reviewed";

const DONE: Record<Decision, string> = {
  remove: "Message removed",
  actioned: "Report marked actioned",
  reviewed: "Report dismissed",
};

/**
 * `/admin/reports` — the moderators' queue of reported chat messages and
 * comments (docs/design/report-and-block.md). Like `/admin/templates`, the
 * backend's moderator allowlist (`WAFFLEBASE_MODERATOR_IDS`) decides who may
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
      toast.success(DONE[decision]);
      void queryClient.invalidateQueries({ queryKey: QUEUE_KEY });
    },
    onError: (error: unknown) => {
      if (isAuthExpiredError(error)) return;
      toast.error(
        userFacingError(
          error,
          "Couldn't record this decision. Check your connection and try again.",
        ),
      );
    },
  });

  if (queue.isLoading) return <Loader />;

  if (queue.isError) {
    const forbidden =
      queue.error instanceof HttpError && queue.error.status === 403;
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-24 text-center">
        <h1 className="text-xl font-semibold">
          {forbidden ? "Not a moderator" : "Couldn't load the reports"}
        </h1>
        {forbidden && (
          <p className="text-sm text-muted-foreground">
            Reviewing reported content is limited to the accounts named in
            this deployment's moderator allowlist.
          </p>
        )}
        {!forbidden && (
          <Button size="sm" variant="secondary" onClick={() => queue.refetch()}>
            Try again
          </Button>
        )}
      </div>
    );
  }

  const items = queue.data ?? [];

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold">Reported content</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Open reports, oldest first. Act on each within 24 hours.
      </p>

      {items.length === 0 ? (
        <p className="mt-10 text-sm text-muted-foreground">
          No open reports.
        </p>
      ) : (
        <ul className="mt-8 flex flex-col gap-4">
          {items.map((r) => {
            const message = r.targetType === "chat_message";
            return (
              <li key={r.id} className="flex flex-col gap-3 rounded-lg border p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="font-medium">
                    {REPORT_REASON_LABELS[r.reason] ?? r.reason}
                    <span className="font-normal text-muted-foreground">
                      {` · ${message ? "Chat message" : "Comment"} in ${r.workspace.name}`}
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
                    {`By ${r.targetAuthor?.username ?? "a deleted user"}`}
                    {message
                      ? ` · channel ${r.channelId ?? "?"}`
                      : ` · document ${r.documentId ?? "?"} · text as the reporter sent it`}
                  </figcaption>
                </figure>

                <p className="text-sm text-muted-foreground">
                  {`Reported by ${r.reporter?.username ?? "a deleted user"}`}
                  {r.note ? `: “${r.note}”` : ""}
                </p>

                <Input
                  value={notes[r.id] ?? ""}
                  onChange={(e) =>
                    setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                  }
                  placeholder="Resolution note (kept with the report)"
                  aria-label="Resolution note"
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
                      Remove message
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
                    Mark actioned
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={resolve.isPending}
                    onClick={() =>
                      resolve.mutate({ report: r, decision: "reviewed" })
                    }
                  >
                    Dismiss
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
