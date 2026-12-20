import { isMac } from '@wafflebase/core/keymap';

/**
 * The platform modifier as a real keyboard sets it. Shortcut matching is
 * strict (⌘ on a Mac, Ctrl elsewhere), so a test that sends both would
 * match nothing.
 */
export const MOD: { metaKey?: boolean; ctrlKey?: boolean } = isMac
  ? { metaKey: true }
  : { ctrlKey: true };
