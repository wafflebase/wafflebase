// Run in every page of the iOS app, before the page's own scripts.
//
// The iOS app has one window, and WKWebView on iOS has no new-window hook
// for it to use (`on_new_window` is macOS-only in wry), so a `window.open`
// or a `target="_blank"` link would do nothing. Both become a navigation of
// this window instead, which goes through the same `on_navigation` policy as
// any other: the chosen server's pages load here, anything else opens in
// the system browser.
(() => {
  const navigate = (raw) => {
    let url;
    try {
      url = new URL(String(raw), document.baseURI);
    } catch {
      return;
    }
    if (url.protocol === "javascript:") return;
    window.location.assign(url.href);
  };

  // `null` is what a blocked popup returns, so callers already handle it.
  window.open = function open(url) {
    if (url !== undefined && url !== null && String(url) !== "") {
      navigate(url);
    }
    return null;
  };

  // Bubble phase, so a page handler that already took the click
  // (`preventDefault`) keeps it.
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const link =
      event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link || link.hasAttribute("download")) return;
    const name = (link.getAttribute("target") || "").toLowerCase();
    if (["", "_self", "_top", "_parent"].includes(name)) return;
    // A name that is one of this page's frames targets that frame, not a
    // new window.
    if (name !== "_blank" && window.frames[name]) return;
    event.preventDefault();
    navigate(link.href);
  });
})();
