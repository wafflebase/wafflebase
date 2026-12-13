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
