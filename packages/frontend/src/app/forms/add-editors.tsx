import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { IconUserPlus } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ShareDialog } from "@/components/share-dialog";
import { useHeaderPlacement } from "@/components/header-placement";
import { formPublishMessages } from "./publish.messages";

/** `ShareDialog`'s own trigger: the one button in the host that opens a dialog. */
function findTrigger(host: HTMLElement | null): HTMLButtonElement | null {
  return host?.querySelector<HTMLButtonElement>("button[aria-haspopup='dialog']") ?? null;
}

export type AddEditorsHandle = { open: () => void };

/**
 * The form header's `share` slot. A form has two kinds of sharing — sending
 * it to respondents and inviting people to build it — so the collaborator
 * dialog is named for what it does here, "Add editors". `ShareDialog` owns
 * its trigger, so it stays mounted with that trigger hidden and this control
 * (or the phone's More menu row, through `handle`) clicks it.
 *
 * On a phone it draws nothing in the row: the title needs the room, and the
 * More menu carries the row instead.
 */
export function AddEditors({
  documentId,
  handle,
}: {
  documentId: string;
  handle?: Ref<AddEditorsHandle>;
}) {
  const placement = useHeaderPlacement();
  const t = formPublishMessages();
  const hostRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const trigger = () => findTrigger(hostRef.current);

  useImperativeHandle(handle, () => ({
    open: () => {
      const active = document.activeElement;
      returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
      trigger()?.click();
    },
  }));

  // The dialog hands focus back to its own trigger, which is hidden; send it
  // to whatever opened the dialog instead.
  useEffect(() => {
    const el = findTrigger(hostRef.current);
    if (!el) return;
    const observer = new MutationObserver(() => {
      // `aria-expanded`, not `data-state`: the tooltip around the trigger
      // writes its own `data-state` onto the same button.
      if (el.getAttribute("aria-expanded") !== "false") return;
      const target = returnFocus.current?.isConnected ? returnFocus.current : buttonRef.current;
      requestAnimationFrame(() => target?.focus());
    });
    observer.observe(el, { attributes: true, attributeFilter: ["aria-expanded"] });
    return () => observer.disconnect();
  }, []);

  if (placement === "menu") return null;

  return (
    <>
      <div ref={hostRef} hidden>
        <ShareDialog documentId={documentId} />
      </div>
      {placement === "bar" && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              ref={buttonRef}
              variant="outline"
              size="sm"
              className="h-8 min-w-8 cursor-pointer bg-transparent shadow-none hover:bg-muted dark:border-border dark:bg-transparent dark:hover:bg-muted pointer-coarse:min-w-11 has-[>svg]:px-2 xl:has-[>svg]:px-2.5"
              aria-label={t.addEditors}
              onClick={() => {
                returnFocus.current = buttonRef.current;
                trigger()?.click();
              }}
            >
              <IconUserPlus className="size-4" aria-hidden />
              <span className="sr-only xl:not-sr-only">{t.addEditors}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t.addEditors}</TooltipContent>
        </Tooltip>
      )}
    </>
  );
}
