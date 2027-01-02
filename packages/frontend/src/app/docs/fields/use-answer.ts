import { useEffect, useRef, useState } from "react";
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
) {
  // The ref is the truth: leaving an input by Enter commits twice, by the key
  // and by the blur, before a render.
  const draft = useRef<Draft<T> | null>(null);
  const writing = useRef(false);
  const again = useRef(false);
  const refused = useRef(false);
  const [error, setError] = useState<AnswerError | null>(null);
  const [, render] = useState(0);
  const show = (next: Draft<T> | null) => {
    draft.current = next;
    render((n) => n + 1);
  };

  const change = (value: T | null) => {
    refused.current = false;
    setError(null);
    show({ value, was: draft.current ? draft.current.was : current });
  };
  const revert = () => {
    refused.current = false;
    setError(null);
    show(null);
  };
  /** Resolves to whether nothing is left to put right here. */
  const send = async (allowOverflow: boolean): Promise<boolean> => {
    const sent = draft.current;
    if (!sent) return true;
    if (writing.current) {
      again.current = true;
      return true;
    }
    if (same(sent.value, sent.was)) {
      revert();
      return true;
    }
    writing.current = true;
    const problem = await write(sent.value, sent.was, allowOverflow);
    writing.current = false;
    const waiting = again.current;
    again.current = false;
    if (draft.current !== sent) {
      // Changed while it was written: that starts from what is there now.
      if (!problem && draft.current) {
        draft.current = { ...draft.current, was: sent.value };
      }
      return waiting ? send(false) : true;
    }
    refused.current = Boolean(problem);
    setError(problem ?? null);
    if (!problem) show(null);
    return !problem;
  };
  /** Write the change; one that was refused waits until it is changed again. */
  const commit = async () => (refused.current ? false : send(false));
  /** Keep the input as it is, with what is wrong with it. */
  const refuse = (problem: AnswerError) => {
    refused.current = true;
    setError(problem);
  };

  // A panel that closes takes its inputs away without a blur.
  const last = useRef(commit);
  last.current = commit;
  useEffect(() => () => void last.current(), []);

  return {
    value: draft.current ? draft.current.value : current,
    dirty: draft.current !== null,
    error,
    change,
    commit,
    refuse,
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
