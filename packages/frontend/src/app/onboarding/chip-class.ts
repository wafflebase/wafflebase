import { cn } from "@/lib/utils";

/**
 * A compact chip. In the sidebar it uses sidebar tokens: `outline` paints
 * `bg-background`, which stands out as a white slab on a themed sidebar.
 * Both grow to the 44px touch minimum on a coarse pointer, where the chips
 * sit close together and the server keeps the first answer tapped.
 */
const CHIP_BASE = "h-7 border px-2.5 text-xs pointer-coarse:min-h-11";
export const SIDEBAR_CHIP_CLASS = cn(
  CHIP_BASE,
  "border-sidebar-border hover:bg-sidebar-hover hover:text-sidebar-foreground",
);
export const PAGE_CHIP_CLASS = cn(CHIP_BASE, "border-border bg-background");
