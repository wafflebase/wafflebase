# Share links on share.wafflebase.io

Copied share links read `https://api.wafflebase.io/s/<token>`. Hand out
`https://share.wafflebase.io/<token>` instead: same backend, a host of its
own, no `/s/` prefix. Design: `docs/design/share-link-previews.md`.

## Infra (done outside this repo)

- [x] ACM certificate for `share.wafflebase.io` (DNS validation)
- [x] iwantmyname: ACM validation CNAME + `share` CNAME → the ALB
- [x] yorkie-team/devops `k8s/wafflebase`: ingress host rule + cert ARN,
      `PUBLIC_SHARE_URL` on the backend deployment (devops#436, v0.6.29)
- [x] GitHub repo variable `VITE_SHARE_LINK_URL`; frontend republished

## Code

- [x] Backend `PUBLIC_SHARE_URL`: requests on that host map `/<token>` and
      `/<token>/image` onto `/s/...`; everything else passes through
- [x] Card `og:url` / `og:image` use the share base when set
- [x] Log and Sentry redaction cover `/<uuid>` and `/<uuid>/image`
- [x] Frontend `VITE_SHARE_LINK_URL` in `shareLinkUrl`; publish workflow
- [x] Docs: design doc, backend README, frontend env notes
- [x] `pnpm verify:fast`

## Review

- `verify:fast` passes (after `pnpm install` and rebuilding the workspace
  packages; the checkout was stale, not this change).
- Backend lint shows only errors that predate this branch (`main.ts`
  `trust proxy`, `share-link.service.spec.ts`).
- Rollout order: merge → new image → devops PR (image digest, ingress
  host + cert, `PUBLIC_SHARE_URL`) → set `VITE_SHARE_LINK_URL` and
  republish the frontend. The share host is an alias of the API (every
  path reaches it), so the ingress change only needs the image for the
  short `/<token>` paths to work.

