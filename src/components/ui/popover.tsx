import * as React from "react"
import { cn } from "@/lib/utils"
import { Popover as PopoverPrimitive } from "radix-ui"
import { placeFor, type ListPlace } from "@/components/ui/list-place"

/** Where the open content may go: measured from the trigger, never over a pinned bar (see list-place.ts). */
const PopoverBox = React.createContext<{
  hold: (el: HTMLElement | null) => void
  measure: () => ListPlace | null
} | null>(null)

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  const box = React.useRef<HTMLElement>(null)
  const value = React.useMemo(
    () => ({
      hold: (el: HTMLElement | null) => {
        box.current = el
      },
      measure: () => (box.current ? placeFor(box.current) : null),
    }),
    []
  )
  return (
    <PopoverBox.Provider value={value}>
      <PopoverPrimitive.Root data-slot="popover" {...props} />
    </PopoverBox.Provider>
  )
}

function PopoverTrigger({
  ref,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  const hold = React.useContext(PopoverBox)?.hold
  const both = React.useCallback(
    (el: HTMLButtonElement | null) => {
      hold?.(el)
      if (typeof ref === "function") return ref(el)
      if (ref) ref.current = el
    },
    [hold, ref]
  )
  return <PopoverPrimitive.Trigger ref={both} data-slot="popover-trigger" {...props} />
}

function PopoverContent(props: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PlacedContent {...props} />
    </PopoverPrimitive.Portal>
  )
}

/** Mounted each time the popover opens, so the room is measured once per opening. */
function PlacedContent({
  className,
  align = "center",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  const measure = React.useContext(PopoverBox)?.measure
  const [place] = React.useState(() => measure?.() ?? null)
  return (
    <PopoverPrimitive.Content
      data-slot="popover-content"
      align={align}
      sideOffset={sideOffset}
      side={place?.side}
      collisionPadding={place?.collisionPadding}
      className={cn(
        "z-50 flex max-h-[max(10rem,var(--radix-popover-content-available-height,100vh))] w-72 origin-(--radix-popover-content-transform-origin) flex-col gap-2.5 rounded-[10px] border border-line bg-popover p-2.5 text-sm text-popover-foreground shadow-raised-lg outline-hidden data-open:duration-[180ms] data-open:ease-[var(--ease-spring)] data-closed:duration-[120ms] data-closed:ease-[cubic-bezier(0.4,0,1,1)] data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
        className
      )}
      {...props}
    />
  )
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-0.5 text-sm", className)}
      {...props}
    />
  )
}

function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <div
      data-slot="popover-title"
      className={cn("font-medium", className)}
      {...props}
    />
  )
}

function PopoverDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
}
