# Share links on share.wafflebase.io — lessons

- The cluster's AWS Load Balancer Controller is v2.5.2, which has no ALB URL
  rewrite (`transforms` arrived in v2.14), so the host-to-path mapping lives
  in the backend rather than the ingress.
- A rewrite in `app.use` changes `req.url`, which the access log reads, but
  Sentry's HTTP instrumentation records the original `/<token>` path. Redact
  the root-level shape too, not only `/s/<token>`.
