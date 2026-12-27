import { IconCopy } from "@tabler/icons-react";
import { toast } from "sonner";
import { copyText } from "@wafflebase/core/clipboard";

import { Button } from "@/components/ui/button";
import { messageMessages } from "./message.messages";

async function copyCode(text: string) {
  try {
    await copyText(text);
    toast.success(messageMessages().toasts.codeCopied);
  } catch {
    toast.error(messageMessages().toasts.codeCopyFailed);
  }
}

/**
 * A fenced code block in a chat message (`docs/design/chat-markdown.md`
 * § Rendering): monochrome mono text that scrolls sideways on its own, so
 * the log never does, with a copy button for the content (no fences, no
 * language label).
 *
 * The scrolling `<pre>` is focusable under the row's roving tab stop
 * (`tabbable`), so a keyboard user can scroll it; the copy button follows
 * the same rule. On a fine pointer the button shows on hover and focus; on
 * a coarse pointer it is always there, and the block reserves its width so
 * it never covers the first line.
 */
export function CodeBlock({
  code,
  lang,
  tabbable,
}: {
  code: string;
  lang: string | null;
  tabbable: boolean;
}) {
  return (
    <div className="group/code relative min-w-0">
      <pre
        tabIndex={tabbable ? 0 : -1}
        aria-label={
          lang
            ? messageMessages().body.codeIn(lang)
            : messageMessages().body.code
        }
        className="overflow-x-auto whitespace-pre rounded-md border border-border bg-muted p-2 pr-9 font-mono text-xs leading-5 text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:pr-12"
      >
        {lang && (
          <span className="block text-xs text-muted-foreground">{lang}</span>
        )}
        <code>{code}</code>
      </pre>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={messageMessages().body.copyCode}
        tabIndex={tabbable ? undefined : -1}
        onClick={() => void copyCode(code)}
        className="absolute right-0.5 top-0.5 size-7 text-muted-foreground opacity-0 group-hover/code:opacity-100 group-focus-within/code:opacity-100 focus-visible:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100"
      >
        <IconCopy />
      </Button>
    </div>
  );
}
