import { useContext, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { Check, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";

import type { ReportReason } from "@/api/moderation";
import { ReportDialog } from "@/components/moderation/report-dialog";
import {
  useBlockedIds,
  useMyCommentReports,
  useReportComment,
} from "@/components/moderation/use-moderation";
import {
  collapseReason,
  useReveal,
  type CollapseReason,
} from "@/components/moderation/use-reveal";
import {
  useCommentDocument,
  type CommentDocument,
} from "../comment-document";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isCoarsePointer } from "@/hooks/use-coarse-pointer";
import { formatRelativeTime } from "@/lib/utils";
import type {
  Comment,
  CommentAnchor,
  Thread,
} from "@/types/comments";

import { AuthorAvatar } from "./AuthorAvatar";
import { CommentBody } from "./CommentBody";
import { CommentComposer, type MentionMember } from "./CommentComposer";
import { commentsMessages } from "../messages";

export type CommentThreadCardProps<A extends CommentAnchor> = {
  thread: Thread<A>;
  currentUserId?: string;
  /** When true, all mutation controls are hidden. */
  readOnly?: boolean;
  /**
   * Autofocus the inline reply composer on mount. Never on a touch screen,
   * where opening a thread to read it would raise the keyboard over it.
   */
  autoFocusReply?: boolean;
  /** Workspace members for the reply/edit composers' @ mention dropdown. */
  members?: MentionMember[];
  onReply: (body: string) => Promise<void> | void;
  onResolveToggle: () => Promise<void> | void;
  onEdit: (commentId: string, body: string) => Promise<void> | void;
  onDelete: (commentId: string) => Promise<void> | void;
};

/**
 * Report and Block for comments (docs/design/report-and-block.md): the
 * comments the reader reported or whose author they blocked, and how to
 * report one. Absent without a signed-in reader or a known document.
 */
type Moderation = {
  reported: ReadonlySet<string>;
  blocked: ReadonlySet<string>;
  report: (
    comment: Comment,
    input: { reason: ReportReason; note?: string },
  ) => Promise<void>;
};

/**
 * Render one thread: root comment, replies (indented), action controls
 * on hover, always-visible inline reply composer. Used inside the
 * popover and the side panel. Anchor-agnostic.
 *
 * Layout matches the sheets popover: Resolve is a small icon on the
 * root header, Edit/Delete are behind a "more" menu that is dimmed at
 * rest and brightens on hover or focus, and the reply box is always
 * present so a single click on a marker is enough to start typing.
 */
export function CommentThreadCard<A extends CommentAnchor>(props: CommentThreadCardProps<A>) {
  // The document comes from the editor route (`/:type/:id`), or from the
  // shared view, which provides it with its token (`CommentDocumentContext`),
  // so every comment surface gets Report and Block without plumbing. Off
  // without a query client (a bare render) or a signed-in reader: an
  // anonymous share-link guest has a session-local `anon-…` id, no account
  // to block from, and no session to report with.
  const document = useCommentDocument();
  const hasQueryClient = useContext(QueryClientContext) !== undefined;
  const signedIn =
    props.currentUserId !== undefined && /^[1-9]\d*$/.test(props.currentUserId);
  if (document && hasQueryClient && signedIn) {
    return <ModeratedThreadCard {...props} document={document} />;
  }
  return <ThreadCardView {...props} />;
}

function ModeratedThreadCard<A extends CommentAnchor>({
  document,
  ...props
}: CommentThreadCardProps<A> & { document: CommentDocument }) {
  const reports = useMyCommentReports(document.documentId);
  const blocked = useBlockedIds();
  const report = useReportComment(document);
  const moderation: Moderation = {
    reported: reports.data ?? EMPTY,
    blocked,
    report: (comment, input) => report(comment, props.thread.id, input),
  };
  return <ThreadCardView {...props} moderation={moderation} />;
}

const EMPTY: ReadonlySet<string> = new Set();

function ThreadCardView<A extends CommentAnchor>({
  thread,
  currentUserId,
  readOnly = false,
  autoFocusReply = false,
  members,
  onReply,
  onResolveToggle,
  onEdit,
  onDelete,
  moderation,
}: CommentThreadCardProps<A> & { moderation?: Moderation }) {
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [reporting, setReporting] = useState<Comment | null>(null);
  const [resolving, setResolving] = useState(false);
  const [rootComment, ...replyComments] = thread.comments;
  const t = commentsMessages();

  const handleResolveToggle = async () => {
    if (resolving) return;
    setResolving(true);
    try {
      await onResolveToggle();
    } catch {
      toast.error(thread.resolved ? t.reopenFailed : t.resolveFailed);
    } finally {
      setResolving(false);
    }
  };

  const handleDelete = async (commentId: string) => {
    try {
      await onDelete(commentId);
    } catch {
      toast.error(t.deleteFailed);
    }
  };

  const renderComment = (c: Comment, isRoot: boolean) => {
    const canEditOrDelete =
      !readOnly &&
      currentUserId !== undefined &&
      c.author.userId === currentUserId &&
      editingCommentId !== c.id;
    const isEditing = editingCommentId === c.id;
    const mine =
      currentUserId !== undefined && c.author.userId === currentUserId;
    const canReport = !!moderation && !mine;
    const reason = moderation
      ? collapseReason(
          moderation.reported.has(c.id),
          moderation.blocked.has(c.author.userId),
        )
      : null;

    return (
      <div key={c.id} className="group flex flex-col gap-1">
        <header className="flex items-center gap-2 text-xs text-muted-foreground">
          <AuthorAvatar author={c.author} size="md" />
          <strong className="font-medium text-foreground">
            {c.author.username}
          </strong>
          <time>{formatRelativeTime(c.createdAt)}</time>
          {c.author.userId.startsWith("import:") && <span>{t.imported}</span>}
          {c.editedAt && c.editedAt > c.createdAt && <span>{t.edited}</span>}

          <div className="ml-auto flex items-center gap-0.5">
            {isRoot && !readOnly && currentUserId !== undefined && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0 pointer-coarse:h-11 pointer-coarse:w-11"
                disabled={resolving}
                onClick={() => {
                  void handleResolveToggle();
                }}
                aria-label={thread.resolved ? t.reopenThread : t.resolveThread}
                title={thread.resolved ? t.reopen : t.resolve}
              >
                <Check className="h-3.5 w-3.5" />
              </Button>
            )}

            {(canEditOrDelete || canReport) && (
              // Quiet at rest, full on hover or focus — but never hidden:
              // `visibility: hidden` would drop the trigger out of the Tab
              // order, and a fingertip has no hover to reveal it with, so a
              // coarse pointer always gets it at full strength and full size.
              <div className="opacity-40 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 w-6 p-0 pointer-coarse:h-11 pointer-coarse:w-11"
                      aria-label={t.moreActions}
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {canEditOrDelete ? (
                      <>
                        <DropdownMenuItem
                          onClick={() => setEditingCommentId(c.id)}
                        >
                          {t.edit}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onClick={() => {
                            void handleDelete(c.id);
                          }}
                        >
                          {t.delete}
                        </DropdownMenuItem>
                      </>
                    ) : (
                      <DropdownMenuItem
                        // After the menu has closed, so its focus return
                        // does not land behind the dialog.
                        onSelect={() => setTimeout(() => setReporting(c))}
                      >
                        {t.report}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </div>
        </header>

        {isEditing ? (
          <CommentComposer
            initialBody={c.body}
            submitLabel={t.save}
            autoFocus
            compact
            members={members}
            onSubmit={async (body) => {
              await onEdit(c.id, body);
              setEditingCommentId(null);
            }}
            onCancel={() => setEditingCommentId(null)}
          />
        ) : (
          <ModeratedCommentBody body={c.body} reason={reason} />
        )}
      </div>
    );
  };

  return (
    <article className="flex flex-col gap-2" aria-label={t.thread}>
      {rootComment && renderComment(rootComment, true)}

      {replyComments.length > 0 && (
        <div className="ml-4 flex flex-col gap-2 border-l pl-4">
          {replyComments.map((c) => renderComment(c, false))}
        </div>
      )}

      {!readOnly && currentUserId !== undefined && (
        <div className="ml-4 border-l pl-4">
          <CommentComposer
            submitLabel={t.reply}
            onSubmit={onReply}
            compact
            autoFocus={autoFocusReply && !isCoarsePointer()}
            members={members}
          />
        </div>
      )}
      {moderation && (
        <ReportDialog
          open={reporting !== null}
          onOpenChange={(open) => !open && setReporting(null)}
          noun="comment"
          onSubmit={(input) => moderation.report(reporting!, input)}
        />
      )}
    </article>
  );
}

/**
 * A comment's body, or one muted line in its place when the reader reported
 * it or blocked its author. "Show" holds until that state changes
 * (`useReveal`), so reporting a revealed comment collapses it again.
 */
function ModeratedCommentBody({
  body,
  reason,
}: {
  body: string;
  reason: CollapseReason | null;
}) {
  const { collapsed, reveal } = useReveal(reason);
  if (!collapsed) return <CommentBody body={body} />;
  const t = commentsMessages();
  return (
    <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-muted-foreground">
      <span className="italic">
        {collapsed === "reported" ? t.reportedByYou : t.fromBlockedUser}
      </span>
      <span aria-hidden>·</span>
      <button
        type="button"
        onClick={reveal}
        className="rounded-sm font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
      >
        {t.show}
      </button>
    </p>
  );
}
