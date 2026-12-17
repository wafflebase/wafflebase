import { useCallback, useRef, useSyncExternalStore } from 'react';
import { createDocumentSelector } from '@yorkie-js/react';
import type { FormDefinition } from '@wafflebase/core/forms';
import {
  normalizeFormRoot,
  type FormPresence,
  type YorkieFormRoot,
} from '@/types/form-document';

/**
 * Selector-based `useDocument` (see `detail-layout-subscriptions.test.ts`):
 * the layout reads only the stable `doc` handle and the load flags, so it
 * does not re-render on every presence event.
 */
export const useFormDocSelector = createDocumentSelector<
  YorkieFormRoot,
  FormPresence
>();

type SubscribableDoc = {
  subscribe(next: () => void): () => void;
  getRoot(): { toJSON(): string };
};

/**
 * A plain snapshot of the form root that changes identity only when the
 * root's content does. Presence events re-run the cheap JSON comparison but
 * never re-render. Synchronous on local edits, so controlled inputs keep
 * their caret.
 */
export function useFormDefinition(
  doc: SubscribableDoc | undefined | null,
): FormDefinition | null {
  const cache = useRef<{ json: string; definition: FormDefinition } | null>(
    null,
  );
  const subscribe = useCallback(
    (onChange: () => void) => (doc ? doc.subscribe(onChange) : () => {}),
    [doc],
  );
  const getSnapshot = useCallback((): FormDefinition | null => {
    if (!doc) return null;
    const json = doc.getRoot().toJSON();
    if (cache.current?.json === json) return cache.current.definition;
    const definition = normalizeFormRoot(JSON.parse(json));
    cache.current = { json, definition };
    return definition;
  }, [doc]);
  return useSyncExternalStore(subscribe, getSnapshot);
}
