import type { ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { IconFilePlus, IconTemplate, IconUserPlus } from "@tabler/icons-react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { fetchMe } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
import { createWorkspaceDocument } from "@/api/workspaces";
import { getDocumentPath } from "@/app/documents/document-list-utils";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { Button } from "@/components/ui/button";
import { WaffleLogo } from "@/components/waffle-logo";

const CARD =
  "h-auto justify-start gap-2 px-3 py-2 text-left font-medium pointer-coarse:min-h-11";

/**
 * The one-time welcome a new workspace's #general starts with
 * (`systemKind: "welcome"`, docs/design/onboarding.md): Wafflebase as the
 * author, then three ways to make something real — a blank document, the
 * template gallery and, for an owner, the invite settings.
 *
 * It fills a chat row's two columns (the mark, then the content), so the
 * host lays it out inside its own flex row. `metaId`/`bodyId` are the row's
 * accessible name and description; `time` is the row's own time link;
 * `children` (reactions, a thread summary, a delete confirm) sit under the
 * actions as they would under a body.
 */
export function WelcomeCard({
  workspaceId,
  metaId,
  bodyId,
  time,
  tabIndex,
  children,
}: {
  /** The workspace slug or id the chat route carries. */
  workspaceId: string;
  metaId?: string;
  bodyId?: string;
  time?: ReactNode;
  /** The row's roving tab stop: -1 when another row holds it. */
  tabIndex?: number;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: fetchMe });
  // The same owner test the chat page uses for its invite link: only an
  // owner can create an invite.
  const { roles, query } = useWorkspaceMembersQuery(workspaceId);
  const isOwner = !!roles?.some(
    (m) => m.user.id === me?.id && m.role === "owner",
  );
  const name = query.data?.name;
  // Links read best by slug; the id the log carries also resolves.
  const ref = query.data?.slug ?? workspaceId;
  const create = useMutation({
    mutationFn: () =>
      createWorkspaceDocument(workspaceId, {
        title: "New Document",
        type: "doc",
      }),
    onSuccess: (doc) => navigate(getDocumentPath(doc)),
    onError: (err) =>
      toast.error(
        userFacingError(err, "Couldn't create the document. Try again."),
      ),
  });

  return (
    <>
      <div className="w-8 shrink-0">
        <span
          aria-hidden
          className="flex size-8 items-center justify-center rounded-full bg-muted"
        >
          <WaffleLogo size={18} />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div id={metaId} className="flex items-baseline gap-2">
          <span className="truncate text-sm font-semibold text-foreground">
            Wafflebase
          </span>
          {time}
        </div>
        <div id={bodyId} className="mt-1 flex flex-col gap-1">
          <p className="text-base font-semibold break-words text-foreground">
            {name ? `Welcome to ${name}` : "Welcome to Wafflebase"}
          </p>
          <p className="text-sm text-muted-foreground">
            {/* Only an owner gets the invite action, so only an owner is
                told to bring the team in. */}
            {isOwner
              ? "Start with a document, borrow a template, or bring your team in."
              : "Start with a document or borrow a template."}
          </p>
        </div>
        <div
          role="group"
          aria-label="Get started"
          className="mt-2 mb-1 flex max-w-2xl flex-col gap-2 sm:flex-row sm:flex-wrap"
        >
          <Button
            variant="outline"
            size="sm"
            className={CARD}
            tabIndex={tabIndex}
            disabled={create.isPending}
            onClick={() => create.mutate()}
          >
            <IconFilePlus aria-hidden className="text-muted-foreground" />
            Create a document
          </Button>
          <Button
            variant="outline"
            size="sm"
            className={CARD}
            tabIndex={tabIndex}
            asChild
          >
            <Link to={`/w/${ref}/templates`}>
              <IconTemplate aria-hidden className="text-muted-foreground" />
              Browse templates
            </Link>
          </Button>
          {isOwner && (
            <Button
              variant="outline"
              size="sm"
              className={CARD}
              tabIndex={tabIndex}
              asChild
            >
              <Link to={`/w/${ref}/settings#members`}>
                <IconUserPlus aria-hidden className="text-muted-foreground" />
                Invite teammates
              </Link>
            </Button>
          )}
        </div>
        {children}
      </div>
    </>
  );
}
