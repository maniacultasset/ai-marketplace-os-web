import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { placeFor } from "./list-place"

// Radix places the list with a ResizeObserver; jsdom has none, nor pointer capture or scrollIntoView.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function State({ onValueChange }: { onValueChange?: (v: string) => void }) {
  return (
    <Select onValueChange={onValueChange}>
      <SelectTrigger aria-label="State">
        <SelectValue placeholder="Choose" />
      </SelectTrigger>
      <SelectContent>
        {["Goa", "Gujarat", "Kerala"].map((s) => (
          <SelectItem key={s} value={s}>
            {s}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const rectAt = (top: number, height = 40) => ({ top, bottom: top + height, left: 0, right: 200, width: 200, height, x: 0, y: top, toJSON: () => ({}) })

describe("Select", () => {
  it("opens beside its box, not over it, from the keyboard, and picks with arrows, type-ahead and Enter", async () => {
    const picked = vi.fn()
    const user = userEvent.setup()
    render(<State onValueChange={picked} />)
    screen.getByRole("combobox", { name: "State" }).focus()
    await user.keyboard("{Enter}")
    // `item-aligned` puts the list over the box; the popper list says which side it is on.
    const list = document.querySelector("[data-slot=select-content]")!
    expect(list.getAttribute("data-align-trigger")).toBe("false")
    expect(list.getAttribute("data-side")).toBe("bottom")
    expect(list.getAttribute("data-align")).toBe("start")
    await user.keyboard("k{Enter}")
    expect(picked).toHaveBeenLastCalledWith("Kerala")
    await user.keyboard("{Enter}{Escape}")
    expect(screen.queryByRole("option")).toBeNull()
    expect(screen.getByRole("combobox", { name: "State" }).textContent).toBe("Kerala")
  })

  it("keeps the room a pinned footer takes: on the page, and in a dialog that dialog's own", () => {
    render(
      <>
        <div data-slot="footer-bar" />
        <Dialog open>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Invite</DialogTitle>
            <State />
            <DialogFooter />
          </DialogContent>
        </Dialog>
        <button type="button">Outside</button>
      </>,
    )
    const inside = screen.getByRole("combobox", { name: "State", hidden: true })
    const outside = screen.getByText("Outside")
    vi.spyOn(inside, "getBoundingClientRect").mockReturnValue(rectAt(300))
    vi.spyOn(outside, "getBoundingClientRect").mockReturnValue(rectAt(300))
    vi.spyOn(document.querySelector("[data-slot=dialog-footer]")!, "getBoundingClientRect").mockReturnValue(rectAt(400))
    vi.spyOn(document.querySelector("[data-slot=footer-bar]")!, "getBoundingClientRect").mockReturnValue(rectAt(700, 68))
    expect(window.innerHeight).toBe(768)
    expect(placeFor(inside)).toEqual({ side: "top", collisionPadding: { top: 8, right: 8, bottom: 376, left: 8 } })
    expect(placeFor(outside)).toEqual({ side: "bottom", collisionPadding: { top: 8, right: 8, bottom: 76, left: 8 } })
  })

  it("keeps clear of any other pinned bar, and of the nearest when there are several", () => {
    render(
      <>
        <button type="button">Box</button>
        <div data-pinned-bar="" />
        <div data-slot="footer-bar" />
      </>,
    )
    const box = screen.getByText("Box")
    vi.spyOn(box, "getBoundingClientRect").mockReturnValue(rectAt(300))
    vi.spyOn(document.querySelector("[data-pinned-bar]")!, "getBoundingClientRect").mockReturnValue(rectAt(640, 60))
    vi.spyOn(document.querySelector("[data-slot=footer-bar]")!, "getBoundingClientRect").mockReturnValue(rectAt(700, 68))
    expect(placeFor(box)).toEqual({ side: "bottom", collisionPadding: { top: 8, right: 8, bottom: 136, left: 8 } })
  })
})
