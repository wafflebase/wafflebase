# Account Deletion — Lessons

- Deleting a user is a question per foreign key, and the migrations answer
  it, not the schema's optionality: grep `REFERENCES "User"` for `RESTRICT`.
  Seven required creator columns would have turned the delete into a 500.
- A stateless JWT is not revoked by deleting what it names. Revocation needs
  a check on the read side (`JwtStrategy`), not a write on the delete side.
- Prove FK behavior against a real database. The e2e helpers' `clearDatabase`
  wipes every row, so point `DATABASE_URL` at a scratch database created for
  the run, never the dev DB.
- Nest DI reads `design:paramtypes`: a constructor parameter typed as
  `Pick<Service, ...>` emits `Object` and cannot be injected. Type it as the
  class and cast in tests.
- `src/user` may not import `src/auth` (architecture lint). A user-facing
  endpoint that needs the guard and the cookies belongs in `src/auth`.
