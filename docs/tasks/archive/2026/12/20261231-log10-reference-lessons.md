# LOG10 read as a cell reference — lessons

- The coverage doc blamed "LOG + 10" and called it a parser limit. The token was
  `LOG10`, a reference, and one lexer predicate resolves it. Reproduce a
  documented limit before working around it.
- Four functions in `shifting.ts` parsed references each on their own, so whole
  columns broke in all four. They now share one rewriter, apart from
  `redirectFormula`, which maps whole cells.
