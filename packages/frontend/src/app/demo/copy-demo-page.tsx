import { useCallback, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { copyDemoDocument } from "@/api/demo";
import { isAuthExpiredError } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { Loader } from "@/components/loader";
import { MarketingPage } from "@/app/home/marketing-page";
import { BrandNotice } from "@/app/home/primitives/brand-notice";
import { WbButton } from "@/app/home/primitives/wb-button";
import { getDocumentPath } from "@/app/documents/document-list-utils";
import { copyDemoMessages } from "./messages";


/**
 * Copies a homepage demo document into the visitor's workspace — the end of
 * "Copy to my workspace" on the live demo (docs/design/onboarding.md §5).
 *
 * Reached as `/demo/copy?token=<share token>`, usually straight out of
 * sign-in (`/login?returnTo=/demo/copy?token=…`). It always waits for a
 * click, even with one workspace, like InviteAccept does for its token. The
 * demos are editor share links anybody can change, so copying on load would
 * let a crafted link drop whatever someone last wrote into the demo into
 * your team's workspace, listed under your name.
 */
export function CopyDemoPage() {
  const [params] = useSearchParams();
  const token = params.get("token")?.trim() ?? "";
  const navigate = useNavigate();
  const workspaces = useQuery({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
    enabled: token !== "",
  });
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One POST per visit: a second click while the first copy is in flight
  // would make two documents.
  const started = useRef(false);

  const copyInto = useCallback(
    (workspace: Workspace) => {
      if (started.current) return;
      started.current = true;
      setCopying(true);
      copyDemoDocument(token, workspace.id)
        .then((doc) => {
          toast.success(copyDemoMessages().copiedTo(workspace.name));
          navigate(getDocumentPath(doc), { replace: true });
        })
        .catch((err) => {
          setCopying(false);
          // `fetchWithAuth` has already sent an expired session to sign in.
          if (isAuthExpiredError(err)) return;
          setError(userFacingError(err, copyDemoMessages().copyFailed));
        });
    },
    [token, navigate],
  );

  const list = workspaces.data;
  const t = copyDemoMessages();

  if (!token) {
    return <CopyError message={t.noToken} />;
  }
  if (error) return <CopyError message={error} />;
  if (workspaces.isError) {
    return (
      <CopyError
        message={userFacingError(
          workspaces.error,
          t.workspacesFailed,
        )}
      />
    );
  }
  if (list && list.length === 0) {
    return (
      <CopyError message={t.noWorkspace} />
    );
  }
  if (copying || !list) return <Loader />;

  const only = list.length === 1;
  return (
    <MarketingPage>
      <BrandNotice
        title={only ? t.copyThis : t.copyWhere}
        actions={
          <ul className="m-0 flex w-full list-none flex-col gap-2 p-0">
            {list.map((workspace) => (
              <li key={workspace.id}>
                <WbButton
                  variant={only ? "primary" : "ghost"}
                  className="w-full justify-center"
                  onClick={() => copyInto(workspace)}
                >
                  <span className="truncate">
                    {only ? t.copyTo(workspace.name) : workspace.name}
                  </span>
                </WbButton>
              </li>
            ))}
          </ul>
        }
      >
        {t.body}
      </BrandNotice>
    </MarketingPage>
  );
}

function CopyError({ message }: { message: string }) {
  const t = copyDemoMessages();
  return (
    <MarketingPage>
      <BrandNotice
        title={t.errorTitle}
        actions={
          <WbButton asChild variant="primary">
            <Link to="/">{t.goHome}</Link>
          </WbButton>
        }
      >
        {message}
      </BrandNotice>
    </MarketingPage>
  );
}

export default CopyDemoPage;
