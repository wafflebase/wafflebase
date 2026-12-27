/**
 * Methods the auth webhook gates. Not `CreateRevision`: Yorkie sends it with
 * no document, so registering it denies the document's owner too (README
 * § Yorkie auth webhook).
 */
export const AUTH_WEBHOOK_METHODS = [
  'AttachDocument',
  'PushPull',
  'Watch',
  'DetachDocument',
  'Broadcast',
  'RemoveDocument',
  'ListRevisions',
  'GetRevision',
  'RestoreRevision',
];

const EVENT_WEBHOOK_EVENTS = ['DocumentRootChanged'];
const ATTEMPTS = 60;
const RETRY_DELAY_MS = 2000;

/** Yorkie answered and refused; asking again gives the same answer. */
class RefusedError extends Error {}

export type YorkieKeys = {
  secretKey: string;
  /** Signs webhooks in Yorkie versions that no longer use `secretKey`. */
  webhookSigningKey?: string;
};

type Project = { id: string } & YorkieKeys;

export type YorkieProvisionOptions = {
  rpcAddr: string;
  adminUser: string;
  adminPassword: string;
  /** This backend's address as the Yorkie server reaches it. */
  webhookBaseUrl: string;
  project?: string;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Point the Yorkie project's webhooks at this backend and return the
 * project's keys, which sign them. Yorkie generates the keys on its first
 * start, so a one-command install cannot know them beforehand. Safe to
 * run on every start and from several replicas at once.
 */
export async function provisionYorkie({
  rpcAddr,
  adminUser,
  adminPassword,
  webhookBaseUrl,
  project: name = 'default',
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}: YorkieProvisionOptions): Promise<YorkieKeys> {
  for (let attempt = 1; ; attempt++) {
    try {
      const { token } = await call<{ token: string }>(rpcAddr, 'LogIn', {
        username: adminUser,
        password: adminPassword,
      });
      const { project } = await call<{ project: Project }>(
        rpcAddr,
        'GetProject',
        { name },
        token,
      );
      await call(
        rpcAddr,
        'UpdateProject',
        {
          id: project.id,
          fields: {
            authWebhookUrl: `${webhookBaseUrl}/internal/yorkie/auth`,
            authWebhookMethods: { methods: AUTH_WEBHOOK_METHODS },
            eventWebhookUrl: `${webhookBaseUrl}/internal/yorkie/events`,
            eventWebhookEvents: { events: EVENT_WEBHOOK_EVENTS },
          },
        },
        token,
      );
      const { secretKey, webhookSigningKey } = project;
      return { secretKey, webhookSigningKey };
    } catch (error) {
      if (error instanceof RefusedError || attempt === ATTEMPTS) throw error;
      // Still starting: a container start order is not a readiness order.
      await sleep(RETRY_DELAY_MS);
    }
  }
}

async function call<T>(
  rpcAddr: string,
  method: string,
  body: object,
  token?: string,
): Promise<T> {
  const res = await fetch(`${rpcAddr}/yorkie.v1.AdminService/${method}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return (await res.json()) as T;
  const { message } = (await res.json().catch(() => ({}))) as {
    message?: string;
  };
  const text = `Yorkie ${method} failed: ${res.status} ${message ?? ''}`.trim();
  // 404: the default project may not exist yet on Yorkie's first start.
  const settled = res.status < 500 && res.status !== 404;
  throw settled ? new RefusedError(text) : new Error(text);
}
