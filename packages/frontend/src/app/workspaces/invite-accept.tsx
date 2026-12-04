import { useState } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { acceptInvite } from "@/api/workspaces";
import { isAuthExpiredError } from "@/api/auth";
import { HttpError } from "@/api/http-error";
import { Loader } from "@/components/loader";
import { MarketingPage } from "@/app/home/marketing-page";
import { BrandNotice } from "@/app/home/primitives/brand-notice";
import { WbButton } from "@/app/home/primitives/wb-button";
import { workspaceHomePath } from "@/app/workspaces/workspace-paths";

/**
 * What to tell the invitee. The backend's own refusals ("Invite not found",
 * "Invite has expired") are written for a reader and point at the one fix,
 * a new link; anything else (a network or server failure) is developer text
 * and the link itself may be fine, so they are told to try it again instead.
 * The same split as `userFacingError`, with a recovery for each side.
 */
function inviteErrorMessage(error: unknown): string {
  if (error instanceof HttpError && error.status < 500 && error.message) {
    const sentence = /[.!?]$/.test(error.message)
      ? error.message
      : `${error.message}.`;
    return `${sentence} Ask whoever invited you for a new link.`;
  }
  return "Wafflebase couldn't be reached to accept it. Check your connection and open the link again.";
}

/**
 * Joins a workspace through an invite link, once the person says so.
 *
 * The link is opened from outside the app, often straight out of sign-in
 * (`/login?returnTo=/invite/<token>`), so accepting on load would let anyone
 * who can get a signed-in person to open a link enrol them in a workspace
 * of the sender's choosing, and learn who they are from the member list.
 * One deliberate click closes that. A refusal is a brand page with a way on
 * (`/`, their own workspace) rather than a line of red text on a blank
 * screen; the wait after the click is the app's ordinary `Loader`.
 */
export default function InviteAccept() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const join = () => {
    if (!token) return;
    setJoining(true);
    acceptInvite(token)
      .then(({ workspaceId }) =>
        navigate(workspaceHomePath(workspaceId), { replace: true }),
      )
      .catch((err) => {
        setJoining(false);
        // `fetchWithAuth` has already sent an expired session to sign in;
        // an error page painted under that redirect is stale noise.
        if (isAuthExpiredError(err)) return;
        setError(inviteErrorMessage(err));
      });
  };

  if (joining) return <Loader />;

  if (error) {
    return (
      <MarketingPage>
        <BrandNotice
          title="This invite can't be used"
          actions={
            <WbButton asChild variant="primary">
              <Link to="/">Go to Wafflebase</Link>
            </WbButton>
          }
        >
          {error}
        </BrandNotice>
      </MarketingPage>
    );
  }

  return (
    <MarketingPage>
      <BrandNotice
        title="Join this workspace?"
        actions={
          <>
            <WbButton variant="primary" onClick={join}>
              Join workspace
            </WbButton>
            <WbButton asChild variant="ghost">
              <Link to="/">Not now</Link>
            </WbButton>
          </>
        }
      >
        This link invites you to a workspace. Its members will see your name
        and email once you join.
      </BrandNotice>
    </MarketingPage>
  );
}
