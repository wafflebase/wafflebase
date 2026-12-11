# Download progress — lessons

- On iOS, `dirs::download_dir()` resolves inside the app container; a file
  saved there "succeeds" yet the user can never find it. Check where a
  platform path actually lands before trusting a success log.
