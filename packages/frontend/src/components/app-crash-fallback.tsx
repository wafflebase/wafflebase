// The leaf module, not `lazy-with-retry`: this component's whole premise (see
// below) is that it imports nothing that can fail with the tree it replaces,
// and the recovery module drags `@sentry/react` in behind it.
import { useEffect } from "react";

import { isChunkLoadError } from "@/lib/chunk-load-error";
// A leaf module too: no imports.
import { dismissLaunchOverlay } from "@/lib/launch-overlay";

/**
 * What the user sees when a render throw reaches the root error boundary.
 *
 * Deliberately built from plain elements and Tailwind classes rather than the
 * `ui/` primitives: this renders *because* something in the tree already
 * failed, so every import it pulls in is another thing that can fail with it.
 * Reload is a full document load, not a router navigation, because the React
 * tree that a navigation would re-render is the thing that just broke.
 *
 * `error` is optional so the component still renders something useful when a
 * caller has nothing to hand it.
 */
export function AppCrashFallback({ error }: { error?: unknown }) {
  // A chunk that would not load has already been retried and, where that was
  // safe, reloaded through — see `lib/lazy-with-retry.ts`. Reaching here means
  // neither worked, so "reloading usually clears it" would be a false promise,
  // and the likely cause is the user's connection, which they can act on.
  const chunk = isChunkLoadError(error);

  // In the iOS app, end the launch now rather than at its timeout:
  // this screen is the one the user needs to see.
  useEffect(dismissLaunchOverlay, []);

  return (
    <div className="flex min-h-app flex-col items-center justify-center gap-4 bg-background px-6 text-center text-foreground">
      <h1 className="text-lg font-semibold">
        {chunk ? "Couldn't finish loading" : "Something went wrong"}
      </h1>
      {/* The chunk wording makes no durability claim, and that is deliberate.
          One of the ways a user reaches this screen is `canReload` declining
          the recovery reload *because* a document had edits that had not
          reached the server — telling that person their work is safely stored
          would be false exactly when it matters most. */}
      <p className="max-w-sm text-sm text-muted-foreground">
        {chunk
          ? "Part of the app could not be downloaded. Check your connection, then try again."
          : "This page hit an unexpected error. Reloading usually clears it. Any document you had open is stored on the server, not in this tab."}
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary-hover focus-ring"
      >
        {chunk ? "Try again" : "Reload"}
      </button>
    </div>
  );
}
