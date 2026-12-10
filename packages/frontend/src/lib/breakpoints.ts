/**
 * The phone/desktop line, in CSS px: below it the app takes its phone
 * layout. 640 keeps a foldable's unfolded inner display (iPhone Duo, 669pt
 * portrait) on the desktop layout while every phone in portrait stays below.
 * Tailwind's `md` breakpoint (`--breakpoint-md` in `src/index.css`) is the
 * same line; a test pins the two together.
 *
 * Its own module, not `@/hooks/use-mobile`: editor tests mock that hook's
 * module with only `useIsMobile`, and a missing export on a mock throws.
 */
export const MOBILE_BREAKPOINT = 640;

/** Matches a viewport below `MOBILE_BREAKPOINT`. */
export const PHONE_MEDIA_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;
