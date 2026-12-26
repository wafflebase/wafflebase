import { createContext, type ComponentType, type ReactNode } from "react";

/**
 * The frame a screen-level `Loader` draws around itself, when its route has
 * one (`EditorRoute`). Null everywhere else, and again inside a rendered app
 * shell (`SidebarProvider`), whose own header is already on screen.
 *
 * Its own module so the sidebar does not import the loader.
 */
export const LoaderFrameContext = createContext<ComponentType<{
  children: ReactNode;
}> | null>(null);
