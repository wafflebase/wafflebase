# Sidebar search dedupe — lessons

- When a feature gains a shell-wide entry point, audit the page-level
  entry points it subsumes in the same PR.
- Deleting a test can expose a hidden order dependency in its neighbours:
  RTL's auto-cleanup runs after a file's own afterEach, so mocks cleared
  there still collect the previous test's unmount calls.
