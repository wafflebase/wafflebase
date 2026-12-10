import { useEffect, useRef, type RefObject } from "react";

/**
 * Keep `attach` bound to `ref`'s element, re-attaching only when the
 * element or `key` changes.
 *
 * A dependency array cannot do this: a host whose surface renders after a
 * loader fills the ref on a later commit without any dependency changing,
 * so an effect keyed on the ref object never sees the element. Checking
 * after every commit costs one comparison.
 */
export function useRefAttachment(
  ref: RefObject<HTMLElement | null>,
  attach: ((el: HTMLElement) => () => void) | null,
  key: string,
): void {
  const attachRef = useRef(attach);
  attachRef.current = attach;
  const bound = useRef<{ el: HTMLElement; key: string; detach: () => void } | null>(null);

  useEffect(() => {
    const el = attachRef.current ? ref.current : null;
    const current = bound.current;
    if (current && current.el === el && current.key === key) return;
    current?.detach();
    bound.current = null;
    if (el && attachRef.current) {
      bound.current = { el, key, detach: attachRef.current(el) };
    }
  });

  useEffect(
    () => () => {
      bound.current?.detach();
      bound.current = null;
    },
    [],
  );
}
