# Template improvements — lessons

- Route design-doc edits to one integrator: seven agents each "noting"
  doc changes kept the docs coherent and conflict-free.
- Forward cross-agent findings live (C found wide sheets cropped; D fixed
  framing mid-run) instead of waiting for integration.
- A guard on the destructive helper beats a rule in the docs: the dev DB
  wipe came through `.env` loading, which no fallback removal would catch.
- Round 1: test-adequacy — sheetFormatProblems was only ever seen returning []; sheet-format.spec.ts now shows each rule failing on purpose.
- Round 2: test-adequacy (clearDatabase's own guard untested → fake-client test, mutation-checked) fixed; blast-radius (docker lane lacks wafflebase_test) disputed — migrate deploy creates it, reproduced; comment added.
- Round 3 (bound): fixed the tautological hash test (pinned to a hash computed at b4e9ebeeb) and added an e2e sending timeZone through the real ValidationPipe; blast-radius on the docker lane re-raised despite the rebuttal — left disputed in the PR body.
