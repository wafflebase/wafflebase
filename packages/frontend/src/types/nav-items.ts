export type NavItem = {
  title: string;
  url: string;
  icon: React.ComponentType;
  /** A count shown at the row's end (unread chat messages); hidden at 0. */
  badge?: number;
  /**
   * What the badge counts, for screen readers ("3 unread"). The badge itself
   * is `aria-hidden`, so this is the only reading of it.
   */
  badgeLabel?: string;
};
