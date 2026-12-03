/**
 * The browser tab's title, in two parts with two owners: the page names
 * where you are (`setPageTitle`, from each route or editor), and chat says
 * how much needs you (`setTitleCount`, from `ChatStreamHost`, as "(3) "
 * before it). Each writes only its part, so a page that sets its title after
 * a message arrives keeps the count, and a count that changes keeps the page.
 */
let page = typeof document === "undefined" ? "" : document.title;
let count = 0;

/** "(3) Budget — Wafflebase"; the count stops at 99+, as the badges do. */
export function titleWithCount(title: string, n: number): string {
  return n > 0 ? `(${n > 99 ? "99+" : n}) ${title}` : title;
}

function render(): void {
  document.title = titleWithCount(page, count);
}

/** What the page is: "Budget — Wafflebase". */
export function setPageTitle(title: string): void {
  page = title;
  render();
}

/** What needs the reader in chat: mentions plus unread DMs. */
export function setTitleCount(n: number): void {
  if (n === count) return;
  count = n;
  render();
}
