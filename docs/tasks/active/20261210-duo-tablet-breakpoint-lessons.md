# Lessons: iPhone Duo tablet breakpoint

- Simulator Safari resolves `localhost` to `::1` first; Vite listens on
  IPv4 only, so open `127.0.0.1:5173`.
- An iOS app built with the iOS 26 SDK runs in an iPhone-sized window on
  the Duo's inner display; rebuild with Xcode 27.1+ to fill it.
- `simctl io screenshot` needs `--display` on the Duo (two panels) and
  returned black frames after a fold; Device Hub's own Screenshot works.
