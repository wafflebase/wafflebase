// Picks the unreachable-server page's layout before its first paint, so it
// runs as a plain script in <head>, not deferred.
//
// On iOS the shell opens its window on this page at launch, before it has
// asked the server anything (`connection::launch`), over a copy of the
// native launch screen (`configure_ios_webview`). There the page is
// transparent and draws no logo, so the launch screen's lockup shows through
// it unchanged (style.css, `data-platform="ios"`). The status below the
// lockup stays hidden while the page is the launch page (`launch` class)
// until offline.js reveals it.
//
// The launch page is the window's first page; this page reached any other
// way (after the picker, or the cached app's try) has history behind it, and
// shows its status at once, as on the desktop.
(function () {
  const shell = window.__WAFFLEBASE_DESKTOP__;
  if (!shell || shell.platform !== 'ios') return;
  const root = document.documentElement;
  root.dataset.platform = 'ios';
  if (history.length === 1) root.classList.add('launch');
})();
