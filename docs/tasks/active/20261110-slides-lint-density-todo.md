# Slide Lint: Density and Composition Rules — Task Tracking

Issue: [#1112](https://github.com/wafflebase/wafflebase/issues/1112)
("Deck authoring: a design-critic lane and richer visual builders") — the
lint part. Branch: `slides-lint-density`.
Design: [slides-lint.md](../../design/slides/slides-lint.md).

## Plan

- [x] `token-wrap` (warning): a wrap inside a short bracketed group, a
      number ratio, or a digit-bearing word broken mid-word; read off
      `layoutText`, not a second line breaker.
- [x] `empty-region` (info; warning from 70%): bottom empty band ≥ 45% of
      the safe area on a content slide; sparse layouts and < 3 content
      elements skipped. Thresholds as `LintOptions`.
- [x] `inset-inconsistent` (info): sibling cards whose text inset differs
      from the group median by > 8 px (`insetTolerance`).
- [x] `isBackground` moved from `overlap.ts` to `context.ts` (shared).
- [x] Register in `RULES`, `LintRuleId`, default rule list, CLI
      `LINT_RULES` (`--rules`), command / registry descriptions.
- [x] Unit tests: positive and negative cases per rule.
- [x] Seed templates: run the new rules, record counts (no baseline
      entries needed — see lessons).
- [x] Docs: deck-author.md rules table (+ plugin mirror via
      `build:plugin`), slides-lint.md, design README row.
- [x] `pnpm verify:fast` green.

## Review fixes (maintainer)

From the review panel on #1128:

- [x] `token-wrap`: a digit-bearing word counts only when ≤ 16 characters
      with no Han or kana, so unspaced CJK sentences and long URLs no
      longer warn; quoted tokens capped at 40 characters.
- [x] `inset-inconsistent`: skip text with no measurable ink (blank or
      rotated) instead of measuring the frame as a 0 inset.
- [x] Test that the default rule set runs the three new rules; tests for
      CJK/URL, `[...]`, bare ratio, the message cap and a blank card.
- [x] Barrel comments in `index.ts` / `node.ts` list all nine rules.
- [x] Seed gate unchanged: the catalogue stays clean with the new rules.
- [x] CodeRabbit follow-ups: `token-wrap` ignores spans inside URLs
      (`https://example.com/2024/12`), starts `RATIO` only at a number's
      head and bounds the word scan at 16 characters (16k-character runs:
      ~1.5 s → ~5 ms); `inset-inconsistent` ignores text painted before
      the card that covers it.
