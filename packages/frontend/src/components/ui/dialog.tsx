import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { XIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { uiMessages } from "@/components/ui/messages"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className
      )}
      {...props}
    />
  )
}

/**
 * The `phone="sheet"` form of a dialog: below `md` it stands on the bottom
 * edge, or on the keyboard, where a thumb and the field being typed in are.
 * The same element and focus trap as the centred dialog, moved by CSS, so
 * nothing remounts or flashes when the width changes. Its footer is one row
 * that stays in view while a long form scrolls. Spacing is capped in px so
 * that a one-field form still fits above the keyboard at 200% text.
 */
const PHONE_SHEET_CLASS = [
  "max-md:top-auto max-md:bottom-(--keyboard-inset) max-md:left-0 max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0",
  "max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:gap-[min(1rem,16px)] max-md:p-[min(1.5rem,24px)] max-md:pb-[calc(min(1rem,16px)+var(--safe-bottom))]",
  "max-md:max-h-[calc(100dvh-8px-var(--safe-top)-var(--keyboard-inset))]",
  "max-md:data-[state=open]:zoom-in-100 max-md:data-[state=closed]:zoom-out-100 max-md:data-[state=open]:slide-in-from-bottom max-md:data-[state=closed]:slide-out-to-bottom",
  "max-md:[&_[data-slot=dialog-footer]]:sticky max-md:[&_[data-slot=dialog-footer]]:bottom-0 max-md:[&_[data-slot=dialog-footer]]:flex-row max-md:[&_[data-slot=dialog-footer]]:bg-background max-md:[&_[data-slot=dialog-footer]]:pt-[8px]",
  // Sticky stops at the sheet's padding, so the footer's own shadow covers the
  // strip below it (and focus rings beside it) from the form scrolling behind.
  "max-md:[&_[data-slot=dialog-footer]]:shadow-[0_0_0_4px_var(--background),0_calc(min(1rem,16px)+var(--safe-bottom))_0_4px_var(--background)]",
  "max-md:[&_[data-slot=dialog-footer]>*]:min-w-0 max-md:[&_[data-slot=dialog-footer]>*]:flex-1",
]

function DialogContent({
  className,
  children,
  showCloseButton = true,
  phone = "center",
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  // False drops the corner ✕ for a dialog that draws its own close control.
  showCloseButton?: boolean
  // "sheet" for a short form or picker: a bottom sheet on a phone. A warning
  // to answer stays centred.
  phone?: "center" | "sheet"
}) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[calc((100%-var(--keyboard-inset))/2)] left-[50%] z-50 grid max-h-[calc(100dvh-2rem-var(--safe-top)-var(--safe-bottom)-var(--keyboard-inset))] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 overflow-y-auto overscroll-contain rounded-xl border p-6 shadow-lg duration-200 sm:max-w-lg [&>*]:min-w-0",
          phone === "sheet" && PHONE_SHEET_CLASS,
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close className="data-[state=open]:bg-accent data-[state=open]:text-muted-foreground absolute top-3 right-3 inline-flex size-6 items-center justify-center pointer-coarse:top-0.5 pointer-coarse:right-0.5 pointer-coarse:size-11 rounded-xs opacity-70 transition-[opacity,box-shadow] outline-hidden hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:size-4">
            <XIcon />
            <span className="sr-only">{uiMessages().close}</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-left", className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-base font-semibold leading-none", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
