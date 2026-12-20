/**
 * Fake layout for `ToolbarOverflow` host tests. jsdom has no layout, so
 * nothing ever folds there; this stubs the three measurements the
 * component reads — every element `width` px wide, laid out left to right
 * among its siblings, and the fold strip `stripWidth` px wide — so a host
 * toolbar can be rendered in its folded state.
 *
 * Call `install()` in `beforeEach` (before rendering) and `restore()` in
 * `afterEach`.
 */
export function foldGeometry({
  stripWidth,
  width = 30,
}: {
  stripWidth: number;
  width?: number;
}) {
  const proto = HTMLElement.prototype;
  const names = ["offsetWidth", "offsetLeft", "clientWidth"] as const;
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const getters: Record<(typeof names)[number], (this: HTMLElement) => number> = {
    offsetWidth: () => width,
    offsetLeft() {
      let left = 0;
      for (let s = this.previousElementSibling; s; s = s.previousElementSibling) {
        left += width;
      }
      return left;
    },
    clientWidth() {
      return this.dataset.testid === "toolbar-contextual" ? stripWidth : 0;
    },
  };
  return {
    install() {
      for (const name of names) {
        originals.set(name, Object.getOwnPropertyDescriptor(proto, name));
        Object.defineProperty(proto, name, { configurable: true, get: getters[name] });
      }
    },
    restore() {
      for (const [name, desc] of originals) {
        if (desc) Object.defineProperty(proto, name, desc);
        else delete (proto as unknown as Record<string, unknown>)[name];
      }
      originals.clear();
    },
  };
}
