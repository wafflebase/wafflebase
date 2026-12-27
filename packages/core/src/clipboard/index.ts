/**
 * Put `text` on the system clipboard, on any page. Rejects when the browser
 * refuses, so a caller can say so.
 *
 * `navigator.clipboard` exists only in secure contexts; over plain http from
 * a LAN address (a self-hosted server) `execCommand('copy')` is what is left.
 * Call this from a user gesture: both need one.
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  if (!copyWithCommand(text)) {
    throw new Error('The browser refused to copy');
  }
}

/**
 * Copy through a `copy` event. WebKit fires one only over a real selection,
 * so a hidden span lends it one. The span is never focused, because a dialog's
 * focus trap would take the focus straight back.
 */
function copyWithCommand(text: string): boolean {
  const active = document.activeElement;
  const selection = document.getSelection();
  if (!selection) return false;
  const ranges = Array.from({ length: selection.rangeCount }, (_, i) =>
    selection.getRangeAt(i),
  );

  // A text field keeps its caret apart from the document's ranges.
  const field =
    active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
      ? active
      : null;
  const [start, end] = [field?.selectionStart, field?.selectionEnd];

  const span = document.createElement('span');
  span.textContent = '.';
  span.setAttribute('aria-hidden', 'true');
  span.style.cssText =
    'position:fixed;top:0;left:0;clip-path:inset(50%);' +
    '-webkit-user-select:text;user-select:text';
  document.body.appendChild(span);

  let copied = false;
  const onCopy = (e: ClipboardEvent) => {
    // Ahead of any editor's own `copy` handler, which would write its
    // selection instead.
    e.stopImmediatePropagation();
    if (!e.clipboardData) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', text);
    copied = true;
  };
  window.addEventListener('copy', onCopy, true);
  try {
    selection.selectAllChildren(span);
    return document.execCommand('copy') && copied;
  } finally {
    window.removeEventListener('copy', onCopy, true);
    span.remove();
    selection.removeAllRanges();
    for (const range of ranges) selection.addRange(range);
    // Moving the selection out of an editable can take its focus along.
    if (active instanceof HTMLElement && document.activeElement !== active) {
      active.focus({ preventScroll: true });
    }
    // Null for a field without a caret (a checkbox, an email input).
    if (field && start != null && end != null) {
      field.setSelectionRange(start, end);
    }
  }
}
