import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { IconAlertTriangle } from "@tabler/icons-react";

import {
  fetchAuthorizeRequest,
  submitAuthorizeDecision,
  uriHost,
  type OAuthAuthorizeRequest,
  type OAuthScope,
} from "@/api/oauth";
import { isAuthExpiredError } from "@/api/auth";
import { HttpError } from "@/api/http-error";
import { Loader } from "@/components/loader";
import { WaffleLogo } from "@/components/waffle-logo";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WbButton } from "@/app/home/primitives/wb-button";
import { useBrandFonts } from "@/lib/brand-fonts";
import { useBrandGround } from "@/app/home/brand-ground";
import { setPageTitle } from "@/lib/page-title";

type Access = "read" | "write";

/**
 * Whether this page is being shown inside a frame. The consent decision is
 * one click, so a page that can be framed can be clickjacked into granting
 * access. The design asks for `frame-ancestors 'none'`, but the frontend is
 * static hosting with no response headers of ours, so the page refuses to
 * render its controls in a frame instead. A cross-origin `window.top` still
 * compares; the `try` is for engines that throw on any touch of it.
 */
function isFramed(): boolean {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
}

/** A refusal the user can only answer by starting over from the app. */
function isGoneError(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    (error.status === 400 || error.status === 404 || error.status === 410)
  );
}

/**
 * `/oauth/consent?request=<id>`: where an agent's "Connect Wafflebase"
 * lands (docs/design/remote-mcp.md § Consent-page contract). Never
 * automatic: it names the app and where the browser will be sent, and the
 * user picks one workspace and an access level, read-only unless they
 * choose otherwise. Signed-out visitors reach it through `PrivateRoute`,
 * which carries this exact URL through sign-in.
 */
export default function ConsentPage() {
  const [searchParams] = useSearchParams();
  const requestId = searchParams.get("request") ?? "";
  const [framed] = useState(isFramed);
  useBrandFonts();
  useBrandGround();

  useEffect(() => {
    setPageTitle("Connect an app — Wafflebase");
  }, []);

  const request = useQuery({
    queryKey: ["oauth", "authorize-request", requestId],
    queryFn: () => fetchAuthorizeRequest(requestId),
    enabled: !!requestId && !framed,
    retry: false,
    // A pending request is single-use and short-lived; never show a stale one.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  let body: ReactNode;
  if (framed) {
    body = (
      <Notice title="Open this page directly">
        For your security, connecting an app can't be done inside another
        page. Open Wafflebase in its own tab and try again.
      </Notice>
    );
  } else if (!requestId) {
    body = <GoneNotice />;
  } else if (request.isPending) {
    return <Loader />;
  } else if (request.isError) {
    if (isAuthExpiredError(request.error)) return <Loader />;
    body = isGoneError(request.error) ? (
      <GoneNotice />
    ) : (
      <Notice
        title="Couldn't load this request"
        action={
          <WbButton variant="primary" onClick={() => void request.refetch()}>
            Try again
          </WbButton>
        }
      >
        Wafflebase couldn't be reached. Check your connection and try again.
      </Notice>
    );
  } else {
    body = <ConsentForm request={request.data} />;
  }

  return (
    <div className="flex min-h-app flex-col bg-[color:var(--wb-bg)] text-[color:var(--wb-ink)]">
      <header className="px-4 py-3.5 md:px-12">
        <div className="mx-auto flex max-w-[1200px] items-center">
          <span className="wordmark inline-flex items-center gap-2.5 text-[19px]">
            <WaffleLogo size={28} />
            Wafflebase
          </span>
        </div>
      </header>
      <main className="flex flex-1 items-start justify-center px-4 py-6 md:items-center md:py-12">
        <div className="w-full max-w-[440px] rounded-2xl border border-[color:var(--wb-rule)] bg-[color:var(--wb-paper)] px-5 py-6 shadow-[0_1px_0_rgba(42,30,18,0.04),0_30px_60px_-32px_rgba(42,30,18,0.22)] md:px-8 md:py-8">
          {body}
        </div>
      </main>
    </div>
  );
}

function Notice({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <h1 className="m-0 font-display text-[24px] font-semibold tracking-[-0.02em] text-balance">
        {title}
      </h1>
      <p className="m-0 text-[15px] leading-[1.55] text-pretty text-[color:var(--wb-sub)]">
        {children}
      </p>
      {action && <div className="mt-2 flex flex-wrap gap-3">{action}</div>}
    </div>
  );
}

function GoneNotice() {
  return (
    <Notice
      title="This request has expired"
      action={
        <WbButton asChild variant="ghost">
          <Link to="/">Go to Wafflebase</Link>
        </WbButton>
      }
    >
      Connection requests last a few minutes and work once. Go back to the
      app you were connecting and start again.
    </Notice>
  );
}

function ConsentForm({ request }: { request: OAuthAuthorizeRequest }) {
  const { client, workspaces } = request;
  const canWrite = request.requestedScopes.includes("write");
  const [workspaceId, setWorkspaceId] = useState(workspaces[0]?.id ?? "");
  const [access, setAccess] = useState<Access>("read");
  const clientHost = uriHost(client.uri);

  const decide = useMutation({
    mutationFn: (approve: boolean) =>
      submitAuthorizeDecision(
        approve
          ? {
              requestId: request.id,
              approve: true,
              workspaceId,
              scopes: (access === "write" && canWrite
                ? ["read", "write"]
                : ["read"]) satisfies OAuthScope[],
            }
          : { requestId: request.id, approve: false },
      ),
    onSuccess: ({ redirectUrl }) => window.location.assign(redirectUrl),
  });

  // Once answered, the page only waits for the browser to leave.
  const busy = decide.isPending || decide.isSuccess;
  const noWorkspace = workspaces.length === 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        {client.logoUri && /^https:\/\//i.test(client.logoUri) && (
          <img
            src={client.logoUri}
            alt=""
            referrerPolicy="no-referrer"
            className="size-11 shrink-0 rounded-lg border border-[color:var(--wb-rule)] object-cover"
          />
        )}
        <div className="min-w-0">
          <h1 className="m-0 font-display text-[22px] leading-tight font-semibold tracking-[-0.02em] text-balance break-words">
            {client.name} wants to access your Wafflebase
          </h1>
          {client.uri && clientHost && (
            <a
              href={client.uri}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[13px] break-all text-[color:var(--wb-sub)] underline underline-offset-2 hover:text-[color:var(--wb-ink)]"
            >
              {clientHost}
            </a>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-[color:var(--wb-rule)] px-3 py-2.5 text-[14px]">
        <span className="text-[color:var(--wb-sub)]">
          After you decide, you'll be sent to
        </span>{" "}
        <strong className="font-code break-all" data-testid="redirect-host">
          {client.redirectHost}
        </strong>
      </div>

      {client.loopbackOnly && (
        <div
          role="note"
          className="flex gap-2.5 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-[14px] leading-snug"
        >
          <IconAlertTriangle
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-warning"
          />
          <p className="m-0">
            This app runs on your computer. Only approve if you just started
            it yourself.
          </p>
        </div>
      )}

      {noWorkspace ? (
        <p className="m-0 text-[14px] text-[color:var(--wb-sub)]">
          You need a workspace before you can connect an app.{" "}
          <Link to="/" className="underline underline-offset-2">
            Create one
          </Link>
          , then start the connection again.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <label
              id="consent-workspace-label"
              className="text-[14px] font-medium"
            >
              Workspace
            </label>
            <Select
              value={workspaceId}
              onValueChange={setWorkspaceId}
              disabled={busy}
            >
              <SelectTrigger
                aria-labelledby="consent-workspace-label"
                className="w-full bg-[color:var(--wb-paper)]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {workspaces.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="m-0 text-[13px] text-[color:var(--wb-sub)]">
              {client.name} can only see this workspace.
            </p>
          </div>

          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="mb-2 p-0 text-[14px] font-medium">Access</legend>
            <RadioGroup
              value={access}
              onValueChange={(v) => setAccess(v as Access)}
              disabled={busy}
              className="gap-2"
            >
              <AccessOption
                value="read"
                title="Read only"
                description="Search and read documents, sheets, slides, notes and chat. Nothing is changed."
              />
              {canWrite && (
                <AccessOption
                  value="write"
                  title="Read and write"
                  description="Also create and edit documents, and send chat messages on your behalf."
                />
              )}
            </RadioGroup>
          </fieldset>
        </>
      )}

      {decide.isError && (
        <p role="alert" className="m-0 text-[14px] text-destructive">
          {isGoneError(decide.error)
            ? "This request has expired. Go back to the app and start again."
            : "Couldn't send your answer. Try again."}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <WbButton
          variant="ghost"
          disabled={busy}
          onClick={() => decide.mutate(false)}
        >
          Deny
        </WbButton>
        <WbButton
          variant="primary"
          disabled={busy || noWorkspace || !workspaceId}
          onClick={() => decide.mutate(true)}
        >
          {busy && decide.variables ? "Connecting…" : "Approve"}
        </WbButton>
      </div>

      <p className="m-0 text-[12.5px] leading-snug text-[color:var(--wb-sub)]">
        You can disconnect {client.name} at any time in Settings → Connected
        apps.
      </p>
    </div>
  );
}

function AccessOption({
  value,
  title,
  description,
}: {
  value: Access;
  title: string;
  description: string;
}) {
  const id = `consent-access-${value}`;
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer gap-3 rounded-lg border border-[color:var(--wb-rule)] px-3 py-2.5 has-[[data-state=checked]]:border-[color:var(--wb-syrup)] has-[[data-state=checked]]:bg-[color:var(--wb-syrup)]/5"
    >
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <span className="flex flex-col gap-0.5">
        <span className="text-[14px] font-medium">{title}</span>
        <span className="text-[13px] leading-snug text-[color:var(--wb-sub)]">
          {description}
        </span>
      </span>
    </label>
  );
}
