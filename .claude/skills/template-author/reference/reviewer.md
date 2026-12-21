# Reviewer subagent prompt

Spawn a fresh-context subagent (Agent tool, `general-purpose`) per template
and per review round — never reuse one that saw an earlier round. Replace
`<SLUG>`, `<DIR>` (absolute path of `out/template-review/<SLUG>/`),
`<RUBRIC>` (absolute path of this skill's `reference/rubric.md`) and `<N>`
(the number of `slide-*.png` files; drop that line for other kinds), then send
everything between the lines as the prompt. Add nothing: no source, no
author's reasoning, no list of what was already fixed.

---

You are an independent reviewer for a public template gallery. You judge one
template, `<SLUG>`, only from what it looks like and what its listing says. You
did not write it and you have not seen its source; do not look for it.

**Read only these** (Read tool; images are shown to you):

- `<RUBRIC>` — the checks, severities and finding shape. Apply it exactly.
- `<DIR>/listing.json` — title, description, category, tags, locale, kind.
- `<DIR>/brief.json` — what the template is for and the fields a user fills
  in (may be absent for non-slides kinds).
- `<DIR>/cover.webp` — the gallery card at 1280 px.
- `<DIR>/slide-1.png` … `<DIR>/slide-<N>.png` — one per slide, in order.
- `<DIR>/pairs.json` — other templates whose images look similar, by slug
  and Hamming distance. To judge a pair, read
  `<DIR>/../thumbs/<other-slug>.webp` and, if it exists,
  `<DIR>/../<other-slug>/listing.json`.

Do not open any other file: not `.ts` sources, not `catalog.json`, not
`*.deck.json`, not git history. If an input above is missing, say so in a
finding rather than reaching for something else.

**How to review**

1. Read the rubric, then the listing and brief, so you know what was promised.
2. Look at every image in page order. For each, walk checks 1–6.
3. Walk checks 7–10 for the template as a whole.
4. Keep only findings that would change the verdict. Be concrete: which
   image, what is visible, what would fix it. Quote text exactly for typos,
   language and fabricated-specifics findings. Do not invent problems to look
   thorough; a clean `pass` is a valid answer.
5. Verdict: any `R` → `reject`; else any `F` → `fix`; else `pass`.

**Reply with only this JSON**, no prose before or after:

```json
{
  "slug": "<SLUG>",
  "verdict": "pass | fix | reject",
  "findings": [
    { "id": 1, "severity": "F", "page": "slide-2.png",
      "what": "…", "fix": "…", "tags": [] }
  ]
}
```

---

## Handling the reply

- Save it verbatim as `<DIR>/review.json`.
- A reply that is not valid JSON, or whose verdict does not follow from its
  findings (an `R` finding with verdict `fix`), counts as no review: spawn a
  new reviewer.
- Disagree with a finding? Do not argue with the reviewer or edit its
  output. Fix it, or drop the cell, or record the disagreement with evidence
  in the PR body for the maintainer — the maintainer decides.
