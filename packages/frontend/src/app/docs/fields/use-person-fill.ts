import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDocument } from "@yorkie-js/react";
import {
  loadPersonFill,
  type EditorAPI,
  type FieldList,
  type FieldValue,
  type PersonField,
  type PersonFillMerge,
} from "@wafflebase/docs";
import type { YorkieDocsRoot } from "@/types/docs-document";
import type { AnswerError } from "./messages";

type Engine = Awaited<ReturnType<typeof loadPersonFill>>;

/** Writes one answer, or null to empty the blank; resolves to what went wrong. */
export type WriteAnswer<T> = (
  next: T | null,
  /** What the blank held when the person began; anything else there is kept. */
  was: T | null,
  allowOverflow: boolean,
) => Promise<AnswerError | undefined>;

/** A field, or the cell of one that has rows. */
export interface Selected {
  id: string;
  row?: number;
  column?: string;
}

const placesOf = (fields: PersonField[] | null, { id, row, column }: Selected) =>
  fields
    ?.find((field) => field.id === id)
    ?.places.filter(
      (place) =>
        column === undefined || (place.row === row && place.column === column),
    ) ?? [];

/** How long a burst of edits has to rest before the fields are read again. */
const READ_DELAY = 150;

/**
 * The fields of the form in `editor`, kept up with the document, and the way
 * to fill them in. Everything happens in the browser, on the editor's own
 * document: an answer goes nowhere else, and is never logged.
 */
export function usePersonFill(editor: EditorAPI | null, list: FieldList) {
  const { doc } = useDocument<YorkieDocsRoot>();
  const [engine, setEngine] = useState<Engine | null>(null);
  const [failed, setFailed] = useState(false);
  const [fields, setFields] = useState<PersonField[] | null>(null);
  const [selected, setSelected] = useState<Selected | null>(null);

  useEffect(() => {
    let gone = false;
    loadPersonFill().then(
      (loaded) => !gone && setEngine(loaded),
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, []);

  const read = useCallback(() => {
    if (!engine || !editor || editor.isDisposed()) return null;
    const now = engine.readPersonFields(editor.getStore().getDocument(), list);
    setFields(now);
    return now;
  }, [engine, editor, list]);

  useEffect(() => {
    read();
    if (!doc) return;
    let timer: number | undefined;
    const unsubscribe = doc.subscribe(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, READ_DELAY);
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [doc, read]);

  // The box around the blanks follows them as the text before them changes.
  useEffect(() => {
    if (!editor || editor.isDisposed()) return;
    editor.setFieldMarks(selected ? placesOf(fields, selected) : []);
  }, [editor, fields, selected]);
  useEffect(
    () => () => {
      if (editor && !editor.isDisposed()) editor.setFieldMarks([]);
    },
    [editor],
  );

  const shown = useRef("");
  const select = useCallback(
    (next: Selected) => {
      const key = JSON.stringify([next.id, next.row, next.column]);
      if (shown.current === key) return;
      shown.current = key;
      setSelected(next);
      const [first] = placesOf(fields, next);
      if (!first || !editor || editor.isDisposed()) return;
      editor.scrollToPosition({ blockId: first.blockId, offset: first.start });
    },
    [editor, fields],
  );

  // Leaving the page takes the editor away in a passive effect, so in a layout
  // one there is still time to write, if nothing is waited for.
  const leaving = useRef(false);
  const [waiting] = useState(() => new Set<() => void>());
  useLayoutEffect(() => {
    leaving.current = false;
    return () => {
      leaving.current = true;
      for (const finish of [...waiting]) finish();
    };
  }, [waiting]);

  const write = useCallback(
    async (
      id: string,
      value: FieldValue | null | PersonFillMerge,
      was: FieldValue | null,
      allowOverflow: boolean,
    ): Promise<AnswerError | undefined> => {
      if (!engine || !editor || editor.isDisposed()) return "FAILED";
      let finished = false;
      const fill = (wait: boolean) =>
        engine.fillByPerson(editor.getStore(), list, id, value, {
          was,
          allowOverflow,
          wait,
          stopped: () => finished || editor.isDisposed(),
        });
      const finish = () => {
        finished = true;
        void fill(false);
      };
      if (!leaving.current) waiting.add(finish);
      try {
        const outcome = await fill(!leaving.current);
        const problem = outcome.ok
          ? undefined
          : outcome.code === "STOPPED"
            ? "FAILED"
            : outcome.code;
        if (editor.isDisposed()) return problem;
        if (outcome.ok) {
          editor.getDoc().refresh();
          // The caret may have stood behind the end of a line now shorter.
          const first = read()?.find((field) => field.id === id)?.places[0];
          if (first) {
            editor.restoreLocalCursor(
              { blockId: first.blockId, offset: first.start },
              null,
            );
          }
          editor.render();
          return undefined;
        }
        read();
        return problem;
      } catch {
        // Not reported: an error could repeat what was typed.
        return "FAILED";
      } finally {
        waiting.delete(finish);
      }
    },
    [engine, editor, list, read, waiting],
  );

  return { fields, failed, selected, select, write };
}
