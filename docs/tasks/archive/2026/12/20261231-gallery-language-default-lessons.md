# Lessons — default language of the public gallery

- Node has `navigator.languages` too, and it is the machine's. A `dom-free` test
  that reaches the browser's language must mock it, or it fails on a Korean Mac.

Self-review round 1: nothing blocking. Fixed the onboarding design doc and two
thin Korean tests. Disputed: "an older backend rejects `locale`"; the API has
taken it since 2026-12-21 and production answers 200.
