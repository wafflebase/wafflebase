# Quick switcher — lessons

- Parallel agents in one working tree need a written contract (types,
  context, messages) before fan-out, and disjoint file ownership per track.
- Round 1: blocked on 3 (second search Back-stepped into the first; failed doc search read as no match; duplicated document search hook). Fixed all three: replace on repeat search, error line + retry, shared useDocumentSearchQuery.
- Round 2: correctness/design-fit/docs clean; test-adequacy flagged no test for layout-independent Mod+K (e.code) → added mod-k.test.ts + provider case. blast-radius/security did not run (HTTP 429 usage limit) — rerun in round 3.
- Impeccable harden+clarify (code read; no browser login available): 13 findings. Fixed: channels/recents failures surfaced with retry, 2+ char no-results line, status roles + long-query wrap, idle hint, Home/End, phone list height, ko particles and one name (Search) for the placeholder. Deferred: phone sheet→dialog focus race (needs device), reopening after a failed DM.
- Round 3: all lenses clean except security — ?search= put typed message-search text into GA page views and Sentry URLs. Fixed: redact-url now redacts q and search (also covers the existing documents ?q=). Loop hit its 3-round bound; not forcing round 4 — noted in PR.
