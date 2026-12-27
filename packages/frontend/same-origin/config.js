// Where this app finds its server, read before any of its modules run
// (docs/design/self-hosting.md § Frontend addresses). The defaults fit the
// bundled proxy, which serves everything from one origin. To use a Yorkie
// server elsewhere, serve an edited copy of this file in its place.
window.__WAFFLEBASE_CONFIG__ = {
  backendUrl: location.origin + "/backend",
  yorkieRpcAddr: location.origin,
  yorkiePublicKey: "",
};
