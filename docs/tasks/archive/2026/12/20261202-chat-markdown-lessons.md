# Chat markdown — Lessons

Paired with [20261202-chat-markdown-todo.md](20261202-chat-markdown-todo.md).

- A property test against the old behaviour finds the real seams fast:
  comparing `chatLinks` with the old linkifier surfaced cross-line mention
  tokens, links glued after a token, and named-link urls ending at `)`.
  Run it with several seeds and 10× the iterations before settling the
  excuses it allows, then commit the small, fast version.
- "Mentions read from the masked body" is not enough for agreement: a bare
  URL or a named link can swallow a token the regex would still find.
  Derive server-side mention ids from the same AST the renderer draws.
- Rendering that mutates a counter (`seen`, for picking cards) must build
  elements with plain calls in body order, never via child components,
  whose render order React decides.
