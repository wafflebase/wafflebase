import type { PrismaService } from '../database/prisma.service';

/**
 * Who may create an account on this server (`docs/design/oidc-login.md`
 * § Sign-up limits). `SIGNUP_MODE=open|invite` and `SIGNUP_ALLOWED_DOMAINS`;
 * setting either restricts sign-up. Only creation is limited: an existing
 * user always signs in.
 *
 * `UserService.createUserWithWorkspace` is the one place that asks, so every
 * provider passes through here.
 */

/** Creating the account was refused by the server's sign-up settings. */
export class SignUpRestrictedError extends Error {
  constructor() {
    super('Sign-up on this server is restricted.');
    this.name = 'SignUpRestrictedError';
  }
}

/**
 * Why this account may be created, beyond its verified address. The default,
 * nothing, is the strictest: a caller that forgets to say is refused on a
 * restricted server, never admitted.
 */
export interface SignUpAdmission {
  /** An invite token the person presented. Looked up here, never trusted. */
  inviteToken?: string | null;
  /**
   * The operator named this very account in the server's configuration
   * (`LOCAL_ADMIN_EMAIL`, `REVIEW_LOGIN_ACCOUNTS`).
   */
  operatorConfigured?: boolean;
}

export interface SignUpPolicy {
  restricted: boolean;
  /** Lower-case ASCII, matched exactly: a subdomain is another domain. */
  domains: ReadonlySet<string>;
}

type Env = Record<string, string | undefined>;

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const DOMAIN = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`);
const ASCII = /^[\x21-\x7e]+$/;

/** Lower-cased, or null for anything that is not a plain ASCII host name. */
function normalizeDomain(raw: string): string | null {
  // ASCII first: lower-casing maps some other letters onto ASCII ones.
  if (!ASCII.test(raw)) return null;
  const domain = raw.toLowerCase();
  return DOMAIN.test(domain) ? domain : null;
}

/** The domain of an address: the part after its last `@`. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  return at > 0 ? normalizeDomain(email.slice(at + 1)) : null;
}

/**
 * Read the settings. Throws on anything it does not understand, and
 * `UserModule` reads them at boot: guessing would leave a server open whose
 * operator believes it is closed.
 */
export function signUpPolicy(env: Env = process.env): SignUpPolicy {
  const mode = (env.SIGNUP_MODE ?? '').trim().toLowerCase() || 'open';
  if (mode !== 'open' && mode !== 'invite') {
    throw new Error('SIGNUP_MODE must be "open" or "invite"');
  }

  const raw = (env.SIGNUP_ALLOWED_DOMAINS ?? '').trim();
  const domains = new Set<string>();
  if (raw) {
    for (const part of raw.split(',').map((p) => p.trim())) {
      if (!part) continue;
      const domain = normalizeDomain(part);
      if (!domain) {
        throw new Error(
          'SIGNUP_ALLOWED_DOMAINS must list plain domains separated by ' +
            `commas, such as "example.com"; cannot read ${JSON.stringify(part)}`,
        );
      }
      domains.add(domain);
    }
    if (domains.size === 0) {
      throw new Error('SIGNUP_ALLOWED_DOMAINS is set but names no domain');
    }
  }
  return { restricted: mode === 'invite' || domains.size > 0, domains };
}

/**
 * Whether `token` is a workspace invite that still works. One made by a
 * suspended account does not: otherwise a person could prepare their own way
 * back in.
 */
export async function isLiveInvite(
  prisma: Pick<PrismaService, 'workspaceInvite'>,
  token: unknown,
): Promise<boolean> {
  if (typeof token !== 'string' || !token) return false;
  const invite = await prisma.workspaceInvite.findUnique({
    where: { token },
    select: { expiresAt: true, creator: { select: { disabledAt: true } } },
  });
  return (
    !!invite &&
    (!invite.expiresAt || invite.expiresAt > new Date()) &&
    !invite.creator.disabledAt
  );
}

/**
 * Throws `SignUpRestrictedError` unless this account may be created. An
 * unproven address says nothing about where somebody works, so its domain
 * counts only when `emailVerified`.
 */
export async function assertSignUpAllowed(
  prisma: Pick<PrismaService, 'workspaceInvite'>,
  account: { email: string; emailVerified: boolean },
  admission: SignUpAdmission,
): Promise<void> {
  const policy = signUpPolicy();
  if (!policy.restricted || admission.operatorConfigured) return;
  if (account.emailVerified) {
    const domain = emailDomain(account.email);
    if (domain && policy.domains.has(domain)) return;
  }
  if (await isLiveInvite(prisma, admission.inviteToken)) return;
  throw new SignUpRestrictedError();
}
