import { useCallback, useEffect, useRef, useState } from "react";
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

const COPY_FAILED =
  "Wafflebase couldn't copy the demo. Check your connection and try again.";

/**
 * Copies a homepage demo document into the visitor's workspace — the end of
 * "Copy to my workspace" on the live demo (docs/design/onboarding.md §5).
 *
 * Reached as `/demo/copy?token=<share token>`, usually straight out of
 * sign-in (`/login?returnTo=/demo/copy?token=…`). With one workspace it
 * copies at once; with several it asks which. Unlike an invite, copying on
 * load is safe: the backend copies only its own demo documents, into a
 * workspace the caller already belongs to, so a link someone else sends can
 * at worst add a demo copy to your own workspace.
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
  // One POST per visit: StrictMode runs the auto-copy effect twice, and a
  // second click on the picker while the first copy is in flight would make
  // two documents.
  const started = useRef(false);

  const copyInto = useCallback(
    (workspace: Workspace) => {
      if (started.current) return;
      started.current = true;
      setCopying(true);
      copyDemoDocument(token, workspace.id)
        .then((doc) => {
          toast.success(`Copied to ${workspace.name}`);
          navigate(getDocumentPath(doc), { replace: true });
        })
        .catch((err) => {
          setCopying(false);
          // `fetchWithAuth` has already sent an expired session to sign in.
          if (isAuthExpiredError(err)) return;
          setError(userFacingError(err, COPY_FAILED));
        });
    },
    [token, navigate],
  );

  const list = workspaces.data;
  useEffect(() => {
    if (list?.length === 1) copyInto(list[0]);
  }, [list, copyInto]);

  if (!token) {
    return <CopyError message="This link doesn't name a demo to copy." />;
  }
  if (error) return <CopyError message={error} />;
  if (workspaces.isError) {
    return (
      <CopyError
        message={userFacingError(
          workspaces.error,
          "Wafflebase couldn't load your workspaces. Check your connection and try again.",
        )}
      />
    );
  }
  if (list && list.length === 0) {
    return (
      <CopyError message="You don't have a workspace to copy the demo into yet." />
    );
  }
  if (copying || !list || list.length === 1) return <Loader />;

  return (
    <MarketingPage>
      <BrandNotice
        title="Copy to which workspace?"
        actions={
          <ul className="m-0 flex w-full list-none flex-col gap-2 p-0">
            {list.map((workspace) => (
              <li key={workspace.id}>
                <WbButton
                  variant="ghost"
                  className="w-full justify-center"
                  onClick={() => copyInto(workspace)}
                >
                  <span className="truncate">{workspace.name}</span>
                </WbButton>
              </li>
            ))}
          </ul>
        }
      >
        You get your own editable copy. The demo stays as it is.
      </BrandNotice>
    </MarketingPage>
  );
}

function CopyError({ message }: { message: string }) {
  return (
    <MarketingPage>
      <BrandNotice
        title="Couldn't copy the demo"
        actions={
          <WbButton asChild variant="primary">
            <Link to="/">Go to Wafflebase</Link>
          </WbButton>
        }
      >
        {message}
      </BrandNotice>
    </MarketingPage>
  );
}

export default CopyDemoPage;
