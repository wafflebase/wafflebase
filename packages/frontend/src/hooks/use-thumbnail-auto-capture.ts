import { useContext, useEffect, useLayoutEffect, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { fetchMeOptional } from "@/api/auth";
import { captureThumbnail } from "@/lib/thumbnail-capture";
import {
  bindThumbnailQueryClient,
  publishThumbnail,
} from "@/lib/document-thumbnail";

/** Quiet time after the last local edit before the picture is retaken. */
export const CAPTURE_IDLE_MS = 30_000;

/**
 * The slice of a Yorkie document this needs: its event feed, where a
 * `local-change` is an edit made in this tab. Remote edits are deliberately
 * ignored — the person who made them publishes from their own tab, and every
 * open viewer re-uploading the same picture would only multiply the writes.
 */
export interface ChangeFeed {
  subscribe(next: (event: { type: string }) => void): () => void;
}

export interface AutoCaptureDeps {
  capture: (documentId: string) => Promise<Blob | null>;
  publish: (documentId: string, blob: Blob) => Promise<unknown>;
  digest: (blob: Blob) => Promise<string | null>;
}

const defaultDeps: AutoCaptureDeps = {
  capture: captureThumbnail,
  publish: publishThumbnail,
  digest: digestBlob,
};

/** Hex SHA-256 of `blob`, or `null` where SubtleCrypto is unavailable. */
async function digestBlob(blob: Blob): Promise<string | null> {
  try {
    const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return Array.from(new Uint8Array(hash), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  } catch {
    return null;
  }
}

/**
 * The capture schedule for one open document, separate from React so its
 * timing can be tested on its own. Nothing happens until an edit: opening
 * and reading a document must not rewrite its preview.
 *
 * - `noteChange()` marks the document edited and restarts the idle timer.
 * - The idle timer, `flush()` and `dispose()` take the picture and publish
 *   it, unless nothing was edited since the last one.
 * - A picture byte-identical to the last one published is not uploaded
 *   (an edit that was undone, a cursor move recorded as a change).
 *
 * The capture starts synchronously inside `flush()` — before its first
 * await — which is what lets `dispose()` photograph an editor that the same
 * unmount is about to tear down.
 */
export function createAutoCapture(
  documentId: string,
  deps: AutoCaptureDeps = defaultDeps,
) {
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastDigest: string | null = null;
  let chain: Promise<void> = Promise.resolve();

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const publish = async (blob: Blob | null) => {
    if (!blob) return;
    const digest = await deps.digest(blob);
    if (digest !== null && digest === lastDigest) return;
    const published = await deps.publish(documentId, blob);
    if (published && digest !== null) lastDigest = digest;
  };

  const flush = (): Promise<void> => {
    clear();
    if (!dirty) return chain;
    dirty = false;
    const captured = deps.capture(documentId).catch(() => null);
    // Uploads run one after another, so a slow earlier one can never land
    // after — and overwrite — a newer picture.
    chain = chain.then(() => captured.then(publish)).catch(() => undefined);
    return chain;
  };

  return {
    noteChange() {
      dirty = true;
      clear();
      timer = setTimeout(() => void flush(), CAPTURE_IDLE_MS);
    },
    flush,
    dispose: flush,
  };
}

/**
 * Keep `documentId`'s list preview current while it is edited here: retaken
 * {@link CAPTURE_IDLE_MS} after the last local edit, when the tab is hidden,
 * and when the editor closes — always through the source the editor already
 * registered with `registerThumbnailSource`.
 *
 * Off unless `enabled` (callers pass `!readOnly`) and a user is signed in: a
 * share-link visitor is either read-only or anonymous, and an anonymous upload
 * would be bounced to the login page.
 *
 * The subscription is a *layout* effect for the sake of its cleanup. On
 * unmount React detaches refs and removes the DOM before any passive cleanup
 * runs, so a docs editor — whose source photographs its live canvases — is
 * already blank by then. A layout cleanup runs while the editor is still on
 * screen, and every editor's teardown and source deregistration are passive
 * effects, so the closing capture finds both intact.
 */
export function useThumbnailAutoCapture(
  documentId: string | undefined,
  {
    doc,
    enabled,
  }: { doc: ChangeFeed | null | undefined; enabled: boolean },
): void {
  // Read from context rather than `useQueryClient()`, which throws without a
  // provider: an editor mounted bare (its own unit tests) simply stays off.
  const queryClient = useContext(QueryClientContext);
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    if (!queryClient) return;
    bindThumbnailQueryClient(queryClient);
    if (!enabled) return;
    let cancelled = false;
    // The cached session when there is one; `fetchMeOptional` answers null
    // for an anonymous visitor instead of redirecting to the login page.
    queryClient
      .fetchQuery({
        queryKey: ["me"],
        queryFn: fetchMeOptional,
        staleTime: 5 * 60 * 1000,
      })
      .then((me) => {
        if (!cancelled) setSignedIn(!!me);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [queryClient, enabled]);
  const active = enabled && signedIn && !!documentId && !!doc;

  useLayoutEffect(() => {
    if (!active || !documentId || !doc) return;
    const capture = createAutoCapture(documentId);
    const unsubscribe = doc.subscribe((event) => {
      if (event.type === "local-change") capture.noteChange();
    });
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void capture.flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisibility);
      void capture.dispose();
    };
  }, [active, documentId, doc]);
}
