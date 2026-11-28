// Behaviour of `src-tauri/src/mobile_new_window.js`, the iOS app's only path
// for `window.open` and `target` links (wry has no new-window hook on iOS).
// It runs against a minimal fake DOM in a fresh VM context per test, so the
// package needs no browser or DOM dependency.

import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

const SCRIPT = readFileSync(
  new URL("../src-tauri/src/mobile_new_window.js", import.meta.url),
  "utf8",
);

class Element {
  constructor(tag, attrs = {}, parent = null) {
    this.tag = tag;
    this.attrs = attrs;
    this.parent = parent;
  }
  getAttribute(name) {
    return name in this.attrs ? this.attrs[name] : null;
  }
  hasAttribute(name) {
    return name in this.attrs;
  }
  get href() {
    return new URL(this.attrs.href, "https://wafflebase.io/docs/1").href;
  }
  // Only the selector the script uses.
  closest(selector) {
    assert.equal(selector, "a[href]");
    for (let el = this; el; el = el.parent) {
      if (el.tag === "a" && el.hasAttribute("href")) return el;
    }
    return null;
  }
}

function load({ frames = {} } = {}) {
  const assigned = [];
  let onClick = null;
  const window = {
    location: { assign: (url) => assigned.push(url) },
    frames,
    open: () => "native window",
  };
  const document = {
    baseURI: "https://wafflebase.io/docs/1",
    addEventListener(type, handler, capture) {
      assert.equal(type, "click");
      assert.ok(!capture, "listens in the bubble phase");
      onClick = handler;
    },
  };
  vm.runInNewContext(SCRIPT, { window, document, Element, URL, String });

  const click = (target, init = {}) => {
    const event = {
      target,
      button: 0,
      defaultPrevented: false,
      ...init,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    onClick(event);
    return event.defaultPrevented;
  };
  return { window, assigned, click };
}

const link = (attrs) => new Element("a", attrs);

test("window.open navigates this window and returns null", () => {
  const { window, assigned } = load();
  assert.equal(window.open("/docs/2"), null);
  assert.equal(window.open("https://github.com/x", "_blank"), null);
  assert.deepEqual(assigned, [
    "https://wafflebase.io/docs/2",
    "https://github.com/x",
  ]);
});

test("window.open with no URL, a bad URL or javascript: goes nowhere", () => {
  const { window, assigned } = load();
  assert.equal(window.open(), null);
  assert.equal(window.open(""), null);
  assert.equal(window.open("javascript:alert(1)"), null);
  assert.equal(window.open("http://[bad"), null);
  assert.deepEqual(assigned, []);
});

test("a target=_blank link navigates this window instead", () => {
  const { assigned, click } = load();
  assert.equal(click(link({ href: "/docs/3", target: "_blank" })), true);
  assert.equal(click(link({ href: "https://github.com/y", target: "_BLANK" })), true);
  assert.deepEqual(assigned, [
    "https://wafflebase.io/docs/3",
    "https://github.com/y",
  ]);
});

test("a click inside a link finds the link", () => {
  const { assigned, click } = load();
  const a = link({ href: "/docs/4", target: "_blank" });
  click(new Element("span", {}, a));
  assert.deepEqual(assigned, ["https://wafflebase.io/docs/4"]);
});

test("links that stay in this window are left to the browser", () => {
  const { assigned, click } = load();
  for (const target of [undefined, "", "_self", "_top", "_parent"]) {
    const attrs = target === undefined ? { href: "/d" } : { href: "/d", target };
    assert.equal(click(link(attrs)), false, `target=${target}`);
  }
  assert.deepEqual(assigned, []);
});

test("a click the page took, a modified or non-primary click, and a download are left alone", () => {
  const { assigned, click } = load();
  const a = () => link({ href: "/d", target: "_blank" });
  click(a(), { defaultPrevented: true });
  for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"]) {
    click(a(), { [key]: true });
  }
  click(a(), { button: 1 });
  click(link({ href: "/f", target: "_blank", download: "" }));
  click(new Element("div"));
  assert.deepEqual(assigned, []);
});

test("a target naming one of the page's frames targets that frame", () => {
  const { assigned, click } = load({ frames: { pane: {} } });
  assert.equal(click(link({ href: "/d", target: "pane" })), false);
  assert.equal(click(link({ href: "/e", target: "other" })), true);
  assert.deepEqual(assigned, ["https://wafflebase.io/e"]);
});
