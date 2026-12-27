import { provisionYorkie } from './provision-yorkie';

/**
 * `node dist/selfhost/start.js`: what the self-hosted packages (Compose and
 * Helm) run in place of `dist/main`. It turns on per-document access control
 * in the Yorkie server it was given, then starts the backend in this process.
 * See docs/design/self-hosting.md.
 */
async function start(): Promise<void> {
  const env = process.env;
  const required = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`${name} is required`);
    return value;
  };

  const keys = await provisionYorkie({
    rpcAddr: required('YORKIE_RPC_ADDR'),
    adminUser: env.YORKIE_ADMIN_USER || 'admin',
    adminPassword: required('YORKIE_ADMIN_PASSWORD'),
    webhookBaseUrl: required('YORKIE_WEBHOOK_BASE_URL'),
  });
  env.YORKIE_SECRET_KEY = keys.secretKey;
  env.YORKIE_WEBHOOK_SIGNING_KEY = keys.webhookSigningKey ?? '';
  // The running backend has no use for Yorkie's administrator.
  delete env.YORKIE_ADMIN_PASSWORD;

  // Not a static import: the app reads its configuration while it loads, and
  // `main` must load its Sentry instrumentation before anything else.
  await import('../main');
}

start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
