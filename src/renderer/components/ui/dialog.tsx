import { createContext, memo, use, useState, type ComponentProps, type ReactNode } from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { Drawer } from "@base-ui/react/drawer"
import { IconAlertTriangle, IconX } from "@tabler/icons-react"

import { Button } from "@/components/ui/button"
import { useMobileLayout } from "@/lib/use-mobile-layout"
import { cn } from "@/lib/utils"

const DialogState = createContext({ open: false, sheet: false })

/**
 * Every dialog of the app: a centered box, or on a phone a sheet from the bottom that closes by
 * dragging it down. Which one it is stays put while it's open, so what's typed survives a rotation.
 */
function Dialog({ open, onOpenChange, sheet: sheetOnPhone = true, children }: {
  open: boolean
  onOpenChange?(open: boolean): void
  /** Off for what isn't a sheet on a phone either, such as the command palette. */
  sheet?: boolean
  children: ReactNode
}) {
  const wanted = useMobileLayout() && sheetOnPhone
  const [sheet, setSheet] = useState(wanted)
  if (!open && sheet !== wanted) setSheet(wanted)
  const Root = sheet ? Drawer.Root : DialogPrimitive.Root
  return (
    <DialogState value={{ open, sheet }}>
      <Root open={open} onOpenChange={(next: boolean) => onOpenChange?.(next)}>{children}</Root>
    </DialogState>
  )
}

const DialogClose = DialogPrimitive.Close

/** What it said while it was open, so it doesn't go blank or change as it fades out. */
const KeptWhileClosing = memo(function KeptWhileClosing({ children }: { open: boolean; children: ReactNode }) {
  return children
}, (_, next) => !next.open)

/** `small` asks or takes one field, `form` takes several, `list` browses or writes something long, and `table` shows records. */
type DialogSize = "small" | "form" | "list" | "table"

function DialogPopup({
  className,
  children,
  size = "form",
  locked = false,
  ...props
}: Omit<DialogPrimitive.Popup.Props, "className"> & {
  className?: string
  size?: DialogSize
  /** Doesn't follow a drag, while an answer is being sent. */
  locked?: boolean
}) {
  const { open, sheet } = use(DialogState)
  // Nested FloatingPortals mount inside the parent portal by default, so a
  // confirm from Settings inherits that popup's transform and overflow.
  // Always land on `document.body` instead.
  const container = typeof document === "undefined" ? undefined : document.body
  const content = <KeptWhileClosing open={open}>{children}</KeptWhileClosing>
  if (sheet) {
    return (
      <Drawer.Portal container={container} className="mobile-sheet-layer">
        <Drawer.Backdrop forceRender className="mobile-sheet-backdrop" />
        <Drawer.Viewport className="mobile-sheet-viewport">
          <Drawer.Popup
            data-slot="dialog-popup"
            data-size={size}
            data-sheet=""
            className={cn("mobile-sheet dialog", (size === "list" || size === "table") && "tall", className)}
            {...(locked ? { "data-base-ui-swipe-ignore": "" } : {})}
            {...(props as Drawer.Popup.Props)}
          >
            <div className="mobile-sheet-handle" aria-hidden="true" />
            <Drawer.Content className="contents">{content}</Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    )
  }
  return (
    <DialogPrimitive.Portal
      container={container}
      // Pierre's virtualized diff headers create their own stacking layers.
      // The portal itself must be a positioned top-level layer; putting z-index
      // only on its children let those headers paint over the upper part of a
      // dialog while the rest of the popup remained visible below the diff.
      data-slot="dialog-portal"
      className="fixed inset-0 isolate z-[1000]"
    >
      <DialogPrimitive.Backdrop
        // Nested dialogs omit their backdrop unless forced, which leaves the
        // parent fully visible around the child (a card sitting on Settings).
        forceRender
        data-slot="dialog-backdrop"
        className="fixed inset-0 z-0 bg-black/45 backdrop-blur-[2px] duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
      />
      <DialogPrimitive.Popup
        data-slot="dialog-popup"
        data-size={size}
        className={cn(
          "dialog fixed top-1/2 left-1/2 z-10 -translate-x-1/2 -translate-y-1/2 origin-center overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl shadow-black/30 duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
      >
        {content}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  )
}

/**
 * The title and what it's about. A dialog has one way out in sight: its Cancel button when there's
 * something to confirm, or the X this shows with `close` when changes are saved as they're made.
 */
function DialogHeader({ children, actions, close, closeDisabled }: {
  children: ReactNode
  /** Beside the X, what applies to everything below. */
  actions?: ReactNode
  /** The accessible name of the X. */
  close?: string
  closeDisabled?: boolean
}) {
  return (
    <header className="dialog-header">
      <div className="dialog-heading">{children}</div>
      {(actions || close) && (
        <div className="dialog-header-actions">
          {actions}
          {close && <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label={close} disabled={closeDisabled} />}><IconX /></DialogClose>}
        </div>
      )}
    </header>
  )
}

/** What scrolls. `flush` reaches the edges, for a list beside its detail. */
function DialogBody({ className, flush = false, ...props }: ComponentProps<"div"> & { flush?: boolean }) {
  return <div className={cn("dialog-body", flush && "flush", className)} {...props} />
}

/** Cancel first and the main button last; on a phone they stack with the main one on top. */
function DialogFooter({ className, ...props }: ComponentProps<"footer">) {
  return <footer className={cn("dialog-footer", className)} {...props} />
}

/** What went wrong, beside the buttons that can try again. */
function DialogError({ children }: { children: ReactNode }) {
  if (!children) return null
  return <p className="dialog-error" role="alert"><IconAlertTriangle aria-hidden="true" /><span>{children}</span></p>
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("font-semibold tracking-tight", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogPopup,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogError,
  DialogTitle,
  DialogDescription,
}
