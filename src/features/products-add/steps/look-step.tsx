/** "What does it look like?" (by hand). With photos these questions sit under "What is it?". */
import { AttrInputs, StepGroup, type StepForm } from './step-form'

export function LookStep({ f }: { f: StepForm }) {
  return (
    <>
      <AttrInputs f={f} keys={f.layout.plain} />
      <MoreLook f={f} />
    </>
  )
}

/** The rest of the look: Kuinn reads most of it from photos, and nothing waits for it. */
export function MoreLook({ f }: { f: StepForm }) {
  const keys = f.layout.groups.find((g) => g.id === 'more-look')?.keys
  if (!keys) return null
  return (
    <StepGroup f={f} id="more-look" title="More about the look" text="(optional)" open={keys.some((k) => (f.values.attrs[k.slice(5)] ?? '').trim() !== '')} errorKeys={keys}>
      <AttrInputs f={f} keys={keys} />
    </StepGroup>
  )
}
