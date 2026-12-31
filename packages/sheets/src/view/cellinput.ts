import { CellStyle } from '../model/core/types';
import { extractTokens } from '../formula/formula';
import {
  Theme,
  ThemeKey,
  getCellTextColor,
  getThemeColor,
  getFormulaRangeColor,
} from './theme';
import { setTextRange, toTextRange } from './utils/textrange';
import { cellFontSizePx, cellFontStack } from './cell-font';
import { escapeHTML } from './utils/html';
import { MinTouchFontPx, isCoarsePointer } from './utils/touch-input-font';
import {
  DefaultCellWidth,
  DefaultCellHeight,
  CellFontSize,
  getTextLineHeight,
} from './layout';

// Hangul jamo, compatibility jamo and precomposed syllables.
/**
 * How long an Enter left to the IME may take to answer. The simulator and
 * macOS Safari answered within 8–20 ms; past this the suppression lapses,
 * so an answer that never comes (an unfocused re-primed input) cannot
 * swallow later input.
 */
export const EnterAnswerWindowMs = 100;

const HangulPattern = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/;

const DefaultFontStack = 'Arial, sans-serif';

export class CellInput {
  private container: HTMLDivElement;
  private input: HTMLDivElement;
  private cellPositionHint: HTMLDivElement;
  private theme: Theme;
  private zoom: number = 1;
  /** The cell's text size in unzoomed px. */
  private fontSize: number = CellFontSize;
  private boundHandleInput: () => void;
  private minWidth: number = DefaultCellWidth;
  private minHeight: number = DefaultCellHeight;
  private maxWidth: number = Infinity;
  private maxHeight: number = Infinity;
  private composing: boolean = false;
  private primed: boolean = false;
  private uncomposedHangul: boolean = false;
  private enterInputSuppressed: boolean = false;
  private enterInputTimer?: ReturnType<typeof setTimeout>;
  private pasting: boolean = false;
  private boundHandleCompositionStart: () => void;
  private boundHandleCompositionEnd: () => void;
  private boundHandlePaste: (e: ClipboardEvent) => void;
  private boundHandleBeforeInput: (e: InputEvent) => void;
  private boundHandleKeyDown: () => void;
  private onPrimedActivate?: () => void;

  constructor(theme: Theme = 'light') {
    this.theme = theme;

    this.container = document.createElement('div');
    this.container.style.position = 'absolute';
    this.container.style.left = '-1000px';
    this.container.style.width = DefaultCellWidth + 'px';
    this.container.style.height = DefaultCellHeight + 'px';
    this.container.style.zIndex = '1';
    this.container.style.margin = '0px';
    this.container.style.pointerEvents = 'none';

    this.input = document.createElement('div');
    this.input.contentEditable = 'true';
    // Cells hold formulas and data: macOS smart quotes turn `="a"` into an
    // invalid `=“a”`, and autocorrect/auto-capitalisation rewrite values.
    this.input.spellcheck = false;
    this.input.setAttribute('autocorrect', 'off');
    this.input.setAttribute('autocapitalize', 'off');
    this.input.style.border = 'none';
    this.input.style.outline = `2px solid ${this.getThemeColor('activeCellColor')}`;
    this.applyFont();
    this.input.style.fontWeight = 'normal';
    this.input.style.color = this.getThemeColor('cellTextColor');
    this.input.style.backgroundColor = this.getThemeColor('cellBGColor');
    this.input.style.whiteSpace = 'pre';
    this.input.style.overflow = 'hidden';
    this.container.appendChild(this.input);

    this.cellPositionHint = document.createElement('div');
    this.cellPositionHint.style.position = 'absolute';
    this.cellPositionHint.style.right = '4px';
    this.cellPositionHint.style.top = '4px';
    this.cellPositionHint.style.padding = '0 4px';
    this.cellPositionHint.style.borderRadius = '3px';
    this.cellPositionHint.style.border = `1px solid ${this.getThemeColor('cellBorderColor')}`;
    this.cellPositionHint.style.backgroundColor = this.getThemeColor('headerBGColor');
    this.cellPositionHint.style.color = this.getThemeColor('cellTextColor');
    this.cellPositionHint.style.fontSize = '10px';
    this.cellPositionHint.style.lineHeight = '14px';
    this.cellPositionHint.style.fontFamily = 'Arial, sans-serif';
    this.cellPositionHint.style.pointerEvents = 'none';
    this.cellPositionHint.style.display = 'none';
    this.cellPositionHint.style.zIndex = '2';
    this.container.appendChild(this.cellPositionHint);

    this.boundHandleInput = this.handleInput.bind(this);
    this.boundHandleCompositionStart = this.handleCompositionStart.bind(this);
    this.boundHandleCompositionEnd = this.handleCompositionEnd.bind(this);
    this.boundHandlePaste = this.handlePaste.bind(this);
    this.boundHandleBeforeInput = this.handleBeforeInput.bind(this);
    this.boundHandleKeyDown = this.handleKeyDown.bind(this);
    this.input.addEventListener('input', this.boundHandleInput);
    this.input.addEventListener(
      'compositionstart',
      this.boundHandleCompositionStart,
    );
    this.input.addEventListener('compositionend', this.boundHandleCompositionEnd);
    this.input.addEventListener('paste', this.boundHandlePaste);
    this.input.addEventListener('beforeinput', this.boundHandleBeforeInput);
    this.input.addEventListener('keydown', this.boundHandleKeyDown);
  }

  public cleanup(): void {
    this.input.removeEventListener('input', this.boundHandleInput);
    this.input.removeEventListener(
      'compositionstart',
      this.boundHandleCompositionStart,
    );
    this.input.removeEventListener('compositionend', this.boundHandleCompositionEnd);
    this.input.removeEventListener('paste', this.boundHandlePaste);
    this.input.removeEventListener('beforeinput', this.boundHandleBeforeInput);
    this.input.removeEventListener('keydown', this.boundHandleKeyDown);
    clearTimeout(this.enterInputTimer);
    this.container.remove();
  }

  public getContainer(): HTMLDivElement {
    return this.container;
  }

  public getInput(): HTMLDivElement {
    return this.input;
  }

  /**
   * `setZoom` sizes the editor's text to the grid's zoom, so the value being
   * typed matches the painted cell it sits over. The frame already arrives
   * in screen px through `updatePlacement`.
   */
  public setZoom(zoom: number): void {
    this.zoom = zoom;
    this.applyFont(this.input.style.fontFamily);
    if (this.isShown()) this.adjustSize();
  }

  /**
   * The cell's own size, floored on a coarse pointer at the size below which
   * iOS zooms the page on focus.
   */
  private applyFont(family: string = DefaultFontStack): void {
    const size = this.fontSize * this.zoom;
    this.input.style.fontFamily = family;
    this.input.style.fontSize = `${isCoarsePointer() ? Math.max(MinTouchFontPx, size) : size}px`;
    this.input.style.lineHeight = String(
      getTextLineHeight(this.fontSize) / this.fontSize,
    );
  }

  /**
   * `raiseKeyboard` lets the software keyboard come up for an input that was
   * primed without one. iOS reads `inputmode` when a field gains focus and
   * raises the keyboard only inside the gesture, so this refocuses, and must
   * run synchronously in the tap's handler.
   */
  public raiseKeyboard(): void {
    if (this.input.getAttribute('inputmode') !== 'none') return;
    this.input.removeAttribute('inputmode');
    if (this.isFocused()) this.input.blur();
    this.input.focus();
  }

  /** Whether focusing the input brings up the software keyboard. */
  public allowsKeyboard(): boolean {
    return this.input.getAttribute('inputmode') !== 'none';
  }

  public show(
    left: number,
    top: number,
    value: string = '',
    focus: boolean = true,
    width?: number,
    height?: number,
    maxWidth?: number,
    maxHeight?: number,
    placeCaretAtEnd: boolean = true,
  ): void {
    this.primed = false;
    this.uncomposedHangul = false;
    // A new edit: an Enter answer that never arrived (the input was not
    // refocused) must not cancel this edit's input.
    this.enterInputSuppressed = false;
    this.applyEditingAppearance();
    this.updateFrame(
      left,
      top,
      width ?? DefaultCellWidth,
      height ?? DefaultCellHeight,
      maxWidth ?? Infinity,
      maxHeight ?? Infinity,
    );
    this.input.innerText = value;

    this.renderInput();
    this.adjustSize();
    if (focus) {
      this.input.focus();
      if (placeCaretAtEnd) {
        setTextRange(this.input, {
          start: this.input.innerText.length,
          end: this.input.innerText.length,
        });
      }
    }
  }

  /**
   * `prime` parks the empty input on the selected cell to receive keys. On a
   * coarse pointer it takes focus with `inputmode="none"`: a hardware
   * keyboard and its IME type into it, and the software keyboard stays down
   * unless `keepKeyboard` says one entry is following another.
   */
  public prime(
    left: number,
    top: number,
    width?: number,
    height?: number,
    maxWidth?: number,
    maxHeight?: number,
    preventFocus?: boolean,
    keepKeyboard?: boolean,
  ): void {
    this.primed = true;
    if (isCoarsePointer() && !keepKeyboard) {
      this.input.setAttribute('inputmode', 'none');
    } else {
      this.input.removeAttribute('inputmode');
    }
    this.uncomposedHangul = false;
    this.updateFrame(
      left,
      top,
      width ?? DefaultCellWidth,
      height ?? DefaultCellHeight,
      maxWidth ?? Infinity,
      maxHeight ?? Infinity,
    );
    this.input.innerText = '';
    this.renderInput();
    this.adjustSize();
    this.applyPrimedAppearance();
    if (!preventFocus) {
      // The grid scrolls the selection into view itself. The browser's
      // scroll would also move the page around an embedded sheet, as when
      // the homepage demo loads.
      this.input.focus({ preventScroll: true });
    }
  }

  public hide(): void {
    this.primed = false;
    this.uncomposedHangul = false;
    this.applyEditingAppearance();
    this.container.style.left = '-1000px';
    this.container.style.pointerEvents = 'none';
    this.setCellPositionHint();
    this.input.innerText = '';
    this.input.blur();
  }

  public isShown(): boolean {
    return this.container.style.left !== '-1000px';
  }

  public isFocused(): boolean {
    return document.activeElement === this.input;
  }

  public isComposing(): boolean {
    return this.composing;
  }

  public isPrimed(): boolean {
    return this.primed;
  }

  /**
   * `imeNeedsCommitKey` returns whether this edit is typed by an IME that
   * closes its open syllable only on a commit key it sees itself: Hangul that
   * arrives as plain `insertText` with no composition events, as the iOS
   * hardware keyboard sends it. That IME keeps the syllable outside the DOM,
   * so swallowing Enter leaves it open and the next cell's first key composes
   * onto it. macOS Safari sends Hangul the same way but closes the syllable
   * before the page sees the key, so letting the key through is harmless
   * there. Composition-based IMEs (Chrome, Windows) never match.
   */
  public imeNeedsCommitKey(): boolean {
    return this.uncomposedHangul;
  }

  /**
   * `suppressEnterInput` cancels what the IME inserts for an Enter it was
   * left: anything it flushes, through the line break that ends its answer.
   * The cell was committed from the DOM before any of it arrives. It also
   * ends at the next key (this input's own keydown listener runs before the
   * worksheet's document-level one re-arms it), at the next `show()`, and
   * after `EnterAnswerWindowMs`.
   */
  public suppressEnterInput(): void {
    this.enterInputSuppressed = true;
    clearTimeout(this.enterInputTimer);
    this.enterInputTimer = setTimeout(() => {
      this.enterInputSuppressed = false;
    }, EnterAnswerWindowMs);
  }

  public setOnPrimedActivate(callback: () => void): void {
    this.onPrimedActivate = callback;
  }

  public getValue(): string {
    return this.input.innerText.replace(/\u00a0/g, ' ');
  }

  public setValue(value: string): void {
    this.input.innerText = value;
    this.renderInput();
    this.adjustSize();
  }

  public hasFormula(): boolean {
    return this.input.innerText.startsWith('=');
  }

  public updatePlacement(
    left: number,
    top: number,
    width: number = DefaultCellWidth,
    height: number = DefaultCellHeight,
    maxWidth: number = Infinity,
    maxHeight: number = Infinity,
  ): void {
    this.updateFrame(left, top, width, height, maxWidth, maxHeight);
    this.adjustSize();
  }

  public setCellPositionHint(position?: string): void {
    if (!position) {
      this.cellPositionHint.style.display = 'none';
      this.cellPositionHint.innerText = '';
      return;
    }
    this.cellPositionHint.innerText = position;
    this.cellPositionHint.style.display = 'block';
  }

  public applyStyle(style?: CellStyle): void {
    this.input.style.fontWeight = style?.b ? 'bold' : 'normal';
    this.input.style.fontStyle = style?.i ? 'italic' : 'normal';
    this.fontSize = cellFontSizePx(style);
    this.applyFont(cellFontStack(style));

    const decorations: string[] = [];
    if (style?.u) decorations.push('underline');
    if (style?.st) decorations.push('line-through');
    this.input.style.textDecoration = decorations.length
      ? decorations.join(' ')
      : 'none';

    // Same ink rule as the painted cell, so entering edit mode on a filled
    // cell does not flip its text color.
    this.input.style.color = getCellTextColor(
      this.theme,
      this.getThemeColor('cellTextColor'),
      style?.bg,
      style?.tc,
    );
    this.input.style.backgroundColor =
      style?.bg || this.getThemeColor('cellBGColor');
    this.input.style.textAlign = style?.al || 'left';

    // Vertical alignment via flexbox on the container
    const va = style?.va || 'top';
    this.container.style.display = 'flex';
    this.container.style.alignItems =
      va === 'middle' ? 'center' : va === 'bottom' ? 'flex-end' : 'flex-start';

    // The style arrives after the editor was sized for its text.
    if (this.isShown()) this.adjustSize();
  }

  private handleInput(): void {
    this.activatePrimedInput();
    if (this.composing) {
      this.adjustSize();
      return;
    }
    this.renderInput();
    this.adjustSize();
  }

  private handleBeforeInput(e: InputEvent): void {
    if (this.enterInputSuppressed) {
      e.preventDefault();
      if (
        e.inputType === 'insertParagraph' ||
        e.inputType === 'insertLineBreak'
      ) {
        this.enterInputSuppressed = false;
      }
      return;
    }
    if (
      e.inputType === 'insertText' &&
      !this.pasting &&
      !this.composing &&
      !e.isComposing &&
      HangulPattern.test(e.data ?? '')
    ) {
      this.uncomposedHangul = true;
    }
  }

  private handleKeyDown(): void {
    // The IME answers an Enter before the next key goes down.
    this.enterInputSuppressed = false;
  }

  private handleCompositionStart(): void {
    this.activatePrimedInput();
    this.composing = true;
  }

  private handlePaste(e: ClipboardEvent): void {
    e.preventDefault();
    const text = e.clipboardData?.getData('text/plain') ?? '';
    // WebKit fires `beforeinput` for this; pasted Hangul is not IME input.
    this.pasting = true;
    try {
      document.execCommand('insertText', false, text);
    } finally {
      this.pasting = false;
    }
  }

  private handleCompositionEnd(): void {
    this.composing = false;
    this.renderInput();
    this.adjustSize();
  }

  private updateFrame(
    left: number,
    top: number,
    width: number,
    height: number,
    maxWidth: number,
    maxHeight: number,
  ): void {
    this.minWidth = width;
    this.minHeight = height;
    this.maxWidth = maxWidth;
    this.maxHeight = maxHeight;

    this.container.style.left = left + 'px';
    this.container.style.top = top + 'px';
  }

  private adjustSize(): void {
    // Temporarily shrink to min dimensions so scroll sizes measure the content
    this.input.style.width = this.minWidth + 'px';
    this.input.style.height = this.minHeight + 'px';

    const width = Math.min(
      Math.max(this.minWidth, this.input.scrollWidth),
      this.maxWidth,
    );
    const height = Math.min(
      Math.max(this.minHeight, this.input.scrollHeight),
      this.maxHeight,
    );

    this.container.style.width = width + 'px';
    this.container.style.height = height + 'px';
    this.input.style.width = width + 'px';
    this.input.style.height = height + 'px';
    this.input.style.overflowY =
      this.input.scrollHeight > this.maxHeight ? 'auto' : 'hidden';
  }

  private renderInput(): void {
    if (this.composing) {
      return;
    }

    const text = this.input.innerText;
    if (!text.startsWith('=')) {
      return;
    }

    const tokens = extractTokens(text);
    const contents: Array<string> = [];
    let refIndex = 0;
    for (const token of tokens) {
      if (token.type === 'REFERENCE') {
        contents.push(
          `<span style="color: ${getFormulaRangeColor(this.theme, refIndex)}">${escapeHTML(token.text)}</span>`,
        );
        refIndex++;
        continue;
      }
      if (token.type === 'NUM') {
        contents.push(
          `<span style="color: ${this.getThemeColor('tokens.NUM')}">${escapeHTML(token.text)}</span>`,
        );
        continue;
      }

      contents.push(escapeHTML(token.text));
    }

    const textRange = toTextRange(this.input);
    this.input.innerHTML = '=' + contents.join('');
    if (textRange) {
      setTextRange(this.input, textRange);
    }
  }

  private getThemeColor(key: ThemeKey): string {
    return getThemeColor(this.theme, key);
  }

  private activatePrimedInput(): void {
    if (!this.primed) {
      return;
    }
    this.primed = false;
    this.applyEditingAppearance();
    this.onPrimedActivate?.();
  }

  private applyEditingAppearance(): void {
    this.container.style.pointerEvents = 'auto';
    this.input.style.outline = `2px solid ${this.getThemeColor('activeCellColor')}`;
    this.input.style.color = this.getThemeColor('cellTextColor');
    this.input.style.backgroundColor = this.getThemeColor('cellBGColor');
    this.input.style.caretColor = this.getThemeColor('cellTextColor');
  }

  private applyPrimedAppearance(): void {
    this.container.style.pointerEvents = 'none';
    this.input.style.outline = 'none';
    this.input.style.color = 'transparent';
    this.input.style.backgroundColor = 'transparent';
    this.input.style.caretColor = 'transparent';
  }
}
