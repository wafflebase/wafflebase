import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Copy, ExternalLink, Sheet } from "lucide-react";
import { encodeAnchor } from "@wafflebase/core/document-link";
import {
  formQuestions,
  type FormDefinition,
  type FormLinkSummary,
  type FormResponsesPage,
  type FormStatus,
} from "@wafflebase/core/forms";
import { copyText } from "@wafflebase/core/clipboard";
import {
  fetchFormResponses,
  fetchFormStatus,
  formRespondUrl,
  linkFormSheet,
} from "@/api/forms";
import { userFacingError } from "@/api/http-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { newTabProps } from "@/lib/new-tab";
import { cn } from "@/lib/utils";
import { formResponsesMessages } from "./messages";
import { intlLocale } from "@/lib/i18n/format";
import {
  chronologicalRows,
  formatTimestampCell,
  matchColumns,
  summarizeResponses,
  timestampColumn,
  type QuestionSummary,
} from "./summarize";

/**
 * The ←/→ hint inside the pager buttons. Touch has no arrow keys, so it
 * shows only on a fine pointer.
 */
const PAGER_KBD =
  "rounded border bg-muted px-1 font-sans text-xs leading-4 text-muted-foreground pointer-coarse:hidden";

/** Responses the summary reads in one request. */
export const SUMMARY_LIMIT = 1000;

type FormResponsesTabProps = {
  workspaceId: string;
  documentId: string;
  definition: FormDefinition;
  /** Publishes the form; the empty state offers it inline when given. */
  onPublish?: () => void;
};

function percent(count: number, of: number): number {
  return of > 0 ? Math.round((count / of) * 100) : 0;
}

/** Below this share of the sheet's budget the meter stays out of the way. */
export const CAPACITY_SHOW_PERCENT = 50;

/** From this share of the sheet's budget on, the strip warns. */
export const CAPACITY_WARN_PERCENT = 80;

/** The linked sheet's editor route. */
function sheetPath(sheetId: string): string {
  return `/s/${encodeURIComponent(sheetId)}`;
}

/**
 * One response's row in the linked sheet, as a whole-row `?at=` anchor
 * (`docs/design/chat.md` § Document Cards and Anchors). The anchor needs a
 * real column id to resolve, though a row selection reads only its row; with
 * either id missing it opens the sheet.
 */
function responseRowPath(
  link: FormLinkSummary,
  rowId: string | undefined,
  colId: string | null | undefined,
): string {
  const path = sheetPath(link.sheetId);
  if (!rowId || !colId) return path;
  const at = encodeAnchor({
    tabId: link.tabId,
    rowId,
    colId,
    rowSpan: 1,
    colSpan: 1,
    kind: "row",
  });
  return `${path}?at=${at}`;
}

/**
 * How full the linked sheet is against the form's working budget. Text
 * carries the reading; the bar under it is a glance aid only.
 */
function CapacityMeter({ capacity }: { capacity: NonNullable<FormStatus["capacity"]> }) {
  const t = formResponsesMessages();
  const pct = Math.min(100, percent(capacity.used, capacity.budget));
  // A nearly empty sheet needs no reading; the meter earns its place once
  // the sheet is half full.
  if (pct < CAPACITY_SHOW_PERCENT) return null;
  const warn = pct >= CAPACITY_WARN_PERCENT;
  return (
    <div className="flex w-full flex-col gap-1 sm:w-auto sm:min-w-40">
      <div className={cn("text-xs tabular-nums", warn ? "font-medium text-warning" : "text-muted-foreground")}>
        {t.capacity(pct)}
      </div>
      <span aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-muted">
        <span
          className={cn("block h-full rounded-full", warn ? "bg-warning" : "bg-muted-foreground/60")}
          style={{ width: `${pct}%` }}
        />
      </span>
      {warn && <p className="text-xs text-warning">{t.capacityWarn}</p>}
    </div>
  );
}

function LinkStrip({
  status,
  linking,
  onLink,
}: {
  status: FormStatus;
  linking: boolean;
  onLink: () => void;
}) {
  const t = formResponsesMessages();
  const link = status.link;
  if (!link) {
    const waiting = status.counts.pending;
    return (
      <div className="rounded-xl border border-dashed px-5 py-6">
        <h3 className="text-base font-semibold">{t.noLinkTitle}</h3>
        {waiting > 0 && (
          <p className="mt-1 text-sm font-medium text-warning tabular-nums">
            {t.waitingForSheet(waiting)}
          </p>
        )}
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">{t.noLinkBody}</p>
        <Button variant="outline" className="mt-4" onClick={onLink} disabled={linking} aria-busy={linking || undefined}>
          <Sheet aria-hidden="true" />
          {linking ? t.linking : t.linkNewSheet}
        </Button>
      </div>
    );
  }
  // The heading below carries the count; the strip only speaks up while the
  // worker is behind.
  const { pending } = status.counts;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3">
      <Sheet aria-hidden="true" className="size-5 shrink-0 text-type-sheet" />
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-muted-foreground">{t.linkedSheet}</div>
        <div className="truncate text-sm font-medium" title={link.sheetTitle}>
          {link.sheetTitle}
        </div>
      </div>
      {pending > 0 && (
        <div className="text-sm text-warning tabular-nums">{t.pending(pending)}</div>
      )}
      {status.capacity && <CapacityMeter capacity={status.capacity} />}
      <Button asChild variant="outline" size="sm">
        <Link to={sheetPath(link.sheetId)} {...newTabProps()}>
          <ExternalLink aria-hidden="true" />
          {t.openInSheet}
        </Link>
      </Button>
    </div>
  );
}

/**
 * One bar per option, as a share of the responses that answered: the width
 * matches the % beside it (a checkbox question's shares may add past 100%).
 */
function BarRows({ summary }: { summary: Extract<QuestionSummary, { kind: "bars" }> }) {
  const t = formResponsesMessages();
  return (
    <ul className="flex flex-col gap-2">
      {summary.bars.map((bar, i) => {
        const label = bar.label || t.optionN(i + 1);
        const pct = percent(bar.count, summary.answered);
        return (
          <li
            key={`${i}-${bar.label}`}
            className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm"
          >
            <span
              className={cn("truncate", !bar.known && "text-muted-foreground")}
              title={label}
            >
              {label}
            </span>
            <span aria-hidden="true" className="h-4 overflow-hidden rounded-sm bg-muted">
              <span
                className="block h-full rounded-sm bg-chart-1"
                style={{ width: `${pct}%` }}
              />
            </span>
            <span className="text-right text-muted-foreground tabular-nums">
              <span className="sr-only">{t.barValue(label, bar.count, pct)}</span>
              <span aria-hidden="true">
                {bar.count} · {pct}%
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * An ordered distribution (scale, rating) as columns. Heights scale to the
 * most common value so the shape reads; the axis caption says what is counted.
 */
function BarColumns({ summary }: { summary: Extract<QuestionSummary, { kind: "bars" }> }) {
  const t = formResponsesMessages();
  const max = Math.max(1, ...summary.bars.map((b) => b.count));
  return (
    <figure>
      <ul className="flex h-40 items-end">
        {summary.bars.map((bar, i) => (
          <li key={`${i}-${bar.label}`} className="flex h-full min-w-6 flex-1 flex-col items-center">
            {/* No gap between items, so the baseline under them reads as one rule. */}
            <span className="sr-only">
              {t.barValue(bar.label, bar.count, percent(bar.count, summary.answered))}
            </span>
            <span aria-hidden="true" className="flex w-full flex-1 flex-col items-center justify-end px-0.5">
              <span className="mb-1 text-xs text-muted-foreground tabular-nums">{bar.count}</span>
              <span
                className="block w-full max-w-12 rounded-t-sm bg-chart-1"
                style={{ height: `${(bar.count / max) * 100}%`, minHeight: bar.count > 0 ? 2 : 0 }}
              />
            </span>
            <span
              aria-hidden="true"
              className={cn(
                "mt-1 w-full border-t pt-1 text-center text-xs tabular-nums",
                !bar.known && "text-muted-foreground",
              )}
            >
              {bar.label}
            </span>
          </li>
        ))}
      </ul>
      <figcaption className="mt-1.5 text-center text-xs text-muted-foreground">
        {summary.question.type === "rating" ? t.ratingAxis : t.scaleAxis}
      </figcaption>
    </figure>
  );
}

function SummaryView({
  definition,
  page,
}: {
  definition: FormDefinition;
  page: FormResponsesPage;
}) {
  const t = formResponsesMessages();
  const summaries = useMemo(() => summarizeResponses(definition, page), [definition, page]);
  const responseCount = page.rows.length;
  return (
    <div className="flex flex-col">
      {page.total > responseCount && (
        <p className="mb-4 text-sm text-muted-foreground">
          {t.capped(responseCount, page.total)}
        </p>
      )}
      {summaries.map((summary) => (
        <section
          key={summary.question.id}
          aria-labelledby={`summary-${summary.question.id}`}
          className="border-b py-5 first:pt-0 last:border-b-0"
        >
          <h3 id={`summary-${summary.question.id}`} className="text-sm font-semibold">
            {summary.question.title.trim() || t.untitledQuestion}
          </h3>
          {summary.kind === "no-column" ? (
            <p className="mt-1 text-sm text-muted-foreground">{t.noColumn}</p>
          ) : (
            <>
              <p className="mt-0.5 mb-3 text-xs text-muted-foreground tabular-nums">
                {t.answered(summary.answered, responseCount)}
              </p>
              {summary.answered === 0 ? (
                <p className="text-sm text-muted-foreground">{t.noAnswers}</p>
              ) : summary.kind === "bars" ? (
                summary.layout === "columns" ? (
                  <BarColumns summary={summary} />
                ) : (
                  <BarRows summary={summary} />
                )
              ) : (
                <div>
                  <div className="mb-1.5 text-xs font-medium text-muted-foreground">
                    {t.latestAnswers}
                  </div>
                  {/* Answers are text to copy out (an email, an order
                      number), so they stay selectable on a touch screen. */}
                  <ul data-selectable className="flex max-w-prose flex-col divide-y">
                    {summary.latest.map((answer, i) => (
                      <li
                        key={i}
                        className="py-2 text-sm whitespace-pre-line [overflow-wrap:anywhere]"
                      >
                        {answer}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>
      ))}
    </div>
  );
}

/**
 * Whether the arrow keys already belong to the focused element: text entry,
 * a tab list, a menu, a slider, or anything inside a dialog.
 */
function arrowsTaken(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest("input, textarea, select")) return true;
  return !!target.closest(
    '[role="tablist"], [role="menu"], [role="menubar"], [role="listbox"], [role="slider"], [role="radiogroup"], [role="dialog"], [role="alertdialog"], [role="grid"]',
  );
}

function IndividualView({
  workspaceId,
  documentId,
  definition,
  page,
  applied,
  link,
}: {
  workspaceId: string;
  documentId: string;
  definition: FormDefinition;
  page: FormResponsesPage;
  applied: number;
  /** The linked sheet, for the way out to the response's row. */
  link: FormLinkSummary | null;
}) {
  const t = formResponsesMessages();
  const total = page.total;
  // Response n of N counts in submission order, and the pager opens on the
  // newest: triage starts from the latest response. With every row in hand
  // that order comes from the Timestamp column; past the summary's page it
  // falls back to sheet row order.
  const [chosen, setChosen] = useState<number | null>(null);
  /** The jump field's text while the user edits it. */
  const [draft, setDraft] = useState<string | null>(null);
  /** Why the last typed jump landed elsewhere, until the pager moves again. */
  const [rangeNote, setRangeNote] = useState<string | null>(null);
  const position = Math.min(chosen ?? total - 1, total - 1);
  const order = useMemo(
    () => (page.rows.length >= total ? chronologicalRows(page) : null),
    [page, total],
  );
  const index = order ? (order[position] ?? position) : position;
  const inPage = index < page.rows.length;
  const single = useQuery({
    queryKey: ["form-response", workspaceId, documentId, applied, index],
    queryFn: () => fetchFormResponses(workspaceId, documentId, { offset: index, limit: 1 }),
    enabled: !inPage && index >= 0,
  });
  const row = inPage ? page.rows[index] : single.data?.rows[0];
  const columns = inPage ? page.columns : (single.data?.columns ?? page.columns);
  const rowId = inPage ? page.rowIds[index] : single.data?.rowIds[0];
  const anchorColId = inPage ? page.anchorColId : single.data?.anchorColId;

  const questions = formQuestions(definition);
  const matched = matchColumns(questions, columns);
  const matchedIndexes = new Set(matched.values());
  // Columns come back in sheet order, so the Timestamp is wherever the user
  // left it (or recreated at the right after a delete), not always first.
  const timestampIndex = timestampColumn(columns);
  const others = columns
    .map((column, i) => ({ column, i }))
    .filter(({ i }) => i !== timestampIndex && !matchedIndexes.has(i));

  const jumpId = useId();
  const noteId = useId();
  const go = (next: number) => {
    setRangeNote(null);
    setChosen(next);
  };
  // ←/→ page through responses from anywhere on the tab, except where the
  // arrows already mean something: text entry, the view tabs, menus, dialogs.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if (arrowsTaken(event.target)) return;
      const next = position + (event.key === "ArrowLeft" ? -1 : 1);
      if (next < 0 || next > total - 1) return;
      event.preventDefault();
      setRangeNote(null);
      setChosen(next);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [position, total]);

  const cell = (i: number | undefined) => (i === undefined ? "" : (row?.[i] ?? "").trim());

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            aria-label={t.previous}
            aria-keyshortcuts="ArrowLeft"
            disabled={position <= 0}
            onClick={() => go(position - 1)}
          >
            <ChevronLeft aria-hidden="true" />
            {t.previousShort}
            <kbd aria-hidden="true" className={PAGER_KBD}>
              ←
            </kbd>
          </Button>
          <div className="flex items-center gap-1.5 text-sm font-medium tabular-nums">
            <label htmlFor={jumpId}>{t.responseLabel}</label>
            <Input
              id={jumpId}
              aria-label={t.goTo}
              aria-describedby={rangeNote ? noteId : undefined}
              type="number"
              inputMode="numeric"
              enterKeyHint="go"
              min={1}
              max={total}
              // Shows where the pager is, unless the user is mid-edit.
              value={draft ?? String(position + 1)}
              title={t.goToHint(total)}
              className="h-8 w-16 px-2 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              onChange={(event) => {
                setDraft(event.currentTarget.value);
                setRangeNote(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setDraft(null);
                  return;
                }
                if (event.key !== "Enter") return;
                event.preventDefault();
                const n = Number(draft);
                if (draft !== null && draft.trim() !== "" && Number.isFinite(n)) {
                  // Out of range still lands on the nearest response, and says so.
                  const wanted = Math.round(n);
                  const landed = Math.min(total, Math.max(1, wanted));
                  setChosen(landed - 1);
                  setRangeNote(wanted === landed ? null : t.outOfRange(total, landed));
                }
                setDraft(null);
              }}
              onBlur={() => setDraft(null)}
            />
            <span>{t.ofTotal(total)}</span>
            <span className="sr-only" aria-live="polite">
              {t.responseOf(position + 1, total)}
            </span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t.next}
            aria-keyshortcuts="ArrowRight"
            disabled={position >= total - 1}
            onClick={() => go(position + 1)}
          >
            <kbd aria-hidden="true" className={PAGER_KBD}>
              →
            </kbd>
            {t.nextShort}
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
        {rangeNote && (
          <p id={noteId} role="status" className="text-center text-xs text-muted-foreground">
            {rangeNote}
          </p>
        )}
      </div>
      {!row ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {single.isError ? t.loadFailed : t.loading}
        </p>
      ) : (
        // A response is text to copy out, so it stays selectable on touch.
        <dl data-selectable className="flex flex-col divide-y rounded-xl border">
          <div className="px-4 py-3">
            <dt className="text-xs font-medium text-muted-foreground">{t.submitted}</dt>
            <dd className="mt-0.5 text-sm tabular-nums">
              {timestampIndex === -1
                ? ""
                : formatTimestampCell(
                    columns[timestampIndex].title,
                    cell(timestampIndex),
                    intlLocale(),
                  )}
            </dd>
          </div>
          {questions.map((question) => {
            const value = cell(matched.get(question.id));
            return (
              <div key={question.id} className="px-4 py-3">
                <dt className="text-xs font-medium text-muted-foreground">
                  {question.title.trim() || t.untitledQuestion}
                </dt>
                <dd
                  className={cn(
                    "mt-0.5 text-sm whitespace-pre-line [overflow-wrap:anywhere]",
                    !value && "text-muted-foreground",
                  )}
                >
                  {value || t.noAnswer}
                </dd>
              </div>
            );
          })}
          {others.map(({ column, i }) => (
            <div key={column.key || i} className="px-4 py-3">
              <dt className="text-xs font-medium text-muted-foreground">{column.title}</dt>
              <dd className="mt-0.5 text-sm whitespace-pre-line [overflow-wrap:anywhere]">
                {cell(i) || <span className="text-muted-foreground">{t.noAnswer}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {row && link && (
        <div className="flex justify-end">
          <Button asChild variant="ghost" size="sm">
            <Link
              to={responseRowPath(link, rowId, anchorColId)}
              {...newTabProps()}
            >
              <ExternalLink aria-hidden="true" />
              {rowId && anchorColId ? t.openRowInSheet : t.openInSheet}
            </Link>
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Nothing to show yet, with the step that gets responses coming: publish
 * (an outline button beside the copy, so the header keeps the only primary),
 * or share the live link.
 */
function EmptyResponses({
  status,
  onPublish,
}: {
  status: FormStatus;
  onPublish?: () => void;
}) {
  const t = formResponsesMessages();
  const publication = status.publication;
  if (!publication) {
    return (
      <div className="flex flex-col items-center py-12 text-center">
        <h2 className="text-lg font-semibold">{t.emptyTitle}</h2>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">{t.emptyUnpublished}</p>
        {onPublish && (
          <Button variant="outline" className="mt-4" onClick={onPublish}>
            {t.publish}
          </Button>
        )}
      </div>
    );
  }
  const url = status.respondUrl ?? formRespondUrl(publication.publicId);
  const copy = async () => {
    try {
      await copyText(url);
      toast.success(t.linkCopied);
    } catch {
      toast.error(t.copyFailed);
    }
  };
  return (
    <div className="flex flex-col items-center py-12 text-center">
      <h2 className="text-lg font-semibold">{t.emptyTitle}</h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">{t.emptyPublished}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button variant="outline" onClick={() => void copy()}>
          <Copy aria-hidden="true" />
          {t.copyLink}
        </Button>
        <Button asChild variant="ghost">
          <Link to={url} {...newTabProps()}>
            <ExternalLink aria-hidden="true" />
            {t.openForm}
          </Link>
        </Button>
      </div>
    </div>
  );
}

/**
 * The builder's Responses tab. Reads the linked response tab through the
 * backend (there is no second copy of the data): a link status strip, a
 * per-question Summary and an Individual pager. Editor chrome: zinc tokens
 * and the chart palette, never the form's theme.
 */
export function FormResponsesTab({
  workspaceId,
  documentId,
  definition,
  onPublish,
}: FormResponsesTabProps) {
  const t = formResponsesMessages();
  const status = useQuery({
    queryKey: ["form-status", workspaceId, documentId],
    queryFn: () => fetchFormStatus(workspaceId, documentId),
    // Poll while the worker catches up, so pending turns into rows on screen.
    refetchInterval: (query) => ((query.state.data?.counts.pending ?? 0) > 0 ? 5000 : false),
  });
  const linked = !!status.data?.link;
  const applied = status.data?.counts.applied ?? 0;
  const responses = useQuery({
    // Keyed by the applied count, so newly written rows refetch the page.
    queryKey: ["form-responses", workspaceId, documentId, applied],
    queryFn: () => fetchFormResponses(workspaceId, documentId, { offset: 0, limit: SUMMARY_LIMIT }),
    enabled: linked,
    placeholderData: (previous) => previous,
  });

  const queryClient = useQueryClient();
  const linkSheet = useMutation({
    mutationFn: () => linkFormSheet(workspaceId, documentId),
    onSuccess: (next) => {
      queryClient.setQueryData(["form-status", workspaceId, documentId], next);
      toast.success(t.linked(next.link?.sheetTitle ?? ""));
    },
    onError: (error) => toast.error(userFacingError(error, t.linkFailed)),
  });

  const failed = status.isError || responses.isError;
  const loading = status.isPending || (linked && responses.isPending);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6">
      {status.data && (
        <LinkStrip
          status={status.data}
          linking={linkSheet.isPending}
          onLink={() => linkSheet.mutate()}
        />
      )}
      {failed ? (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="text-sm text-muted-foreground">{t.loadFailed}</p>
          <Button
            variant="outline"
            onClick={() => {
              void status.refetch();
              if (linked) void responses.refetch();
            }}
          >
            {t.retry}
          </Button>
        </div>
      ) : loading ? (
        <p role="status" className="py-12 text-center text-sm text-muted-foreground">
          {t.loading}
        </p>
      ) : responses.data && responses.data.total > 0 ? (
        <Tabs defaultValue="summary" className="gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold tabular-nums">
              {t.responses(responses.data.total)}
            </h2>
            <TabsList aria-label={t.view}>
              <TabsTrigger value="summary" className="px-3">
                {t.summary}
              </TabsTrigger>
              <TabsTrigger value="individual" className="px-3">
                {t.individual}
              </TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="summary">
            <SummaryView definition={definition} page={responses.data} />
          </TabsContent>
          <TabsContent value="individual">
            <IndividualView
              workspaceId={workspaceId}
              documentId={documentId}
              definition={definition}
              page={responses.data}
              applied={applied}
              link={status.data?.link ?? null}
            />
          </TabsContent>
        </Tabs>
      ) : status.data && (linked || !status.data.publication) ? (
        // Unlinked and published, the strip's link prompt is the next step.
        <EmptyResponses status={status.data} onPublish={onPublish} />
      ) : null}
    </div>
  );
}
