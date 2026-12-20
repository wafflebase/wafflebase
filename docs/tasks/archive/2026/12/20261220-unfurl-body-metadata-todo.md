# Chat unfurl: read metadata outside `<head>`

Production smoke after turning unfurl on (devops#441): a Next.js App Router
page (clipcreators.naver.com) yields `none`. For non-allowlisted user agents
Next.js streams `<title>` / `og:*` into `<body>` (`htmlLimitedBots`), and
`parseHtmlMeta` stops at `</head>` / `<body>`. GitHub links work.

## Direction (from research)

- Every surveyed unfurler (Mastodon, Synapse, Zulip, Mattermost, Rocket.Chat,
  metascraper, open-graph-scraper, summaly) reads the whole fetched document
  up to a byte cap; none stops at `</head>`. Facebook only requires tags in
  the first 1 MB.
- Body metadata is a whole-section fallback, used only when `<head>` has no
  title and no `og:*` / `twitter:*`: a body can hold user-written content,
  so it never fills keys into a site's own card (self-review round 1).
- Do not change the User-Agent to borrow an allowlisted token (Slackbot,
  facebookexternalhit): impersonation, site-configurable, and bot managers
  verify those names.

## Plan

- [x] `html-meta.ts`: read past `</head>`; head section, else body
      section; skip `<meta>`/`<title>` in `<svg>`, `<math>`, `<template>`
- [x] `html-meta.spec.ts`: Next.js streaming shape, head card wins whole,
      head title blocks body, empty head title falls back, foreign content
- [x] `fetch-preview.ts`: comments
- [x] `chat-unfurl.service.ts`: log `failed` reason and both `none` paths,
      host only
- [x] Design doc `chat-link-previews.md` § Fetch, § Async fetch, Risks
- [x] Local check: the naver URL yields `ok` via `fetchLinkPreview`
- [x] `pnpm backend test`, backend eslint, self-review (3 rounds)
- [x] PR (#1339)

## Review
- Self-review ran 3 rounds (bound). Rounds 1–2 tightened the body fallback
  to a whole-section, body-top-only rule; round 3 added a discriminating
  foreign-content test. Known limitation: unsanitized raw user HTML on a
  linked Next.js page can still steer its card.
- Local `fetchLinkPreview`: the production naver page and GitHub both
  yield `ok` with title and image.
