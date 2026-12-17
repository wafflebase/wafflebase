import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { IconChevronDown } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  dateInputInstant,
  dateInputValue,
  JUMP_PRESETS,
  type JumpPreset,
} from "./jump-to-date";
import { chatMessages } from "./messages";

/**
 * A day divider's label as a small ghost button that opens the jump-to-date
 * menu (Slack's wording). *Pick a date…* hands its own button to `onPick`
 * once the menu has closed, so the picker can open beside it and give focus
 * back to it.
 *
 * `floating` draws it as the chip that keeps the day in view over a
 * scrolled log: bordered on the page, and out of the tab order, since it
 * repeats a divider the keyboard reaches in the log.
 */
export function DayDividerMenu({
  label,
  onJump,
  onPick,
  floating = false,
}: {
  label: string;
  onJump: (preset: JumpPreset) => void;
  onPick: (returnTo: HTMLElement | null) => void;
  floating?: boolean;
}) {
  const t = chatMessages().jump;
  const trigger = useRef<HTMLButtonElement>(null);
  const picking = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="sm"
          aria-label={t.menuLabel(label)}
          tabIndex={floating ? -1 : undefined}
          className={cn(
            "h-6 gap-1 px-2 text-xs font-medium text-muted-foreground has-[>svg]:px-2 hover:text-foreground pointer-coarse:h-11",
            floating &&
              "border bg-background text-foreground shadow-xs hover:bg-muted dark:bg-background dark:hover:bg-muted pointer-coarse:h-8",
          )}
        >
          {label}
          <IconChevronDown aria-hidden className="size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="center"
        onCloseAutoFocus={(e) => {
          if (!picking.current) return;
          // The picker takes focus next; the trigger gets it back from it.
          picking.current = false;
          e.preventDefault();
          onPick(trigger.current);
        }}
      >
        {JUMP_PRESETS.map((preset) => (
          <DropdownMenuItem key={preset} onSelect={() => onJump(preset)}>
            {t.presets[preset]}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            picking.current = true;
          }}
        >
          {t.pickDate}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * *Pick a date…*: a native date input (localized, accessible, the OS wheel
 * on a phone — no calendar dependency) and **Go**. A popover beside the
 * divider that asked on desktop, a dialog on a phone. Closing hands focus
 * back to `returnTo`.
 */
export function JumpToDatePicker({
  open,
  anchor,
  anchorTop = false,
  returnTo,
  onOpenChange,
  onGo,
}: {
  open: boolean;
  /** What the popover sits beside: the divider button, or the log. */
  anchor: HTMLElement | null;
  /** Sit at the anchor's top edge rather than around all of it. */
  anchorTop?: boolean;
  returnTo: HTMLElement | null;
  onOpenChange: (open: boolean) => void;
  onGo: (at: Date) => void;
}) {
  const t = chatMessages().jump;
  const isMobile = useIsMobile();
  const virtualRef = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () => {
          const r = anchor?.getBoundingClientRect() ?? new DOMRect(0, 0, 0, 0);
          // Beside a whole log (the header's entry), sit at its top edge.
          return anchorTop ? new DOMRect(r.x, r.y, r.width, 0) : r;
        },
      },
    }),
    [anchor, anchorTop],
  );
  const restoreFocus = (e: Event) => {
    if (!returnTo) return;
    e.preventDefault();
    returnTo.focus({ preventScroll: true });
  };
  const form = (
    <DateForm
      onGo={(at) => {
        onOpenChange(false);
        onGo(at);
      }}
    />
  );

  if (isMobile) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent onCloseAutoFocus={restoreFocus}>
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.description}</DialogDescription>
          </DialogHeader>
          {form}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor virtualRef={virtualRef} />
      <PopoverContent
        side="bottom"
        align="center"
        aria-label={t.title}
        className="w-64"
        onCloseAutoFocus={restoreFocus}
      >
        {form}
      </PopoverContent>
    </Popover>
  );
}

function DateForm({ onGo }: { onGo: (at: Date) => void }) {
  const t = chatMessages().jump;
  const id = useId();
  const [value, setValue] = useState("");
  const at = dateInputInstant(value);
  const today = dateInputValue(new Date());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (at && value <= today) onGo(at);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <Label htmlFor={id}>{t.date}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="date"
          max={today}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          required
          autoFocus
          className="min-w-0 flex-1"
        />
        <Button type="submit" disabled={!at || value > today}>
          {t.go}
        </Button>
      </div>
    </form>
  );
}
