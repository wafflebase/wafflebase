# Reviewer sign-in — lessons

- A "login" that only refuses new sign-ins is not temporary: sessions,
  refresh tokens, connector tokens and API keys all outlive it. Put the
  expiry check on every path that accepts an identity, and keep it a string
  compare for everyone the feature does not concern.
- `LoginForm` rendered a `<form>` root; a real form inside it would nest
  forms. Check the parent element before adding a native form post.
- A default parameter swallows an explicit `undefined` in a test helper; use
  `null` as the "absent" sentinel.
