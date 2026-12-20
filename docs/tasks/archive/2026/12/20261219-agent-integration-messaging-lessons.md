# Lessons — agent integration messaging

- Directory status changes what copy may claim: "in the Claude directory" is
  true after publication; ChatGPT stays "connect as a custom MCP server" until
  its review passes.
- The homepage meta description lives in `packages/frontend/index.html`
  (plus og/twitter copies), not in `messages.ts`.
- Root shortcut scripts like `pnpm core build` are gone; build engines with
  `pnpm --filter @wafflebase/<pkg> build`. A worktree `pnpm install
  --prefer-offline` can silently leave no node_modules; check before testing.
