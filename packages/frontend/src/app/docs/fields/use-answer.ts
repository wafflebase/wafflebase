import { useLayoutEffect, useRef, useState } from "react";
import type { AnswerError } from "./messages";
import type { WriteAnswer } from "./use-person-fill";

type Draft<T> = { value: T | null; was: T | null };

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * One answer being edited. Until the person changes it, it shows what the
 * document has. Their change is written when they leave the input; if it
 * cannot be, it stays here with the reason.
 */
export function useAnswer<T extends string | string[]>(
  current: T | null,
  write: WriteAnswer<T>,
  /** An answer as the document has it once it is written. */
  stored: (value: T) => T = (value) => value,
) {
  // The ref is the truth: leaving an input by Enter commits twice, by the key
  // and by the blur, before a render.
  const draft = useRef<Draft<T> | null>(null);
  const writing = useRef<Promise<boolean> | null>(null);
  const inFlight = useRef<Draft<T> | null>(null);
  const again = useRef(false);
  const refused = useRef(false);
  /** What is in the input can not be read, so its value is no answer. */
  const unreadable = useRef(false);
  const [error, setError] = useState<AnswerError | null>(null);
  const [, render] = useState(0);
  const written = ({ value }: Draft<T>) => (value === null ? null : stored(value));
  const show = (next: Draft<T> | null) => {
    draft.current = next;
    render((n) => n + 1);
  };

  const change = (value: T | null, readable = true) => {
    refused.current = false;
    unreadable.current = !readable;
    setError(null);
    show({ value, was: draft.current ? draft.current.was : current });
  };
  const revert = () => {
    refused.current = false;
    unreadable.current = false;
    setError(null);
    show(null);
  };
  /** Resolves to whether all that was typed is written. */
  const send = (allowOverflow: boolean): Promise<boolean> => {
    const sent = draft.current;
    if (!sent) return Promise.resolve(true);
    if (writing.current) {
      again.current = true;
      return writing.current;
    }
    if (same(sent.value, sent.was)) {
      revert();
      return Promise.resolve(true);
    }
    writing.current = deliver(sent, allowOverflow);
    return writing.current;
  };
  const deliver = async (sent: Draft<T>, allowOverflow: boolean): Promise<boolean> => {
    inFlight.current = sent;
    const problem = await write(sent.value, sent.was, allowOverflow);
    writing.current = null;
    const waiting = again.current;
    again.current = false;
    if (draft.current !== sent) {
      // Changed while it was written: that starts from what is there now.
      if (!problem && draft.current) {
        draft.current = { ...draft.current, was: written(sent) };
      }
      return waiting && !unreadable.current ? send(false) : draft.current === null;
    }
    refused.current = Boolean(problem);
    setError(problem ?? null);
    if (!problem) show(null);
    return !problem;
  };
  /** Write the change; one that was refused waits until it is changed again. */
  const commit = async (readable = true) => {
    if (!readable) {
      unreadable.current = true;
      setError("BAD_VALUE");
      return false;
    }
    if (unreadable.current) {
      unreadable.current = false;
      setError(null);
    }
    return refused.current ? false : send(false);
  };

  // A panel that closes takes its inputs away without a blur. In a layout
  // effect, as the editor is gone by the passive ones when the page is left.
  const leave = () => {
    if (unreadable.current || refused.current) return;
    const next = draft.current;
    if (!writing.current) void send(false);
    // What is being written is finished by `usePersonFill`; this came after it.
    else if (next && inFlight.current && next !== inFlight.current) {
      void write(next.value, written(inFlight.current), false);
    }
  };
  const last = useRef(leave);
  last.current = leave;
  useLayoutEffect(() => () => last.current(), []);

  return {
    value: draft.current ? draft.current.value : current,
    dirty: draft.current !== null,
    error,
    change,
    commit,
    revert,
    writeAnyway: () => void send(true),
    /** Put this answer over the one that came in meanwhile. */
    replace: () => {
      if (!draft.current) return;
      draft.current = { ...draft.current, was: current };
      void send(false);
    },
  };
}

export type Answer<T extends string | string[]> = ReturnType<
  typeof useAnswer<T>
>;
