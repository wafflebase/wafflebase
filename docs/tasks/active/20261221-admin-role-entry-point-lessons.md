# One admin role — lessons

- Removing an env var a production deployment sets is a coordinated
  change: record the devops step in the task, and make the server say so
  at boot instead of failing closed in silence.
