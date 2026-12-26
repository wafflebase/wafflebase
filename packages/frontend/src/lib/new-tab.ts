import { isIosShell } from "@/lib/ios-shell";

/**
 * Props for a router `<Link>` to another page of the app that opens in a new
 * tab. The iOS app has one window and turns a new tab into a full page load
 * (`packages/desktop`, `mobile_new_window.js`), so there the link navigates
 * with the router instead: the app stays loaded, and Back returns.
 */
export function newTabProps(): { target?: "_blank"; rel?: string } {
  return isIosShell() ? {} : { target: "_blank", rel: "noopener noreferrer" };
}
