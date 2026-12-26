# Mobile app experience — lessons

Paired with [`20261226-mobile-app-experience-todo.md`](20261226-mobile-app-experience-todo.md).

- **Measure the web view before trusting an audit.** Agents reading code all
  proposed `innerHeight - visualViewport.height`; on the simulator both shrink
  together once WebKit has scrolled the page, and the inset reads 0.
- **A probe page inside the shipped shell settles web view questions in
  minutes.** Point the app's `server.json` at a local page that logs
  `visualViewport` and drive it with real touches.
- **A synthetic tap that logs nothing is not a negative result.** Relaunching
  with `simctl` lost the input channel; the first "no zoom" readings were
  taps that never landed. Require a positive event before reading a zero.
