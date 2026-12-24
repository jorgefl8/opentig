import type { RefObject } from "react"
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"

import { cn } from "@/lib/utils"

// Hover-intent delay for every tooltip in the app: long enough that tooltips
// stop firing while the pointer only crosses a toolbar, short enough to still
// feel like a hover hint.
const TOOLTIP_DELAY_MS = 600
// Shorter for a file row, whose tooltip is the only place its whole path shows.
const FILE_PATH_TOOLTIP_DELAY_MS = 300

function TooltipProvider({
  delay = TOOLTIP_DELAY_MS,
  ...props
}: TooltipPrimitive.Provider.Props) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delay={delay}
      {...props}
    />
  )
}

type TooltipProps = TooltipPrimitive.Root.Props & {
  /** Opens only while a child of this element is cut off: the hint repeats its text. */
  whenCutOff?: RefObject<HTMLElement | null>
}

function Tooltip({ whenCutOff, onOpenChange, ...props }: TooltipProps) {
  return (
    <TooltipPrimitive.Root
      data-slot="tooltip"
      {...props}
      onOpenChange={(open, details) => {
        // Measured as it opens: a list measuring every row it draws scrolls worse.
        if (open && whenCutOff && !hasCutOffChild(whenCutOff.current)) details.cancel()
        else onOpenChange?.(open, details)
      }}
    />
  )
}

function hasCutOffChild(element: HTMLElement | null): boolean {
  return element !== null && [...element.children].some((child) => child.scrollWidth > child.clientWidth)
}

function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

// Drawn pointing up. Its last pixel row lies on the popup's border: the fill hides
// that stretch and the line takes over from it, so one border runs around both.
// The popup is the arrow's frame of reference, inside its border, while Base UI
// centers the arrow from the outside: hence the one pixel margins. Both sizes are
// even, so turning it for a side keeps it on whole pixels.
const ARROW_LINE = "M0 7.5H1C1.9 7.5 2.6 7.2 3.2 6.6L6 3.9C6.55 3.35 7.45 3.35 8 3.9L10.8 6.6C11.4 7.2 12.1 7.5 13 7.5H14"

function TooltipArrowShape() {
  return (
    <svg className="block" width="14" height="8" viewBox="0 0 14 8" fill="none" aria-hidden="true">
      {/* The border color can be see-through, so the line lies on the popup's color, as the popup's own border does. */}
      <path d={ARROW_LINE} className="fill-popover stroke-popover" />
      <path d="M0 7H14V8H0Z" className="fill-popover" />
      <path d={ARROW_LINE} className="stroke-border" />
    </svg>
  )
}

function TooltipContent({
  className,
  side = "top",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  anchor,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<
    TooltipPrimitive.Positioner.Props,
    "align" | "alignOffset" | "anchor" | "side" | "sideOffset"
  >) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        anchor={anchor}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50 data-[anchor-hidden]:invisible"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            "relative z-50 inline-flex w-fit max-w-xs origin-(--transform-origin) items-center gap-1.5 wrap-anywhere **:data-[slot=kbd]:shrink-0 **:data-[slot=kbd]:wrap-normal rounded-xl border border-border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md has-data-[slot=kbd]:pr-1.5 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-lg data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className
          )}
          {...props}
        >
          {children}
          <TooltipPrimitive.Arrow className="z-50 h-2 w-3.5 data-[side=bottom]:-ml-px data-[side=top]:-ml-px data-[side=inline-end]:-mt-px data-[side=inline-start]:-mt-px data-[side=left]:-mt-px data-[side=right]:-mt-px data-[side=bottom]:-top-2 data-[side=inline-end]:-left-[11px] data-[side=inline-end]:-rotate-90 data-[side=inline-start]:-right-[11px] data-[side=inline-start]:rotate-90 data-[side=left]:-right-[11px] data-[side=left]:rotate-90 data-[side=right]:-left-[11px] data-[side=right]:-rotate-90 data-[side=top]:-bottom-2 data-[side=top]:rotate-180">
            <TooltipArrowShape />
          </TooltipPrimitive.Arrow>
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  )
}

export { FILE_PATH_TOOLTIP_DELAY_MS, Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
