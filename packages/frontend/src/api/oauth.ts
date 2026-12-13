import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import { seg } from "./url";

/**
 * Client for the OAuth authorization server's browser-facing routes
 * (docs/design/remote-mcp.md § Consent-page contract): the consent page an
 * agent's sign-in lands on, and the connected-apps list in account settings.
 * The protocol endpoints (`/oauth/token`, `/oauth/register`, …) are called by
 * the agents themselves, never by this app.
 */
const BASE = `${import.meta.env.VITE_BACKEND_API_URL}/oauth`;

export type OAuthScope = "read" | "write";

export interface OAuthClientInfo {
  id: string;
  name: string;
  uri: string | null;
  logoUri: string | null;
  /** Where the browser goes after the decision; the page names it. */
  redirectHost: string;
  /** Every redirect URI is a loopback address: the app runs locally. */
  loopbackOnly: boolean;
}

export interface OAuthAuthorizeRequest {
  id: string;
  client: OAuthClientInfo;
  requestedScopes: OAuthScope[];
  workspaces: { id: string; name: string }[];
  expiresAt: string;
}

export type OAuthDecision =
  | {
      requestId: string;
      approve: true;
      workspaceId: string;
      scopes: OAuthScope[];
    }
  | { requestId: string; approve: false };

export interface OAuthGrant {
  id: string;
  clientId: string;
  clientName: string;
  clientUri: string | null;
  workspaceId: string;
  workspaceName: string;
  scopes: OAuthScope[];
  createdAt: string;
  lastUsedAt: string | null;
}

/** The pending authorization request the consent page shows. */
export async function fetchAuthorizeRequest(
  id: string,
): Promise<OAuthAuthorizeRequest> {
  const res = await fetchWithAuth(`${BASE}/authorize/requests/${seg(id)}`);
  await assertOk(res, "Couldn't load this sign-in request");
  return res.json();
}

/**
 * Records the user's answer. Both an approval and a denial come back with
 * the URL to send the browser to: the agent's redirect URI carrying either
 * a code or `error=access_denied`.
 */
export async function submitAuthorizeDecision(
  decision: OAuthDecision,
): Promise<{ redirectUrl: string }> {
  const res = await fetchWithAuth(`${BASE}/authorize/decision`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(decision),
  });
  await assertOk(res, "Couldn't send your answer");
  return res.json();
}

/** The apps the signed-in user has connected, across workspaces. */
export async function fetchOAuthGrants(): Promise<OAuthGrant[]> {
  const res = await fetchWithAuth(`${BASE}/grants`);
  await assertOk(res, "Couldn't load your connected apps");
  return res.json();
}

/** Disconnects an app: its tokens stop working right away. */
export async function revokeOAuthGrant(id: string): Promise<void> {
  const res = await fetchWithAuth(`${BASE}/grants/${seg(id)}`, {
    method: "DELETE",
  });
  await assertOk(res, "Couldn't disconnect the app");
}

/** "Read only" or "Read & write", for a grant's or a request's scopes. */
export function accessLabel(scopes: readonly OAuthScope[]): string {
  return scopes.includes("write") ? "Read & write" : "Read only";
}

/** The host of a client URI for display, or null if it isn't a URL. */
export function uriHost(uri: string | null | undefined): string | null {
  if (!uri) return null;
  try {
    return new URL(uri).host || null;
  } catch {
    return null;
  }
}
