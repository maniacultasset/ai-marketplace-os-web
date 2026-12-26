/**
 * 05 Home, first run: shown while the brand has no listings. The checklist comes from the API:
 *   Brand profile               GET /tenants/me (tone, guidelines or glossary saved); optional, not counted
 *   Brand manufacturer          GET /brand-profile (default_manufacturer set)
 *   Connect a marketplace       GET /marketplaces/accounts (at least one active account)
 *   Add a teammate who approves GET /members (someone else can approve: maker-checker); opens Invite on /team
 *     For an owner who works alone, or once owner approval is on (ADR-0031), the step is "Choose who
 *     approves": it opens the setting on Settings, with Invite as a second way, and is done once
 *     the setting is on or someone else can approve.
 *   Add your first product      GET /products
 * One next step at a time, with the one primary button. No product yet: the product. A product but
 * no listing: its draft, on the product's own page (or Products, when there are several), or its
 * category first when it was saved without one, because no draft starts before that; the ways to
 * add stay, as "Add another product" with a secondary button. The other steps are quiet link rows.
 * The route cards open the V1 add screens (guided form, its photo-first start, bulk spreadsheet),
 * with the default marketplaces chosen (`defaultListOn`: the connected ones, else those that allow a
 * draft before connecting), so the first product always gets a draft.
 */
import { Link, useNavigate } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { Page, PageHeader } from '@/components/app/page-header'
import { CardHead, LaCard } from '@/components/la/cards'
import { CONCEPT_ICON } from '@/components/la/concept-icons'
import { Icon, IconTile, type IconSource } from '@/components/la/icons'
import { ProgressRing, Stepper } from '@/components/la/progress'
import { StatusChip, TagChip } from '@/components/la/status-chip'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAiPaused } from '@/features/ai-credit/use-ai-paused'
import { useBrandProfile } from '@/features/brand/api'
import { useCurrentMarketplaceAccounts } from '@/features/marketplaces/api'
import { useBrandManufacturer } from '@/features/products/api'
import { defaultListOn, serializeListOn } from '@/features/products-add/list-on'
import { OWNER_APPROVAL_HASH, useApproverState } from '@/features/team-account/approver'
import { useCan } from '@/lib/permissions'
import { cn } from '@/lib/utils'
import { useSavedProducts, type SavedProducts } from './api'
import { ADAPTER_MARKETPLACES, brandProfileDone, setupProgress, setupSteps, type SetupStep } from './model'

type StepLink = '/setup/brand' | '/setup/manufacturer' | '/marketplaces' | '/team' | '/add'
const STEP_LINK: Record<SetupStep['id'], StepLink> = {
  brand: '/setup/brand',
  manufacturer: '/setup/manufacturer',
  marketplace: '/marketplaces',
  approver: '/team',
  product: '/add',
}

type RouteId = 'guided' | 'photos' | 'bulk'
const ROUTES: readonly { id: RouteId; icon: IconSource; title: string; sub: string; cta: string }[] = [
  { id: 'guided', icon: CONCEPT_ICON.guidedForm, title: 'Guided form', sub: 'One product, step by step.', cta: 'Start guided form' },
  { id: 'photos', icon: 'image', title: 'Photos and basics', sub: 'Start with photos. You add the price and what is on the label.', cta: 'Start with photos' },
  { id: 'bulk', icon: 'table', title: 'Upload a spreadsheet', sub: 'Many products at once.', cta: 'Upload a spreadsheet' },
]

const afterSteps = (selfApproval: boolean) =>
  [
    { label: 'You add it' },
    { label: 'Kuinn writes the listings' },
    { label: selfApproval ? 'A person approves, then it is sent' : 'A teammate approves, then it is sent' },
    { label: 'Kuinn confirms it is live' },
  ] as const

/** The approver step's label when the owner can settle it with the owner approval setting. */
const CHOOSE_APPROVER_LABEL = 'Choose who approves'

export function FirstRun({ brand, actions }: { brand: string; actions?: ReactNode }) {
  const can = useCan()
  const navigate = useNavigate()
  const profile = useBrandProfile()
  const manufacturer = useBrandManufacturer()
  const accounts = useCurrentMarketplaceAccounts()
  const products = useSavedProducts()
  const aiPaused = useAiPaused()
  const approver = useApproverState()
  const [route, setRoute] = useState<RouteId>('guided')

  const loading = profile.isPending || manufacturer.isPending || accounts.isPending || products.isPending || approver === 'loading'
  const failed = profile.isError || manufacturer.isError || accounts.isError || products.isError
  // GET /members failing leaves only the teammate step unknown.
  const approverUnknown = approver === 'unknown'
  const connected = accounts.data ? ADAPTER_MARKETPLACES.filter((m) => accounts.data.live[m]?.status === 'active') : []
  const selfApproval = profile.data?.data.owner_self_approval === true
  // An owner alone (setting off) or a brand with the setting on: the setting is the way forward,
  // so the step never asks only for a teammate invite.
  const chooseApprover = approver === 'owner_alone' || (selfApproval && approver === 'ok')
  const steps = setupSteps({
    brandDone: brandProfileDone(profile.data?.data),
    manufacturerDone: !!manufacturer.data?.data.default_manufacturer,
    activeAccounts: connected.length,
    approverDone: approver === 'ok',
    hasProducts: !!products.data && products.data.kind !== 'none',
  }).map((st) => (st.id === 'approver' && chooseApprover ? { ...st, label: CHOOSE_APPROVER_LABEL } : st))
  const progress = setupProgress(steps)
  const saved = products.data && products.data.kind !== 'none' ? products.data : null
  // Said only when it is known to be true: something besides the product is still to do.
  const othersLeft =
    !loading && !failed && steps.some((s) => s.id !== 'product' && !s.optional && s.state !== 'done' && !(approverUnknown && s.id === 'approver'))
  const canAdd = can('product:import')
  const canStart = can('listing:generate')
  const selected = ROUTES.find((r) => r.id === route)!
  const on = serializeListOn(defaultListOn(connected))
  const go = () => {
    if (route === 'bulk') void navigate({ to: '/add/bulk', search: on ? { on } : {} })
    else void navigate({ to: '/add/guided', search: { ...(on ? { on } : {}), ...(route === 'photos' ? { start: 'photos' as const } : {}) } })
  }

  return (
    <Page>
      <PageHeader
        title={brand ? `Welcome to ${brand}` : 'Welcome'}
        // The line waits for the reads (its height is kept), so it never names one step and then another.
        description={loading ? '\u00a0' : products.isError ? 'Add a product and Kuinn writes the listing.' : nextStepLine({ saved, canAdd, canStart, aiPaused, othersLeft })}
        actions={actions}
      />
      {saved ? <DraftNext saved={saved} canAdd={canAdd} canStart={canStart} aiPaused={aiPaused} /> : null}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <LaCard data-testid="setup-card">
          {loading ? (
            <SetupSkeleton />
          ) : (
            <>
              <div className="flex items-center gap-3.5">
                <ProgressRing done={progress.done} total={progress.total} label="Setup steps done" />
                <div>
                  <h3 className="text-h3 text-ink">Your setup</h3>
                  <p className="text-small text-ink-2" data-testid="setup-line">
                    {failed || approverUnknown ? 'Some steps could not be checked.' : progress.line}
                  </p>
                </div>
              </div>
              <ul className="mt-3 flex flex-col">
                {steps.map((s) => (
                  <SetupRow
                    key={s.id}
                    step={s}
                    unknown={failed || (approverUnknown && s.id === 'approver')}
                    chooseApprover={chooseApprover}
                  />
                ))}
              </ul>
            </>
          )}
        </LaCard>

        <LaCard emphasis={saved || products.isPending ? 'default' : 'selected'} data-testid="routes-card">
          {products.isPending ? (
            <Skeleton className="h-6 w-56" />
          ) : (
            <h3 className="text-h3 text-ink">{saved ? 'Add another product' : 'Fastest ways to your first listing'}</h3>
          )}
          <div role="radiogroup" aria-label={saved ? 'How to add another product' : 'How to add your first product'} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            {ROUTES.map((r) => {
              const checked = route === r.id
              return (
                <button
                  key={r.id}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  onClick={() => setRoute(r.id)}
                  data-testid={`route-${r.id}`}
                  className={cn(
                    'focus-ring tactile flex flex-col items-start justify-start rounded-card border p-4 text-left',
                    checked
                      ? 'border-brand bg-brand-bg/60 shadow-selected-inset'
                      : 'lift border-line bg-surface shadow-raised-sm hover:border-line-strong active:shadow-pressed',
                  )}
                >
                  <IconTile icon={r.icon} tone="brand" size="lg" className="size-10 rounded-tile" />
                  <h4 className="mt-3 text-h3 text-ink">{r.title}</h4>
                  <p className="mt-1 text-small text-ink-2">{r.sub}</p>
                </button>
              )
            })}
          </div>
          {products.isPending ? (
            <Skeleton className="mt-4 h-9 w-40 rounded-control" />
          ) : canAdd ? (
            <Button className="mt-4" variant={saved ? 'secondary' : 'primary'} onClick={go} disabled={accounts.isPending} data-testid="first-run-add">
              {selected.cta}
            </Button>
          ) : (
            <p className="mt-4 text-small text-ink-2">Your role cannot add products. Ask an owner or operator to add {saved ? 'one' : 'the first one'}.</p>
          )}
        </LaCard>
      </div>

      <LaCard className="mt-4">
        <CardHead title="What happens after you add a product" />
        <Stepper steps={afterSteps(selfApproval)} current={saved ? 1 : 0} className="mt-4 max-md:flex-col max-md:[&>li]:flex-row max-md:[&>li]:items-center" />
        <p className="mt-3 text-small text-ink-2" data-testid="after-steps-rule">
          {selfApproval
            ? 'Kuinn asks you only if a fact is missing. Every listing waits for a person’s approval before it is sent. Owner approval is on, so an owner can approve their own listings, and each one is recorded.'
            : 'Kuinn asks you only if a fact is missing. Every listing waits for a person’s approval before it is sent, and the person who starts a listing can’t approve it.'}
        </p>
      </LaCard>
    </Page>
  )
}

type NextStep = { canAdd: boolean; canStart: boolean; aiPaused: boolean }
type Saved = Exclude<SavedProducts, { kind: 'none' }>
const needsCategory = (saved: Saved | null) => saved?.kind === 'one' && saved.needsCategory

/** The header names the same one next step as the primary button, and never a draft that cannot start now. */
function nextStepLine({ saved, canAdd, canStart, aiPaused, othersLeft }: NextStep & { saved: Saved | null; othersLeft: boolean }): string {
  const others = othersLeft ? ' The other steps are needed before it is sent.' : ''
  const once = aiPaused ? ' once AI is back' : ''
  if (needsCategory(saved)) {
    const first = canAdd ? 'Choose a category first.' : 'An owner or operator chooses a category first.'
    return `${first} ${aiPaused ? '' : 'Then '}Kuinn can write the listing${once}.${others}`
  }
  if (saved) {
    const listing = saved.kind === 'many' ? 'a listing' : 'the listing'
    return `${canStart ? `Ask for ${listing}` : `An owner or operator asks for ${listing}`}${once}. Kuinn writes it.${others}`
  }
  return `${canAdd ? 'Add your first product.' : 'An owner or operator adds the first product.'} Kuinn writes the listing${once}.${others}`
}

/** A product is saved and nothing is written yet: the one next step, on the page that does it. */
function DraftNext({ saved, canAdd, canStart, aiPaused }: NextStep & { saved: Saved }) {
  const one = saved.kind === 'one'
  const noCategory = needsCategory(saved)
  const open = one ? 'Open your product' : 'Open your products'
  let label = open
  // Choosing a category works while AI is paused; starting a draft does not.
  if (noCategory) label = canAdd ? `${open} and choose its category` : open
  else if (canStart && !aiPaused) label = `${open} and ask for the ${one ? 'listing' : 'listings'}`
  let paused = canStart ? 'Ask for the listing once it is back.' : 'An owner or operator can ask for the listing once it is back.'
  if (noCategory) paused = canAdd ? 'You can still choose the category.' : 'An owner or operator can still choose the category.'
  return (
    <LaCard emphasis="selected" pad="sm" className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between" data-testid="draft-next">
      <div className="min-w-0">
        <p className="font-semibold text-ink">{!one ? 'Your products are saved but have no listing yet.' : noCategory ? 'Your product is saved but has no category yet.' : 'Your product is saved but has no listing yet.'}</p>
        {aiPaused ? <p className="mt-0.5 text-small text-ink-2">AI is paused. {paused}</p> : null}
      </div>
      <Button asChild className="max-sm:h-auto max-sm:min-h-11 max-sm:w-full max-sm:py-2 max-sm:text-center max-sm:whitespace-normal">
        {one ? (
          <Link to="/products/$productId" params={{ productId: saved.productId }} data-testid="first-run-draft">
            {label}
          </Link>
        ) : (
          <Link to="/products" data-testid="first-run-draft">
            {label}
          </Link>
        )}
      </Button>
    </LaCard>
  )
}

/** The step's link covers its whole row, so an undone step is one big target on a phone. */
const ROW_LINK = "focus-ring rounded-sm after:absolute after:inset-0 after:rounded-control after:content-['']"

function SetupRow({ step, unknown, chooseApprover }: { step: SetupStep; unknown: boolean; chooseApprover: boolean }) {
  const undone = step.state !== 'done'
  const linkClass = cn(ROW_LINK, step.state === 'next' ? 'font-bold text-ink' : 'text-ink')
  const label = !undone ? (
    <span className="text-ink">{step.label}</span>
  ) : step.id === 'approver' && chooseApprover ? (
    // Opens the owner approval setting; inviting a reviewer is the other way.
    <span className="flex min-w-0 flex-wrap items-center gap-x-2">
      <Link to="/settings" hash={OWNER_APPROVAL_HASH} className={linkClass}>
        {step.label}
      </Link>
      <Link
        to="/team"
        search={{ invite: 1 }}
        className="focus-ring relative z-10 inline-flex min-h-11 items-center rounded-sm text-small text-ink-2 underline underline-offset-4 hover:text-ink"
      >
        or invite a reviewer
      </Link>
    </span>
  ) : step.id === 'approver' ? (
    // Opens "Invite a teammate" on the Team page.
    <Link to="/team" search={{ invite: 1 }} className={linkClass}>
      {step.label}
    </Link>
  ) : (
    <Link to={STEP_LINK[step.id]} className={linkClass}>
      {step.label}
    </Link>
  )
  let chip
  if (unknown) chip = <StatusChip status="not-listed">Unknown</StatusChip>
  else if (step.state === 'done') chip = <StatusChip status="live">{step.chip}</StatusChip>
  else if (step.state === 'next') chip = <StatusChip status="working">{step.chip}</StatusChip>
  else if (step.optional) chip = <TagChip tone="plain">{step.chip}</TagChip>
  else chip = <StatusChip status="draft">{step.chip}</StatusChip>
  return (
    <li
      className={cn('relative -mx-2 flex min-h-11 items-center justify-between gap-3 rounded-control px-2 text-body', undone && 'hover:bg-hover')}
      data-testid={`setup-${step.id}`}
    >
      {label}
      <span className="flex shrink-0 items-center gap-1.5">
        {chip}
        {/* chev points down in the set: turned to point right. Done rows keep its room, so the chips line up. */}
        <Icon name="chev" size={16} className={cn('-rotate-90 text-ink-3', !undone && 'invisible')} />
      </span>
    </li>
  )
}

function SetupSkeleton() {
  return (
    <div aria-busy="true">
      <div className="flex items-center gap-3.5">
        <Skeleton className="size-14 rounded-full" />
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-3 w-20" />
        </div>
      </div>
      <div className="mt-3 flex flex-col">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex min-h-11 items-center justify-between">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-[22px] w-14 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  )
}
