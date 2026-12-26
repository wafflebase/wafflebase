import { Suspense, type ReactNode } from "react";
import { Outlet } from "react-router-dom";
import { Loader } from "@/components/loader";
import { LoaderFrameContext } from "@/components/loader-frame";
import { MobileBackButton } from "@/components/mobile-back-button";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The phone editor's header before the editor is there: Back, which already
 * works, and a bar where the title will be. Opening a document from the list
 * then keeps the frame still, instead of blanking to the logo and drawing
 * the header again. The box matches `SiteHeader`'s. A wide screen, whose
 * editors differ in how they open their sidebar, keeps the bare loader.
 */
function EditorLoaderFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex w-full flex-1 flex-col">
      <header
        data-slot="editor-header-skeleton"
        className="shrink-0 border-b md:hidden"
      >
        <div className="flex min-h-[min(3.5rem,72px)] items-center gap-1 px-4">
          <MobileBackButton fallback={null} />
          <Skeleton className="h-4 w-32" />
        </div>
      </header>
      {children}
    </div>
  );
}

/**
 * Layout route of the editors: every screen-level `Loader` under it, from
 * the chunk's to the document's, stands in the header's frame. A `Suspense`
 * of its own, because the router navigates in a transition, which would
 * leave the list on screen, unresponsive, until the chunk arrived.
 */
export function EditorRoute() {
  return (
    <LoaderFrameContext.Provider value={EditorLoaderFrame}>
      <Suspense fallback={<Loader />}>
        <Outlet />
      </Suspense>
    </LoaderFrameContext.Provider>
  );
}
