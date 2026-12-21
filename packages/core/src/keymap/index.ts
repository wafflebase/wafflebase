/**
 * Shared keyboard-shortcut primitives (docs/design/keyboard-shortcuts.md).
 *
 * Every editor used to carry its own matcher, label formatter and Mac sniff,
 * and they had drifted: some matched `e.key` only (so Option and Shift chords
 * broke on macOS), some accepted Ctrl as Mod on a Mac, and labels rendered
 * three different ways. This module is the one place those rules live.
 *
 * Combos are written with platform-neutral tokens joined by `+`:
 *   - `Mod`   Cmd on macOS, Ctrl elsewhere
 *   - `Ctrl`  the Control key on every platform
 *   - `Alt`   Option on macOS
 *   - `Shift`
 *   - `WordMod` Option on macOS, Ctrl elsewhere (word-wise caret moves)
 *   - a key: a printable character (`B`, `7`, `/`) or a named key
 *     (`Enter`, `Esc`, `Tab`, `Space`, `Backspace`, `Delete`, `Home`, `End`,
 *     `PageUp`, `PageDown`, `F2`, `ArrowUp` …)
 */

type KeyEventLike = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
>;

/**
 * Whether a navigator belongs to a Mac or iOS device, where Mod is ⌘.
 * iPadOS reports a Mac user agent in desktop mode, which is what we want:
 * a hardware keyboard there has a ⌘ key.
 */
export function detectMac(nav?: { userAgent?: string; platform?: string }): boolean {
  if (!nav) return false;
  return /Mac|iPhone|iPad|iPod/.test(`${nav.platform ?? ''} ${nav.userAgent ?? ''}`);
}

/**
 * The one platform sniff. Evaluated once; `typeof navigator` keeps it safe in
 * SSR and Node tests, where it reads as not-Mac.
 */
export const isMac: boolean = detectMac(
  typeof navigator !== 'undefined' ? navigator : undefined,
);

/** The platform modifier's label: ⌘ on a Mac, Ctrl elsewhere. */
export const modKeyLabel: string = isMac ? '⌘' : 'Ctrl';

/**
 * Whether the event comes from inside an IME composition. `isComposing`
 * alone misses the keydown that starts and ends a composition, which Chrome
 * and Safari report as keyCode 229.
 */
export function isImeKeyEvent(e: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean {
  return e.isComposing || e.keyCode === 229;
}

/**
 * Whether the platform modifier is held — strictly: ⌘ on a Mac (Ctrl there
 * is the Cocoa text-editing modifier, Ctrl+B moves the caret), Ctrl elsewhere.
 */
export function isModPressed(
  e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey'>,
  mac: boolean = isMac,
): boolean {
  return mac ? e.metaKey : e.ctrlKey;
}

export type KeyCombo = {
  /** A printable character (case-insensitive) or a `KeyboardEvent.key` name. */
  key: string;
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
  /**
   * The Control key itself. Only meaningful on a Mac, where it is distinct
   * from Mod; elsewhere Ctrl is Mod and this is ignored.
   */
  ctrl?: boolean;
};

const PUNCTUATION_CODES: Record<string, string> = {
  '/': 'Slash',
  '\\': 'Backslash',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '.': 'Period',
  ',': 'Comma',
  ';': 'Semicolon',
  "'": 'Quote',
  '`': 'Backquote',
  '=': 'Equal',
  '-': 'Minus',
};

/** The physical `KeyboardEvent.code` a US layout types `key` with, if any. */
export function codeForKey(key: string): string | undefined {
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return PUNCTUATION_CODES[key];
}

const normalize = (key: string): string =>
  key.length === 1 ? key.toLowerCase() : key;

/**
 * Whether the event's key is `key`. `e.key` decides when it is a plain Latin
 * letter or digit, so Dvorak and AZERTY users get the letter they typed. When
 * a modifier or layout turned it into something else — Option+G is `©`,
 * Shift+7 is `&`, a Korean or Cyrillic layout types `ㅠ` or `и` — the
 * physical key decides instead. ASCII punctuation typed without Shift is
 * what the layout means, so it decides by itself: German Ctrl+- reports
 * `-` on the US `/` key and must not fire Mod+/.
 */
export function keyMatches(
  e: Pick<KeyboardEvent, 'key' | 'code'> & { shiftKey?: boolean },
  key: string,
): boolean {
  const pressed = normalize(e.key);
  const wanted = normalize(key);
  if (pressed === wanted) return true;
  if (/^[a-z0-9]$/.test(pressed)) return false;
  if (/^[\x20-\x7e]$/.test(pressed) && !e.shiftKey) return false;
  const code = codeForKey(wanted);
  return code !== undefined && e.code === code;
}

/**
 * Whether the event is exactly `combo`: the key, plus every modifier as
 * specified. An omitted modifier must be up — `Mod+B` does not fire on
 * Mod+Shift+B. On a Mac, `ctrl` checks the Control key separately; elsewhere
 * Ctrl is Mod.
 */
export function matchesCombo(
  e: KeyEventLike,
  combo: KeyCombo,
  mac: boolean = isMac,
): boolean {
  if (!keyMatches(e, combo.key)) return false;
  if (isAltGrText(e, mac) && normalize(e.key) !== normalize(combo.key)) {
    return false;
  }
  if (isModPressed(e, mac) !== !!combo.mod) return false;
  if (e.shiftKey !== !!combo.shift) return false;
  if (e.altKey !== !!combo.alt) return false;
  if (mac) {
    if (e.ctrlKey !== !!combo.ctrl) return false;
  } else if (e.metaKey) {
    return false;
  }
  return true;
}

/**
 * Whether the event is AltGr typing a character rather than a chord. On
 * Windows and Linux AltGr reports Ctrl+Alt, so German AltGr+0 (`}`), AltGr+2
 * (`²`), AltGr+M (`µ`) and Polish AltGr+C (`ć`) look like Mod+Alt chords;
 * the physical-key fallback would then fire Mod+Alt+0, a heading, or copy
 * formatting and swallow the text. A Latin-script or symbol character
 * means AltGr produced text. Non-Latin letters (Hangul, Cyrillic) are the
 * base layout, where the fallback is still wanted. A Mac's Option is not
 * AltGr: Option+M is `µ` and Mod+Alt+M must still match there.
 */
function isAltGrText(e: KeyEventLike, mac: boolean): boolean {
  if (mac || !e.ctrlKey || !e.altKey) return false;
  return [...e.key].length === 1 && ALTGR_TEXT.test(e.key);
}

const ALTGR_TEXT = /^[\p{Script=Latin}\p{Script=Common}]$/u;

/** Parse a `Mod+Shift+K` string into a combo. `WordMod` resolves per platform. */
export function parseCombo(combo: string, mac: boolean = isMac): KeyCombo {
  const parts = combo.split('+').map((p) => p.trim());
  // `Mod++` / `Mod+Shift++`: a trailing empty part means the key is `+`.
  let key = parts.pop() ?? '';
  if (key === '' && parts[parts.length - 1] === '') {
    parts.pop();
    key = '+';
  }
  const out: KeyCombo = { key: KEY_ALIASES[key] ?? key };
  for (const part of parts) {
    if (part === 'Mod') out.mod = true;
    else if (part === 'Shift') out.shift = true;
    else if (part === 'Alt') out.alt = true;
    else if (part === 'Ctrl') {
      if (mac) out.ctrl = true;
      else out.mod = true;
    } else if (part === 'WordMod') {
      if (mac) out.alt = true;
      else out.mod = true;
    }
  }
  return out;
}

const KEY_ALIASES: Record<string, string> = {
  Esc: 'Escape',
  Space: ' ',
  Del: 'Delete',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
};

/** Whether the event matches any of the combo strings. */
export function matchesAny(
  e: KeyEventLike,
  combos: ReadonlyArray<string>,
  mac: boolean = isMac,
): boolean {
  return combos.some((c) => matchesCombo(e, parseCombo(c, mac), mac));
}

const MAC_KEY_GLYPHS: Record<string, string> = {
  Enter: '↵',
  Backspace: '⌫',
  Delete: '⌦',
  Esc: 'Esc',
  Escape: 'Esc',
  Tab: '⇥',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
};

const OTHER_KEY_NAMES: Record<string, string> = {
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
};

// Apple HIG modifier order: Control, Option, Shift, Command.
const MAC_ORDER = ['Ctrl', 'Alt', 'Shift', 'Mod'] as const;
const OTHER_ORDER = ['Mod', 'Ctrl', 'Alt', 'Shift'] as const;

/**
 * Render a combo for display: `⌃⌥⇧⌘K` on a Mac (Apple's modifier order, no
 * separators), `Ctrl+Alt+Shift+K` elsewhere. Text that is not a modifier
 * passes through, so catalog prose like `Arrow ←/→` or `Tab … Enter` survives.
 */
export function formatCombo(combo: string, mac: boolean = isMac): string {
  const parts = combo.split('+').map((p) => p.trim());
  let key = parts.pop() ?? '';
  if (key === '' && parts[parts.length - 1] === '') {
    parts.pop();
    key = '+';
  }
  const mods = new Set<string>();
  for (const part of parts) {
    if (part === 'WordMod') mods.add(mac ? 'Alt' : 'Mod');
    else if (part === 'Ctrl' && !mac) mods.add('Mod');
    else mods.add(part);
  }
  const keyLabel = mac
    ? (MAC_KEY_GLYPHS[key] ?? key)
    : (OTHER_KEY_NAMES[key] ?? key);
  if (mac) {
    const glyph: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Mod: '⌘' };
    const ordered = MAC_ORDER.filter((m) => mods.has(m)).map((m) => glyph[m]);
    const extra = [...mods].filter((m) => !(m in glyph));
    return [...extra.map((m) => `${m}+`), ...ordered, keyLabel].join('');
  }
  const names: Record<string, string> = { Mod: 'Ctrl', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift' };
  const ordered = OTHER_ORDER.filter((m) => mods.has(m)).map((m) => names[m]);
  const unique = [...new Set(ordered)];
  const extra = [...mods].filter((m) => !(m in names));
  return [...extra, ...unique, keyLabel].join('+');
}

/** A tooltip label with its shortcut: `Bold (⌘B)`. */
export function withShortcut(label: string, combo: string | undefined, mac: boolean = isMac): string {
  return combo ? `${label} (${formatCombo(combo, mac)})` : label;
}

const ARIA_KEY_NAMES: Record<string, string> = {
  Esc: 'Escape',
  Space: 'Space',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Del: 'Delete',
};

/**
 * The `aria-keyshortcuts` value for one or more combos
 * (`Meta+Shift+Z Control+Y`). Screen readers announce it, and the hold-Mod
 * hint overlay reads it to badge toolbar buttons.
 */
export function ariaKeyShortcuts(
  combos: string | ReadonlyArray<string>,
  mac: boolean = isMac,
): string {
  const list = typeof combos === 'string' ? [combos] : combos;
  return list
    .map((combo) => {
      const parsed = parseCombo(combo, mac);
      const parts: string[] = [];
      if (parsed.ctrl) parts.push('Control');
      if (parsed.mod) parts.push(mac ? 'Meta' : 'Control');
      if (parsed.alt) parts.push('Alt');
      if (parsed.shift) parts.push('Shift');
      const key = parsed.key === ' ' ? 'Space' : parsed.key;
      parts.push(ARIA_KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key));
      return parts.join('+');
    })
    .join(' ');
}

/**
 * Whether a key event's target is somewhere the user types — an input,
 * textarea, select, or contenteditable — so page-level single keys and
 * chords that mean something in text (Mod+B, Mod+Z) must leave it alone.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(type);
  }
  return !!el.closest('[contenteditable=""], [contenteditable="true"]');
}

export type ModifierHoldOptions = {
  /** How long the modifier must be held alone before `onShow`. */
  delayMs?: number;
  onShow: () => void;
  onHide: () => void;
  mac?: boolean;
};

/**
 * Detects the platform modifier (⌘ on a Mac, Ctrl elsewhere) held on its
 * own, for the shortcut-hint overlay. Any other key, a click, a scroll, an
 * IME composition, or the window losing focus cancels it — so Mod+C, Mod+Tab
 * and Mod+click never flash hints. macOS drops keyup for keys pressed while
 * ⌘ is down, so this tracks "nothing else since the modifier went down"
 * rather than counting held keys.
 *
 * Returns a disposer that removes every listener.
 */
export function watchModifierHold(
  target: Window,
  { delayMs = 500, onShow, onHide, mac = isMac }: ModifierHoldOptions,
): () => void {
  const modKey = mac ? 'Meta' : 'Control';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shown = false;

  const cancel = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (shown) {
      shown = false;
      onHide();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat && e.key === modKey) return;
    const alone =
      e.key === modKey &&
      !e.shiftKey &&
      !e.altKey &&
      (mac ? !e.ctrlKey : !e.metaKey) &&
      !isImeKeyEvent(e);
    if (!alone) {
      cancel();
      return;
    }
    if (timer !== undefined || shown) return;
    timer = setTimeout(() => {
      timer = undefined;
      shown = true;
      onShow();
    }, delayMs);
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === modKey || !isModPressed(e, mac)) cancel();
  };

  const opts: AddEventListenerOptions = { capture: true };
  target.addEventListener('keydown', onKeyDown, opts);
  target.addEventListener('keyup', onKeyUp, opts);
  target.addEventListener('pointerdown', cancel, opts);
  target.addEventListener('wheel', cancel, { capture: true, passive: true });
  target.addEventListener('blur', cancel);
  target.addEventListener('compositionstart', cancel, opts);
  const doc = target.document;
  const onVisibility = () => {
    if (doc.visibilityState !== 'visible') cancel();
  };
  doc.addEventListener('visibilitychange', onVisibility);

  return () => {
    cancel();
    target.removeEventListener('keydown', onKeyDown, opts);
    target.removeEventListener('keyup', onKeyUp, opts);
    target.removeEventListener('pointerdown', cancel, opts);
    target.removeEventListener('wheel', cancel, { capture: true });
    target.removeEventListener('blur', cancel);
    target.removeEventListener('compositionstart', cancel, opts);
    doc.removeEventListener('visibilitychange', onVisibility);
  };
}
