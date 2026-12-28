/**
 * Shared font-size picker. Stateless — the caller owns the current size
 * and reacts to `onChange`. The component combines:
 *   - a `−` button that decrements by 1pt,
 *   - a numeric input that doubles as the preset-dropdown trigger
 *     (clicking the input opens the dropdown AND focuses the input so
 *     the user can either pick a preset or start typing),
 *   - a `+` button that increments by 1pt.
 *
 * Commit policy: `onChange` fires only on Enter, blur, ± click, or preset
 * pick — never on every keystroke. Typed values that clamp to the current
 * value are skipped to avoid spurious updates. An undefined `value`
 * renders an empty input so mixed selections don't pin a misleading size.
 * The exception is ± on a mixed selection: it fires `onStepMixed(delta)`
 * instead, so the caller can step each run relative to its own size
 * (Google Docs parity, issue #343) rather than needing one absolute value.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconPlus, IconMinus } from "@tabler/icons-react";
import {
  FONT_SIZE_PRESETS,
  FONT_SIZE_MIN,
  FONT_SIZE_MAX,
  clampFontSize,
} from "./font-catalog";
import { textFormattingMessages } from "./messages";

interface FontSizePickerProps {
  /** Current size, or undefined for mixed/unset. */
  value: number | undefined;
  /** Fired only on commit (Enter, blur, ±, preset pick). */
  onChange: (size: number) => void;
  /**
   * Fired instead of `onChange` when `±` is pressed on a mixed-size
   * selection (`value === undefined` and the input is empty) — steps
   * each run in the selection relative to its own size rather than
   * collapsing the selection to one value. Omit to keep `±` a no-op on
   * a mixed selection (the pre-issue-#343-fix behavior).
   */
  onStepMixed?: (delta: number) => void;
  disabled?: boolean;
}

export function FontSizePicker({
  value,
  onChange,
  onStepMixed,
  disabled,
}: FontSizePickerProps) {
  const [draft, setDraft] = useState<string>(
    value !== undefined ? String(value) : "",
  );
  const lastValue = useRef(value);
  const [open, setOpen] = useState(false);
  // Preset picks are deferred to `onCloseAutoFocus` (see FontFamilyPicker
  // for the rationale). The +/- buttons sit outside the DropdownMenu and
  // do not need this — their `commit` runs synchronously.
  const pendingPresetRef = useRef<number | null>(null);

  useEffect(() => {
    if (value !== lastValue.current) {
      setDraft(value !== undefined ? String(value) : "");
      lastValue.current = value;
    }
  }, [value]);

  const commit = (n: number) => {
    const clamped = clampFontSize(n);
    setDraft(String(clamped));
    if (clamped !== value) onChange(clamped);
  };

  const tryCommitText = (text: string) => {
    const n = Number(text);
    if (!Number.isFinite(n) || text.trim() === "") {
      setDraft(value !== undefined ? String(value) : "");
      return;
    }
    // Unchanged, and maybe a half point from a file: rounding it would write
    // a new size just because the field was left.
    if (n === value) {
      setDraft(String(value));
      return;
    }
    commit(n);
  };

  const tryCommitDraft = () => {
    tryCommitText(draft);
  };

  const step = (delta: number) => {
    // Mixed selection with no draft: `value ?? Number("")` would
    // collapse to `0` and ± would commit FONT_SIZE_MIN to the entire
    // selection, silently flattening the mixed runs to the smallest
    // legal size (issue #343). Step each run relative to its own size
    // instead; without a handler, stay a no-op.
    if (value === undefined && draft.trim() === "") {
      onStepMixed?.(delta);
      return;
    }
    const base = value ?? Number(draft);
    if (!Number.isFinite(base)) return;
    const next = clampFontSize(base + delta);
    if (next === base) return;
    commit(next);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      // Read the latest text directly from the input element. React's
      // pending state from the synthetic `input` event may not have
      // flushed into `draft` yet when Enter fires in the same tick
      // (e.g. inside a single `act()` block in tests), so going through
      // the DOM avoids reading a stale closure.
      tryCommitText(e.currentTarget.value);
      // The size is chosen: the presets would only cover the page now.
      setOpen(false);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      step(1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      step(-1);
    }
  };

  const t = textFormattingMessages();
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {/*
       * `data-text-edit-keepalive` on the wrapper covers two cases when
       * this picker is mounted inside the slides in-place text editor:
       *
       * 1. The dropdown trigger (`<input>`) takes focus on click — the
       *    docs text-box blur handler treats keepalive-tagged
       *    `relatedTarget` as a non-exit transition so the edit session
       *    survives the textarea blur.
       * 2. The ± steppers ALSO carry `onMouseDown preventDefault` so
       *    focus never leaves the textarea in the first place. The
       *    keepalive tag is a belt-and-suspenders fallback in case
       *    pointer-down focus-prevention is suppressed elsewhere (e.g.
       *    by a wrapping component that re-bubbles events).
       *
       * The matching tag on `DropdownMenuContent` covers the preset
       * picklist — its menu items grab focus on hover.
       */}
      <div
        data-text-edit-keepalive
        // The input itself is `outline-none` (a ring on the 32px number
        // field alone would cut the pill in half), so the pill carries the
        // focus contract for all three parts: ring border + 3px 50% ring.
        className="inline-flex h-7 pointer-coarse:h-[46px] items-center rounded-md border border-transparent hover:border-border focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
      >
        <button
          type="button"
          aria-label={t.decreaseFontSize}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => step(-1)}
          className="inline-flex h-7 w-5 pointer-coarse:h-11 pointer-coarse:w-11 cursor-pointer items-center justify-center text-muted-foreground outline-none hover:bg-muted focus-visible:bg-muted disabled:opacity-50"
        >
          <IconMinus size={12} />
        </button>
        <DropdownMenuTrigger asChild>
          <input
            aria-label={t.fontSize}
            type="number"
            min={FONT_SIZE_MIN}
            max={FONT_SIZE_MAX}
            value={draft}
            disabled={disabled}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={tryCommitDraft}
            onKeyDown={onKeyDown}
            // Radix's `DropdownMenuTrigger` calls `preventDefault()` on
            // `pointerdown` to suppress the trigger's own focus-on-open
            // behaviour, but on an `<input>` that ALSO suppresses the
            // browser's default mousedown→focus chain. Without
            // restoring it explicitly, the first click opens the
            // dropdown but keyboard input falls through to whatever
            // had focus before (commonly the editor). User's handler
            // runs first via `composeEventHandlers`, so focusing here
            // does not race Radix.
            onPointerDown={(e) => e.currentTarget.focus()}
            // The input is the real target here — the steppers only
            // nudge — so it grows with them on coarse input rather than
            // staying a 28px sliver between two 44px buttons. The
            // toolbar root's blanket rule reaches `button` only, which
            // is exactly the gap: this control is a bordered pill whose
            // middle is not a button.
            className="h-7 w-8 pointer-coarse:h-11 pointer-coarse:w-12 pointer-coarse:text-base bg-transparent text-center text-xs outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
        </DropdownMenuTrigger>
        <button
          type="button"
          aria-label={t.increaseFontSize}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => step(1)}
          className="inline-flex h-7 w-5 pointer-coarse:h-11 pointer-coarse:w-11 cursor-pointer items-center justify-center text-muted-foreground outline-none hover:bg-muted focus-visible:bg-muted disabled:opacity-50"
        >
          <IconPlus size={12} />
        </button>
      </div>
      <DropdownMenuContent
        align="center"
        data-text-edit-keepalive
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => {
          const picked = pendingPresetRef.current;
          if (picked === null) {
            // No pick — let Radix restore focus to the trigger (the
            // size <input>) so Esc / outside-click dismiss does not
            // strand focus on <body>. A host may already have moved it on,
            // as sheets does after Enter.
            const focused = document.activeElement;
            if (focused && focused !== document.body) e.preventDefault();
            return;
          }
          e.preventDefault();
          pendingPresetRef.current = null;
          commit(picked);
        }}
      >
        {FONT_SIZE_PRESETS.map((s) => (
          <DropdownMenuCheckboxItem
            key={s}
            checked={s === value}
            onClick={() => {
              pendingPresetRef.current = s;
            }}
          >
            {s}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
