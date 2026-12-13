# Remote MCP connector — lessons

- Commit shared contracts (types, stub services, module wiring, route
  tables) before fanning out parallel workstreams, so each worktree compiles
  against the same interfaces and merges only touch registration lines.
