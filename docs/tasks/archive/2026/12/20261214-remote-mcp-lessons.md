# Remote MCP connector — lessons

- Commit shared contracts (types, stub services, module wiring, route
  tables) before fanning out parallel workstreams, so each worktree compiles
  against the same interfaces and merges only touch registration lines.
- Parallel agents share one scratchpad directory. Give every agent a
  unique file prefix (e.g. `w3-commit-msg.txt`) — W3's tree was committed
  with W1's message because both wrote `commit-msg.txt`.
- Four concurrent pre-commit `verify:fast` runs pushed load past 150 and
  tripped wall-clock assertions (core `chat-markdown` 20 ms). Have parallel
  agents stage and report, then commit serially from the orchestrator.
- Parallel workstreams that call each other's routes drift on payload
  names even with a written contract; check the caller against the real DTOs
  at integration and pin the shapes with a contract test.

## Self-review log

- Round 1 (correctness/test-adequacy weight): 9 blocking. Fixed: OAuth chat
  posts could `@channel` (added `viaToken` to `mayBroadcast`); CIMD fetch
  success/size/timeout/rebinding tests; prune filter tests; a DI wiring test
  that fails when `OAuthModule` loses `@Global`; per-route CORS so `/mcp` and
  the OAuth bearer endpoints answer any origin without credentials and expose
  `WWW-Authenticate`. Disputed with evidence: zod lockfile (root override,
  frozen install passes) and the loopback throttle bucket (XFF + trust
  proxy).
- Round 2 (design-fit weight): 6 blocking. Fixed: read_document sheet range
  now capped like sheets_read_range; mcp/a1.ts delegates to the sheets
  engine's coordinate helpers; viaToken plumbing test through
  ChatMessageService (verified it fails without the line); /oauth/authorize
  CIMD fetch no longer reflects the remote status, has a 1 min negative cache
  and a 30/min per-IP throttle, and unused CIMD clients are pruned. Disputed
  again: chat broadcast (already fixed, verifier read stale state) and the
  throttle bucket (its round-2 adjudication hit a session error).
- UI harden check (consent page, connected apps): fixed 404-on-disconnect
  showing an error; deferred: a DCR client picks its own display name, so the
  redirect host is the trustworthy signal (already shown prominently).
- Round 3 (security/docs weight): correctness and docs clean; 4 lenses still
  blocking, loop bound reached, deferred to the PR's Known limitations:
  14 of 23 MCP tools lack handler tests; revision-description contract lives
  in backend instead of @wafflebase/core; OAuth writes carry no webhook
  api-writer attribution; existing wfb_ keys gain chat list/post with no new
  scope; throttle-bucket rebuttal upheld (needs a human read).
- `pnpm add` in a workstream refreshed registry metadata and wrote new
  `deprecated:` notes (one multi-line) onto unrelated lockfile entries; the
  agent-harness lockfile reader refuses multi-line scalars, failing
  `scripts:tests` at pre-push. Rebuild the lockfile from main's copy and keep
  only the new dependency entries.
- `tsc --noEmit` on the backend resolves `@wafflebase/docs` to source
  (`node.ts`) via tsconfig paths, but `nest build` (tsconfig.build) resolves
  the package's browser `index.d.ts`; a node-only export typechecks and still
  fails `backend:build`. Run the real `backend build` before pushing.
