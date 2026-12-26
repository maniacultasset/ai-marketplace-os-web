import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it, vi } from "vitest"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"

const rectAt = (top: number, height = 40) => ({ top, bottom: top + height, left: 0, right: 200, width: 200, height, x: 0, y: top, toJSON: () => ({}) })

function Picker() {
  return (
    <>
      <Popover>
        <PopoverTrigger>Country</PopoverTrigger>
        <PopoverContent>Countries</PopoverContent>
      </Popover>
      <div data-pinned-bar="">Save changes</div>
    </>
  )
}
const side = () => screen.getByText("Countries").getAttribute("data-side")

it("opens over its box when a pinned bar leaves no room under it, measured again at each opening", async () => {
  const user = userEvent.setup()
  // jsdom has no layout: without a window size every side is "full" and the list flips.
  vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(768)
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1024)
  render(<Picker />)
  const box = screen.getByText("Country")
  vi.spyOn(screen.getByText("Save changes"), "getBoundingClientRect").mockReturnValue(rectAt(700, 68))
  const at = vi.spyOn(box, "getBoundingClientRect").mockReturnValue(rectAt(600))
  await user.click(box)
  expect(side()).toBe("top")
  await user.click(box)
  expect(screen.queryByText("Countries")).toBeNull()
  at.mockReturnValue(rectAt(200))
  await user.click(box)
  expect(side()).toBe("bottom")
})
