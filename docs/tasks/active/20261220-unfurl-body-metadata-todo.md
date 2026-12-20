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
- Keep first-value-wins: head comes first in the document, so head values
  still win and body values only fill missing keys.
- Do not change the User-Agent to borrow an allowlisted token (Slackbot,
  facebookexternalhit): impersonation, site-configurable, and bot managers
  verify those names.

## Plan

- [ ] `html-meta.ts`: no pause at `<body>` / `</head>`; ignore `<title>`
      inside `<svg>` and `<template>`
- [ ] `html-meta.spec.ts`: flip the two stop tests; add Next.js streaming
      shape, head-wins, svg title in body
- [ ] `fetch-preview.ts`: comments (512 KB covers the document we parse)
- [ ] `chat-unfurl.service.ts`: log `failed` reason and `none`, host only
- [ ] Design doc `chat-link-previews.md` § Fetch and logging lines
- [ ] Local check: the naver URL yields `ok` via `fetchLinkPreview`
- [ ] `pnpm backend test`, backend eslint, PR

## Review
