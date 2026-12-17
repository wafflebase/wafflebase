import { MouseEvent } from "react";
import { useHref } from "react-router-dom";
import { AppWindow, ExternalLink } from "lucide-react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { isDesktopAppShell } from "@/lib/desktop-shell";
import { isIosShell } from "@/lib/ios-shell";
import { documentListMessages } from "./document-list.messages";

/**
 * Opens a document beside the list rather than in place of it: a new tab in
 * a browser, a new window in the desktop app, whose shell turns a same-origin
 * new-window request into one of its own windows. Absent in the iOS app,
 * which has neither.
 */
export function OpenInNewWindowItem({ path }: { path: string }) {
  // With the router's basename, which `window.open` knows nothing of.
  const href = useHref(path);
  if (isIosShell()) return null;
  const desktop = isDesktopAppShell();
  const Icon = desktop ? AppWindow : ExternalLink;
  return (
    <DropdownMenuItem
      onClick={(e: MouseEvent<HTMLElement>) => {
        e.stopPropagation();
        window.open(href, "_blank", "noopener");
      }}
    >
      <Icon className="mr-2 h-4 w-4" />
      {desktop
        ? documentListMessages().actions.openInNewWindow
        : documentListMessages().actions.openInNewTab}
    </DropdownMenuItem>
  );
}
