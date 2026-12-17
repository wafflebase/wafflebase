# English + Korean i18n — lessons

- Persisted defaults (`Sheet1`, `Untitled presentation`, pivot headers) are
  document content, not UI. Translate them only at creation time.
- Parallel translation needs a glossary written before the fan-out, or each
  agent picks its own Korean term for the same concept.
- Pre-create namespace files and the registry in the foundation PR so
  parallel streams never edit the same file.
