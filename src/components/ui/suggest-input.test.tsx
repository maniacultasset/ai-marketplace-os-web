import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { useForm } from "react-hook-form"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { SuggestInput } from "./suggest-input"

// Radix places the list with a ResizeObserver; jsdom has none, and no scrollIntoView either.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(cleanup)

const FIBRES = ["Cotton", "Polyester", "Viscose", "Linen"]
const box = () => screen.getByLabelText("Fibre") as HTMLInputElement
const options = () => screen.queryAllByRole("option").map((o) => o.textContent)
const activeText = () => document.getElementById(box().getAttribute("aria-activedescendant") ?? "")?.textContent

function Form({
  initial = "",
  suggestions = FIBRES,
  onSubmit = () => {},
  onBlur,
}: {
  initial?: string
  suggestions?: string[]
  onSubmit?: () => void
  onBlur?: () => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      <label htmlFor="fibre">Fibre</label>
      <SuggestInput id="fibre" name="fibre" maxLength={120} aria-invalid aria-describedby="hint" data-testid="fibre" suggestions={suggestions} value={value} onChange={(e) => setValue(e.target.value)} onBlur={onBlur} />
      <button type="submit">Save</button>
    </form>
  )
}

describe("SuggestInput", () => {
  it("keeps the box's own attributes and says it is a combobox, closed", () => {
    render(<Form />)
    const el = screen.getByRole("combobox", { name: "Fibre" })
    expect(el).toBe(screen.getByTestId("fibre"))
    expect({ id: el.id, name: el.getAttribute("name"), max: el.getAttribute("maxlength"), invalid: el.getAttribute("aria-invalid"), by: el.getAttribute("aria-describedby") }).toEqual({
      id: "fibre",
      name: "fibre",
      max: "120",
      invalid: "true",
      by: "hint",
    })
    expect(el.getAttribute("aria-expanded")).toBe("false")
    expect(el.getAttribute("aria-controls")).toBeNull()
    expect(options()).toEqual([])
  })

  it("does not open on focus alone, and opens the whole list on a click", async () => {
    render(<Form initial="Linen" />)
    await userEvent.tab()
    expect(document.activeElement).toBe(box())
    expect(options()).toEqual([])
    await userEvent.click(box())
    expect(options()).toEqual(FIBRES)
    expect(box().getAttribute("aria-expanded")).toBe("true")
    expect(box().getAttribute("aria-controls")).toBe(screen.getByRole("listbox", { name: "Suggestions" }).id)
    expect(document.activeElement).toBe(box())
  })

  it("filters while typing, keeps any typed text, and closes when nothing matches", async () => {
    render(<Form />)
    await userEvent.type(box(), "L")
    expect(options()).toEqual(["Polyester", "Linen"])
    await userEvent.type(box(), "in")
    expect(options()).toEqual(["Linen"])
    await userEvent.type(box(), "seed blend")
    expect(options()).toEqual([])
    expect(box().getAttribute("aria-expanded")).toBe("false")
    expect(box().value).toBe("Linseed blend")
  })

  it("matches a code typed with a space, and has nothing to add once it is typed in full", async () => {
    render(<Form suggestions={["neck_style", "occasion"]} />)
    await userEvent.type(box(), "neck s")
    expect(options()).toEqual(["neck_style"])
    await userEvent.clear(box())
    await userEvent.type(box(), "occasion")
    expect(options()).toEqual([])
  })

  it("moves with the arrows, wraps, and Enter takes the active one without submitting", async () => {
    const onSubmit = vi.fn()
    render(<Form onSubmit={onSubmit} />)
    box().focus()
    await userEvent.keyboard("{ArrowDown}")
    expect(activeText()).toBe("Cotton")
    await userEvent.keyboard("{ArrowUp}")
    expect(activeText()).toBe("Linen")
    await userEvent.keyboard("{ArrowDown}{ArrowDown}")
    expect(activeText()).toBe("Polyester")
    expect(screen.getAllByRole("option", { selected: true }).map((o) => o.textContent)).toEqual(["Polyester"])
    await userEvent.keyboard("{Enter}")
    expect(box().value).toBe("Polyester")
    expect(options()).toEqual([])
    expect(onSubmit).not.toHaveBeenCalled()
    await userEvent.keyboard("{Enter}")
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it("Enter submits what was typed while no suggestion is active", async () => {
    const onSubmit = vi.fn()
    render(<Form onSubmit={onSubmit} />)
    await userEvent.type(box(), "Cot{Enter}")
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(box().value).toBe("Cot")
    expect(options()).toEqual([])
  })

  it("Tab moves on and keeps the typed text", async () => {
    render(<Form />)
    await userEvent.type(box(), "Cot")
    await userEvent.keyboard("{ArrowDown}")
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save" }))
    expect(box().value).toBe("Cot")
    expect(options()).toEqual([])
  })

  it("a press on a suggestion fills the box, keeps the focus and does not blur it", async () => {
    const onBlur = vi.fn()
    render(<Form onBlur={onBlur} />)
    await userEvent.click(box())
    await userEvent.click(screen.getByRole("option", { name: "Viscose" }))
    expect(box().value).toBe("Viscose")
    expect(document.activeElement).toBe(box())
    expect(onBlur).not.toHaveBeenCalled()
    expect(options()).toEqual([])
    await userEvent.tab()
    expect(onBlur).toHaveBeenCalledTimes(1)
  })

  it("Escape closes the list first and the dialog around it second", async () => {
    function InDialog() {
      const [open, setOpen] = useState(true)
      return (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Change the fibre</DialogTitle>
            <Form />
          </DialogContent>
        </Dialog>
      )
    }
    render(<InDialog />)
    await userEvent.click(box())
    expect(options()).toEqual(FIBRES)
    await userEvent.keyboard("{Escape}")
    expect(options()).toEqual([])
    expect(within(screen.getByRole("dialog")).getByLabelText("Fibre")).toBe(box())
    await userEvent.click(box())
    await userEvent.click(screen.getByRole("option", { name: "Linen" }))
    expect(box().value).toBe("Linen")
    await userEvent.keyboard("{Escape}")
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("works with register(): a pick is a change, a blur validates, and a reset is read by the next key", async () => {
    function Registered() {
      const form = useForm({ defaultValues: { category: "" }, mode: "onBlur" })
      return (
        <>
          <label htmlFor="category">Fibre</label>
          <SuggestInput id="category" suggestions={FIBRES} {...form.register("category", { required: true })} />
          <output>{form.watch("category")}</output>
          <p>{form.formState.errors.category ? "Missing" : "Fine"}</p>
          <button type="button" onClick={() => form.reset({ category: "Lin" })}>
            Reset
          </button>
          <button type="button" onClick={() => form.setFocus("category")}>
            Go to it
          </button>
        </>
      )
    }
    render(<Registered />)
    await userEvent.click(box())
    await userEvent.tab()
    expect(await screen.findByText("Missing")).toBeTruthy()
    await userEvent.click(box())
    await userEvent.click(screen.getByRole("option", { name: "Cotton" }))
    expect(screen.getByRole("status").textContent).toBe("Cotton")
    await userEvent.click(screen.getByRole("button", { name: "Reset" }))
    expect(box().value).toBe("Lin")
    await userEvent.click(screen.getByRole("button", { name: "Go to it" }))
    expect(document.activeElement).toBe(box())
    await userEvent.keyboard("e")
    expect(options()).toEqual(["Linen"])
  })

  it("is a plain text box when there is nothing to suggest", async () => {
    render(<Form suggestions={[]} />)
    await userEvent.click(box())
    await userEvent.keyboard("{ArrowDown}")
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(screen.queryByRole("listbox")).toBeNull()
  })
})
