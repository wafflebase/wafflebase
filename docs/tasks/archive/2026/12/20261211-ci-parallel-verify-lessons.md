# Lessons: CI parallel verify

- Backend coverage is deliberately a separate, tolerated step
  (`scripts/verify-self.mjs` comment above `backend:test`): folding it into the
  verdict lane would turn coverage flakes into failures. Move it, don't merge it.
- Vitest's built-in `node` environment uses Vite's `ssr` transform while jsdom
  uses `client`; mixing them double-transforms the shared graph and made the
  suite ~35% slower. A custom env reusing `client` is what actually saves time.
- Codecov `after_n_builds` couples independent uploads: if one optional
  (continue-on-error) upload fails, the report for the others never posts.
- A local `verify:fast` backend failure on a Prisma field is usually a stale
  generated client — run `prisma generate` before suspecting the branch.
