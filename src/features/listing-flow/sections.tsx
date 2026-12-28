/**
 * The listing's section cards on Review (client feedback 14 and 16; rules in sections-model.ts).
 * One card per section: Title, Key features, Description, Search terms and Attributes. Each card
 * has its own limit counter, the marketplace's rules for it (GET /listings/{id}/requirements; one
 * closed line, open while editing and when the section has something to fix), its own errors beside the field they name (the checks' findings and a 422 refusal, while editing
 * too), its own Save (PATCH /listings/{id}/content: no AI runs, and the edit is locked) and its own
 * "Regenerate this section" (POST /listings/{id}/regenerate with `sections`: the agent rewrites
 * only this section into a new version that waits for approval). A locked section says "Locked:
 * your edit is kept" and offers Unlock.
 */
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { describeError, isApiError, isPhotoClash } from '@/api/errors'
import { GoToPhotos } from '@/features/products/photo-clash-link'
import { useIntentKey } from '@/api/idempotency'
import { CONCEPT_ICON, fieldHintId, Icon, IconGlyph, LaCard, StatusChip, TagChip } from '@/components/la'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { SuggestInput } from '@/components/ui/suggest-input'
import { Textarea } from '@/components/ui/textarea'
import { AI_PAUSED_REASON, isAiPausedError } from '@/features/ai-credit/model'
import { useAiPaused } from '@/features/ai-credit/use-ai-paused'
import { useRegenerateListing, useSaveContent } from '@/features/listings/api'
import { rememberJob } from '@/features/listings/job-memory'
import type { ActionState, ListingDetail } from '@/features/listings/model'
import { toast, toastError } from '@/lib/toast'
import { codePoints } from '@/lib/validation'
import { cn } from '@/lib/utils'
import { mpName, sellerFinding } from './format'
import type { ErrorItem } from './gates'
import { addOnProductLink, isRecommendation, recommendedHelp, RECOMMENDED_ID } from './recommended'
import { BULLET_MAX } from './review-model'
import {
  allowedText,
  attributeKind,
  attributeLabel,
  attributeRows,
  attributeText,
  bulletIndex,
  fieldKey,
  fullyLocked,
  keywordWhy,
  LEVEL_LABEL,
  limitsFrom,
  overLimit,
  parseAttribute,
  SECTION_LABEL,
  sectionLocks,
  sectionOf,
  sectionPatch,
  sectionRules,
  setOnVariants,
  splitTerms,
  submittedKeywords,
  unlockPatch,
  utf8Bytes,
  validateBullets,
  validateDescription,
  validateTerms,
  validateTitle,
  type AttributeValue,
  type ListingRequirements,
  type Section,
} from './sections-model'
import { ActionButton } from './ui'

const fmt = (n: number) => n.toLocaleString('en-IN')
const SAVE_NOTE = 'Saving keeps your text and locks it. Kuinn writes nothing new.'

interface Shared {
  listing: ListingDetail
  etag: string | null
  findings: readonly ErrorItem[]
  editState: ActionState
  regenerateState: ActionState
  /** `saved` is the listing as the server answered the save. */
  onSaved: (section: Section, saved: ListingDetail) => void
  /** GET /listings/{id}/requirements: undefined while it loads, null when it is not available. */
  requirements?: ListingRequirements | null
  /** Tells the page which sections hold an open, unsaved edit. Must be a stable function. */
  onEditing?: (section: Section, on: boolean) => void
}

/** The five cards, in the order the marketplace shows them. */
export function SectionCards(props: Shared) {
  return (
    <section aria-label="Listing content" className="flex flex-col gap-3" data-testid="section-cards">
      <TitleCard {...props} />
      <BulletsCard {...props} />
      <DescriptionCard {...props} />
      <KeywordsCard {...props} />
      <AttributesCard {...props} />
    </section>
  )
}

/* ---- the shell every card shares ---- */

interface Refusal {
  message: string
  ref: string | null
  path: string | null
  /** The photo and the details do not agree: the product whose Photos tab asks about it. */
  photosOf?: string
}

function useSectionActions(section: Section, { listing, etag, onSaved }: Pick<Shared, 'listing' | 'etag' | 'onSaved'>) {
  const save = useSaveContent(listing.id)
  const regenerate = useRegenerateListing(listing.id)
  const key = useIntentKey()
  const [refusal, setRefusal] = useState<Refusal | null>(null)

  function onError(e: unknown) {
    const path = isApiError(e) ? refusedPath(e.details) : null
    setRefusal({
      message:
        isApiError(e) && e.type === 'STALE_VERSION'
          ? 'Someone changed this listing while you were editing. Read the new version and edit again.'
          : path?.startsWith('attributes.') && isApiError(e) && e.status === 422
            ? `${attributeLabel(path.slice('attributes.'.length).split('.')[0]!)} comes from your product. Change it on the product page.`
            : describeError(e),
      ref: isApiError(e) ? e.correlationId : null,
      path,
      ...(isPhotoClash(e) ? { photosOf: listing.product_id } : {}),
    })
  }

  return {
    refusal,
    clearRefusal: () => setRefusal(null),
    saving: save.isPending,
    regenerating: regenerate.isPending,
    save(body: Parameters<typeof save.mutate>[0]['body'], done: () => void) {
      setRefusal(null)
      save.mutate(
        { body, etag },
        {
          onSuccess: ({ data: saved }) => {
            done()
            onSaved(section, saved)
          },
          onError,
        },
      )
    },
    unlock(paths: readonly string[]) {
      if (!listing.content) return
      setRefusal(null)
      save.mutate(
        { body: unlockPatch(listing.content, paths), etag },
        {
          onSuccess: () => toast.success(`${SECTION_LABEL[section]} unlocked`, { description: 'Kuinn may rewrite it now.' }),
          onError,
        },
      )
    },
    regenerate() {
      setRefusal(null)
      regenerate.mutate(
        { instructions: null, key: key.get(), sections: [section] },
        {
          onSuccess: (a) => {
            key.reset()
            rememberJob(listing.id, a.job_id)
            toast.success(`Rewriting the ${SECTION_LABEL[section].toLowerCase()}`, {
              description: 'Only this section changes. The new version waits for approval.',
            })
          },
          onError: (e) => {
            if (isApiError(e) && !e.isNetwork) key.reset()
            if (isAiPausedError(e)) return // the app-wide banner says so
            toastError(e, 'Couldn’t start the rewrite')
          },
        },
      )
    },
  }
}

type Actions = ReturnType<typeof useSectionActions>

/** The field a 422 names (`body.attributes.color` → `attributes.color`), else null. */
function refusedPath(details: readonly { loc: (string | number)[] }[]): string | null {
  const loc = details[0]?.loc
  if (!loc?.length) return null
  const parts = loc[0] === 'body' ? loc.slice(1) : loc
  return parts.length ? parts.join('.') : null
}

/** One finding in a line, with its severity chip. */
function FindingLine({ f }: { f: ErrorItem }) {
  const recommended = isRecommendation(f)
  return (
    <li className="flex items-start gap-2 text-small text-ink">
      <StatusChip
        status={recommended ? 'draft' : f.severity === 'error' ? 'blocked' : 'needs-you'}
        iconOnly
        label={recommended ? 'Recommended' : f.severity === 'error' ? 'Blocking' : 'Warning'}
        className="mt-px"
      />
      <span className="min-w-0 flex-1 break-words">{recommended ? 'Recommended to add. Not needed for approval.' : sellerFinding(f).message}</span>
    </li>
  )
}

function RefusalLine({ refusal, className }: { refusal: Refusal; className?: string }) {
  return (
    <p role="alert" className={cn('text-small font-semibold text-danger', className)}>
      {refusal.message} {refusal.photosOf ? <GoToPhotos productId={refusal.photosOf} /> : null} <ReferenceId id={refusal.ref} className="ml-1 font-normal" />
    </p>
  )
}

/**
 * The findings and the refusal that name one field (`fieldKey`), shown right under it. `placed`
 * collects the keys a card shows itself, so the card lists only the rest.
 */
function fieldNotes(findings: readonly ErrorItem[], refusal: Refusal | null) {
  const placed = new Set<string>()
  /** `said`: a finding the field's own text already says; the key still counts as placed. */
  const notes = (key: string, testId?: string, said?: (f: ErrorItem) => boolean) => {
    placed.add(key)
    // A missing recommended attribute says so on its own folded row: never a second time here.
    const mine = findings.filter((f) => fieldKey(f.field) === key && !isRecommendation(f) && !said?.(f))
    const refused = refusal && fieldKey(refusal.path) === key ? refusal : null
    if (!mine.length && !refused) return null
    return (
      <div className="mt-1.5 flex flex-col gap-1" data-testid={testId}>
        {mine.length ? (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {mine.map((f, i) => (
              <FindingLine key={i} f={f} />
            ))}
          </ul>
        ) : null}
        {refused ? <RefusalLine refusal={refused} /> : null}
      </div>
    )
  }
  return { notes, placed }
}

const SUMMARY = 'focus-ring w-fit cursor-pointer rounded-sm py-1 font-semibold text-ink-2 hover:text-ink'

/** The one closed line the marketplace's rules sit behind, on every card. `open` opens it by itself. */
function RulesFold({ section, mp, open, children }: { section: Section; mp: string; open: boolean; children: ReactNode }) {
  return (
    <details className="mt-3 border-t border-line pt-1 text-caption text-ink-3" open={open} data-testid={`section-${section}-rules`}>
      <summary className={SUMMARY}>
        What {mp} allows<span className="sr-only"> in {SECTION_LABEL[section].toLowerCase()}</span>
      </summary>
      {children}
    </details>
  )
}

const RulesLoading = () => (
  <div className="mt-3 border-t border-line pt-2" aria-hidden>
    <Skeleton className="h-3 w-56 max-w-full" />
  </div>
)

/** The marketplace's rules for a section, in small plain lines. */
function RulesNote({
  section,
  requirements,
  mp,
  open: unfolded,
}: {
  section: Exclude<Section, 'attributes'>
  requirements: ListingRequirements | null | undefined
  mp: string
  open: boolean
}) {
  const [open, setOpen] = useState<number | null>(null)
  if (requirements === undefined) return <RulesLoading />
  const view = sectionRules(section, requirements)
  if (!view.lines.length && !view.banned.length) return null
  return (
    <RulesFold section={section} mp={mp} open={unfolded}>
      <ul className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
        {view.lines.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
        {view.banned.map((b, i) => {
          const all = open === i
          const shown = all ? b.terms : b.terms.slice(0, 5)
          const more = b.count - shown.length
          return (
            <li key={`b${i}`} className="break-words">
              {b.label}: {shown.map((t) => `“${t}”`).join(', ')}
              {more > 0 ? ` and ${fmt(more)} more` : ''}.
              {b.terms.length > 5 ? (
                <Button variant="link" size="sm" className="ml-1 h-auto p-0 align-baseline text-caption" aria-expanded={all} onClick={() => setOpen(all ? null : i)}>
                  {all ? 'Show fewer' : 'Show all'}
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </RulesFold>
  )
}

function SectionShell({
  section,
  listing,
  counter,
  warning,
  findings,
  placed,
  editing,
  editState,
  regenerateState,
  actions,
  onEdit,
  onCancel,
  onSave,
  saveDisabled,
  rules,
  onEditing,
  children,
  editor,
}: {
  section: Section
  listing: ListingDetail
  onEditing?: Shared['onEditing']
  counter?: ReactNode
  warning?: string | null
  findings: readonly ErrorItem[]
  /** The field keys this card shows notes beside; the rest of its findings are listed below. */
  placed: ReadonlySet<string>
  editing: boolean
  editState: ActionState
  regenerateState: ActionState
  actions: Actions
  onEdit: () => void
  onCancel: () => void
  onSave: () => void
  saveDisabled?: boolean
  /** The marketplace's rules; `open` while editing, or when this section has something to fix. */
  rules?: (open: boolean) => ReactNode
  children: ReactNode
  editor: ReactNode
}) {
  const paused = useAiPaused()
  const headingId = useId()
  useEffect(() => {
    if (!editing || !onEditing) return
    onEditing(section, true)
    return () => onEditing(section, false)
  }, [editing, onEditing, section])
  const locks = sectionLocks(section, listing.locked_paths)
  const locked = locks.length > 0
  const allLocked = fullyLocked(section, listing.locked_paths)
  const label = SECTION_LABEL[section]
  const regen: ActionState = !regenerateState.show
    ? regenerateState
    : paused
      ? { show: true, enabled: false, reason: AI_PAUSED_REASON }
      : allLocked
        ? { show: true, enabled: false, reason: 'Unlock it first. Your edit is kept until you do.' }
        : regenerateState
  const rest = findings.filter((f) => sectionOf(f.field) === section && !placed.has(fieldKey(f.field) ?? ''))
  const toFix = !!warning || !!actions.refusal || findings.some((f) => sectionOf(f.field) === section && !isRecommendation(f))
  const refusal = actions.refusal && !placed.has(fieldKey(actions.refusal.path) ?? '') ? actions.refusal : null
  return (
    <LaCard pad="sm" aria-labelledby={headingId} id={`section-${section}`} className="scroll-mt-20 md:scroll-mt-4" data-testid={`section-${section}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={headingId} className="text-h3 text-ink">
          {label}
        </h3>
        {counter ? (
          <span className={cn('shrink-0 text-caption tabular-nums', warning ? 'font-semibold text-attention-ink' : 'text-ink-3')} data-testid={`section-${section}-count`}>
            {counter}
          </span>
        ) : null}
      </div>
      {locked ? (
        <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-caption text-ink-2" data-testid={`section-${section}-locked`}>
          <Icon name="lock" size={12} aria-hidden />
          {section === 'attributes' && locks.length > 1 ? `Locked: your ${locks.length} edits are kept.` : 'Locked: your edit is kept.'}
          {editState.show && editState.enabled && !editing ? (
            <Button
              variant="link"
              size="sm"
              className="h-auto p-0 text-caption"
              disabled={actions.saving}
              onClick={() => actions.unlock(locks)}
              data-testid={`section-${section}-unlock`}
            >
              Unlock
            </Button>
          ) : null}
        </p>
      ) : null}
      <div className="mt-3">{editing ? editor : children}</div>
      {warning ? (
        <p role="status" className="mt-2 text-small text-attention-ink" data-testid={`section-${section}-warning`}>
          {warning}
        </p>
      ) : null}
      {rest.length ? (
        <ul className="m-0 mt-3 flex list-none flex-col gap-1.5 p-0" data-testid={`section-${section}-findings`}>
          {rest.map((f, i) => (
            <FindingLine key={i} f={f} />
          ))}
        </ul>
      ) : null}
      {refusal ? <RefusalLine refusal={refusal} className="mt-2" /> : null}
      {rules?.(editing || toFix)}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {editing ? (
          <>
            <Button size="sm" variant="primary" disabled={actions.saving || saveDisabled} onClick={onSave} data-testid={`section-${section}-save`}>
              {actions.saving ? 'Saving…' : 'Save'}
            </Button>
            <Button size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            <span className="text-caption text-ink-3">{SAVE_NOTE}</span>
          </>
        ) : (
          <>
            <ActionButton state={editState} size="sm" variant="secondary" onClick={onEdit} data-testid={`section-${section}-edit`}>
              <IconGlyph icon={CONCEPT_ICON.edit} size={14} />
              Edit
            </ActionButton>
            <ActionButton
              state={regen}
              size="sm"
              variant="ghost"
              disabled={actions.regenerating}
              onClick={actions.regenerate}
              title="Kuinn rewrites only this section. The new version waits for approval."
              data-testid={`section-${section}-regenerate`}
            >
              <Icon name="refresh" size={14} />
              {actions.regenerating ? 'Starting…' : 'Write this section again'}
            </ActionButton>
          </>
        )}
      </div>
    </LaCard>
  )
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return children ? (
    <p id={id} role="alert" className="mt-1 text-small text-danger">
      {children}
    </p>
  ) : null
}

/** "16 / 200", "16 characters" when the marketplace sets no limit, a placeholder while loading. */
function Counter({ count, limit, unit, pending }: { count: number; limit: number | null; unit: string; pending: boolean }) {
  if (pending) return <span aria-hidden className="skeleton inline-block h-3 w-12 rounded-sm bg-subtle align-middle" />
  return <>{limit != null ? `${fmt(count)} / ${fmt(limit)}${unit === 'bytes' ? ' bytes' : ''}` : `${fmt(count)} ${unit}`}</>
}

/* ---- Title ---- */

function TitleCard(props: Shared) {
  const { listing, requirements } = props
  const content = listing.content!.content
  const actions = useSectionActions('title', props)
  const [draft, setDraft] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const id = useId()
  const limits = limitsFrom(requirements)
  const mp = mpName(listing.marketplace)
  const value = draft ?? content.title
  const count = codePoints(value.trim())
  const error = tried ? validateTitle(value) : undefined
  const { notes, placed } = fieldNotes(props.findings, actions.refusal)
  const close = () => {
    setDraft(null)
    setTried(false)
    actions.clearRefusal()
  }
  const titleNotes = notes('content.title', 'section-title-notes')
  return (
    <SectionShell
      section="title"
      {...props}
      actions={actions}
      placed={placed}
      counter={<Counter count={count} limit={limits.title} unit="characters" pending={requirements === undefined} />}
      warning={overLimit(count, limits.title, mp, 'characters')}
      editing={draft !== null}
      onEdit={() => setDraft(content.title)}
      onCancel={close}
      onSave={() => {
        setTried(true)
        if (validateTitle(value)) return
        actions.save(sectionPatch(listing.content!, { section: 'title', title: value }), close)
      }}
      rules={(open) => <RulesNote section="title" requirements={requirements} mp={mp} open={open} />}
      editor={
        <>
          <label htmlFor={id} className="sr-only">
            Title
          </label>
          <Input
            id={id}
            value={value}
            autoComplete="off"
            aria-invalid={!!error || (!!actions.refusal && fieldKey(actions.refusal.path) === 'content.title')}
            aria-describedby={fieldHintId(id)}
            onChange={(e) => setDraft(e.target.value)}
            data-testid="section-title-input"
          />
          <FieldError id={fieldHintId(id)}>{error}</FieldError>
          {titleNotes}
        </>
      }
    >
      <p className="font-sans text-body font-semibold text-ink" data-testid="section-title-value">
        {content.title}
      </p>
      {titleNotes}
    </SectionShell>
  )
}

/* ---- Key features ---- */

function BulletsCard(props: Shared) {
  const { listing, requirements } = props
  const content = listing.content!.content
  const actions = useSectionActions('bullets', props)
  const [draft, setDraft] = useState<string[] | null>(null)
  const [tried, setTried] = useState(false)
  const base = useId()
  const limits = limitsFrom(requirements)
  const mp = mpName(listing.marketplace)
  const rows = draft ?? content.bullets
  const kept = rows.filter((b) => b.trim())
  const checked = validateBullets(rows)
  const longest = Math.max(0, ...kept.map((b) => codePoints(b.trim())))
  const warning =
    overLimit(kept.length, limits.bullets, mp, 'key features') ?? overLimit(longest, limits.bullet, mp, 'characters in each key feature')
  const { notes, placed } = fieldNotes(props.findings, actions.refusal)
  const close = () => {
    setDraft(null)
    setTried(false)
    actions.clearRefusal()
  }
  const set = (i: number, text: string) => setDraft((d) => (d ?? content.bullets).map((b, j) => (j === i ? text : b)))
  // While editing, the rows are the draft's: a finding names the stored bullet at that index.
  const listNotes = notes('content.bullets')
  return (
    <SectionShell
      section="bullets"
      {...props}
      actions={actions}
      placed={placed}
      counter={<Counter count={kept.length} limit={limits.bullets} unit={kept.length === 1 ? 'key feature' : 'key features'} pending={requirements === undefined} />}
      warning={warning}
      editing={draft !== null}
      onEdit={() => setDraft([...content.bullets])}
      onCancel={close}
      onSave={() => {
        setTried(true)
        const v = validateBullets(rows)
        if (v.list || Object.keys(v.items).length) return
        actions.save(sectionPatch(listing.content!, { section: 'bullets', bullets: rows }), close)
      }}
      rules={(open) => <RulesNote section="bullets" requirements={requirements} mp={mp} open={open} />}
      editor={
        <div className="flex flex-col gap-2">
          {rows.map((b, i) => {
            const id = `${base}-${i}`
            const err = tried ? checked.items[i] : undefined
            const cap = limits.bullet ?? BULLET_MAX
            const refused = !!actions.refusal && fieldKey(actions.refusal.path) === `content.bullets[${i}]`
            return (
              <div key={i}>
                <div className="flex items-start gap-2">
                  <label htmlFor={id} className="sr-only">
                    Key feature {i + 1}
                  </label>
                  <Textarea
                    id={id}
                    rows={2}
                    value={b}
                    autoComplete="off"
                    aria-invalid={!!err || refused}
                    aria-describedby={fieldHintId(id)}
                    onChange={(e) => set(i, e.target.value)}
                    data-testid={`section-bullets-input-${i}`}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove key feature ${i + 1}`}
                    onClick={() => setDraft((d) => (d ?? content.bullets).filter((_, j) => j !== i))}
                  >
                    <Icon name="x" size={14} />
                  </Button>
                </div>
                <div className="flex justify-between gap-2">
                  <FieldError id={fieldHintId(id)}>{err}</FieldError>
                  <span className={cn('ml-auto mt-1 text-caption tabular-nums', codePoints(b.trim()) > cap ? 'text-attention-ink' : 'text-ink-3')}>
                    {fmt(codePoints(b.trim()))} / {fmt(cap)}
                  </span>
                </div>
                {notes(`content.bullets[${i}]`, `section-bullets-notes-${i}`)}
              </div>
            )
          })}
          {tried && checked.list ? (
            <p role="alert" className="text-small text-danger">
              {checked.list}
            </p>
          ) : null}
          {listNotes}
          {rows.length < 10 ? (
            <Button size="sm" variant="ghost" className="self-start" onClick={() => setDraft((d) => [...(d ?? content.bullets), ''])} data-testid="section-bullets-add">
              <Icon name="plus" size={14} />
              Add a key feature
            </Button>
          ) : null}
        </div>
      }
    >
      <ul className="m-0 list-disc pl-[18px] text-body leading-6 text-ink" data-testid="section-bullets-value">
        {content.bullets.map((b, i) => {
          const flagged = props.findings.some((f) => bulletIndex(f.field) === i)
          return (
            <li key={i}>
              <span className={cn(flagged && '-mx-1 box-decoration-clone rounded-sm bg-attention-bg px-1')}>{b}</span>
              {notes(`content.bullets[${i}]`, `section-bullets-notes-${i}`)}
            </li>
          )
        })}
      </ul>
      {listNotes}
    </SectionShell>
  )
}

/* ---- Description ---- */

function DescriptionCard(props: Shared) {
  const { listing, requirements } = props
  const content = listing.content!.content
  const actions = useSectionActions('description', props)
  const [draft, setDraft] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [more, setMore] = useState(false)
  const id = useId()
  const limits = limitsFrom(requirements)
  const mp = mpName(listing.marketplace)
  const value = draft ?? content.description
  const count = codePoints(value.trim())
  const error = tried ? validateDescription(value) : undefined
  const { notes, placed } = fieldNotes(props.findings, actions.refusal)
  const close = () => {
    setDraft(null)
    setTried(false)
    actions.clearRefusal()
  }
  const descNotes = notes('content.description', 'section-description-notes')
  return (
    <SectionShell
      section="description"
      {...props}
      actions={actions}
      placed={placed}
      counter={<Counter count={count} limit={limits.description} unit="characters" pending={requirements === undefined} />}
      warning={overLimit(count, limits.description, mp, 'characters')}
      editing={draft !== null}
      onEdit={() => setDraft(content.description)}
      onCancel={close}
      onSave={() => {
        setTried(true)
        if (validateDescription(value)) return
        actions.save(sectionPatch(listing.content!, { section: 'description', description: value }), close)
      }}
      rules={(open) => <RulesNote section="description" requirements={requirements} mp={mp} open={open} />}
      editor={
        <>
          <label htmlFor={id} className="sr-only">
            Description
          </label>
          <Textarea
            id={id}
            rows={8}
            value={value}
            autoComplete="off"
            aria-invalid={!!error || (!!actions.refusal && fieldKey(actions.refusal.path) === 'content.description')}
            aria-describedby={fieldHintId(id)}
            onChange={(e) => setDraft(e.target.value)}
            data-testid="section-description-input"
          />
          <FieldError id={fieldHintId(id)}>{error}</FieldError>
          {descNotes}
        </>
      }
    >
      <p className={cn('text-small whitespace-pre-line text-ink-2', !more && 'line-clamp-4')} data-testid="section-description-value">
        {content.description}
      </p>
      {content.description.length > 320 ? (
        <Button variant="link" size="sm" className="mt-1" onClick={() => setMore((m) => !m)} aria-expanded={more}>
          {more ? 'Show less' : 'Show all of it'}
        </Button>
      ) : null}
      {descNotes}
    </SectionShell>
  )
}

/* ---- Search terms ---- */

function KeywordsCard(props: Shared) {
  const { listing, requirements } = props
  const keywords = listing.content!.keywords
  const search = keywords?.search_terms ?? []
  const hidden = keywords?.hidden_terms ?? []
  const actions = useSectionActions('keywords', props)
  const [draft, setDraft] = useState<{ search: string; hidden: string } | null>(null)
  const [tried, setTried] = useState(false)
  const searchId = useId()
  const hiddenId = useId()
  const limits = limitsFrom(requirements)
  const mp = mpName(listing.marketplace)
  const searchTerms = draft ? splitTerms(draft.search) : search
  const hiddenTerms = draft ? splitTerms(draft.hidden) : hidden
  const bytes = utf8Bytes(submittedKeywords(searchTerms, hiddenTerms))
  // Kuinn's own check reads the backend list alone and counts a repeat in it.
  const hiddenBytes = utf8Bytes(hiddenTerms.join(' '))
  const searchError = tried ? validateTerms(searchTerms) : undefined
  const hiddenError = tried ? validateTerms(hiddenTerms) : undefined
  const { notes, placed } = fieldNotes(props.findings, actions.refusal)
  const refusedAt = (key: string) => !!actions.refusal && fieldKey(actions.refusal.path) === key
  const close = () => {
    setDraft(null)
    setTried(false)
    actions.clearRefusal()
  }
  const searchNotes = notes('keywords.search_terms', 'section-keywords-search-notes')
  const hiddenNotes = notes('keywords.hidden_terms', 'section-keywords-hidden-notes')
  const terms = searchTerms.length + hiddenTerms.length
  return (
    <SectionShell
      section="keywords"
      {...props}
      actions={actions}
      placed={placed}
      counter={
        limits.hiddenBytes ? (
          <Counter count={bytes} limit={limits.hiddenBytes} unit="bytes" pending={false} />
        ) : (
          <Counter count={terms} limit={null} unit={terms === 1 ? 'term' : 'terms'} pending={requirements === undefined} />
        )
      }
      warning={
        overLimit(bytes, limits.hiddenBytes, mp, 'bytes of search terms and backend keywords together') ??
        overLimit(hiddenBytes, limits.hiddenBytes, mp, 'bytes of backend keywords')
      }
      editing={draft !== null}
      onEdit={() => setDraft({ search: search.join(', '), hidden: hidden.join(', ') })}
      onCancel={close}
      onSave={() => {
        setTried(true)
        if (validateTerms(searchTerms) || validateTerms(hiddenTerms)) return
        actions.save(sectionPatch(listing.content!, { section: 'keywords', searchTerms, hiddenTerms }), close)
      }}
      rules={(open) => <RulesNote section="keywords" requirements={requirements} mp={mp} open={open} />}
      editor={
        <div className="flex flex-col gap-3">
          <div>
            <label htmlFor={searchId} className="text-small font-semibold text-ink">
              Search terms
            </label>
            <Textarea
              id={searchId}
              rows={2}
              value={draft?.search ?? ''}
              autoComplete="off"
              aria-invalid={!!searchError || refusedAt('keywords.search_terms')}
              aria-describedby={fieldHintId(searchId)}
              onChange={(e) => setDraft((d) => ({ hidden: d?.hidden ?? '', search: e.target.value }))}
              data-testid="section-keywords-search"
            />
            <FieldError id={fieldHintId(searchId)}>{searchError}</FieldError>
            {searchNotes}
          </div>
          <div>
            <label htmlFor={hiddenId} className="text-small font-semibold text-ink">
              Backend keywords
            </label>
            <Textarea
              id={hiddenId}
              rows={2}
              value={draft?.hidden ?? ''}
              autoComplete="off"
              aria-invalid={!!hiddenError || refusedAt('keywords.hidden_terms')}
              aria-describedby={fieldHintId(hiddenId)}
              onChange={(e) => setDraft((d) => ({ search: d?.search ?? '', hidden: e.target.value }))}
              data-testid="section-keywords-hidden"
            />
            <FieldError id={fieldHintId(hiddenId)}>{hiddenError}</FieldError>
            {hiddenNotes}
          </div>
          <p className="text-caption text-ink-3">Separate terms with commas or new lines. Shoppers never see backend keywords.</p>
        </div>
      }
    >
      <TermList label="Search terms" terms={search} notes={searchNotes} />
      <TermList label="Backend keywords" terms={hidden} className="mt-2" notes={hiddenNotes} />
      <KeywordReasons reasons={listing.content!.keyword_reasons} terms={[...search, ...hidden]} />
    </SectionShell>
  )
}

/** Why the agent chose each term, where it comes from and where the copy uses it. */
function KeywordReasons({ reasons, terms }: { reasons: Parameters<typeof keywordWhy>[0]; terms: readonly string[] }) {
  const rows = keywordWhy(reasons, terms)
  if (!rows.length) return null
  return (
    <details className="group mt-3 text-small" data-testid="section-keywords-why">
      <summary className="focus-ring w-fit cursor-pointer rounded-sm font-semibold text-brand marker:content-none">
        Why these terms
      </summary>
      <ul className="mt-1.5 flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.term} className="min-w-0">
            <p className="break-words font-medium text-ink">{r.term}</p>
            <p className="break-words text-ink-2">Why: {r.why}</p>
            <p className="text-caption text-ink-3">
              {r.source} · {r.usedIn}
            </p>
          </li>
        ))}
      </ul>
    </details>
  )
}

function TermList({ label, terms, className, notes }: { label: string; terms: readonly string[]; className?: string; notes?: ReactNode }) {
  return (
    <div className={className}>
      <p className="text-caption text-ink-3">{label}</p>
      <p className="text-small break-words text-ink">{terms.length ? terms.join(', ') : 'None yet.'}</p>
      {notes}
    </div>
  )
}

/* ---- Attributes ---- */

function AttributesCard(props: Shared) {
  const { listing, requirements } = props
  const canonical = listing.content!
  const attributes = canonical.attributes ?? {}
  const fromProduct = new Set(Object.keys(canonical.attribute_sources ?? {}))
  const keys = Object.keys(attributes).sort()
  const actions = useSectionActions('attributes', props)
  const [draft, setDraft] = useState<Record<string, string> | null>(null)
  const [tried, setTried] = useState(false)
  const base = useId()
  const mp = mpName(listing.marketplace)
  const locked = new Set(sectionLocks('attributes', listing.locked_paths))
  const editable = keys.filter((k) => !fromProduct.has(k))
  const findingKeys = props.findings.map((f) => fieldKey(f.field)).filter((k): k is string => !!k)
  const rows = attributeRows(attributes as Record<string, AttributeValue>, requirements, findingKeys)
  const { notes, placed } = fieldNotes(props.findings, actions.refusal)
  // Only the values the seller changed are parsed and sent: an untouched value stays exactly as
  // stored (a list item with a comma, edge spaces), so it is never re-typed or locked.
  const touched = draft ? editable.filter((k) => (draft[k] ?? '') !== attributeText(attributes[k] as AttributeValue)) : []
  const parsed: Record<string, ReturnType<typeof parseAttribute>> = draft
    ? Object.fromEntries(touched.map((k) => [k, parseAttribute(attributeKind(attributes[k] as AttributeValue), draft[k] ?? '')]))
    : {}
  const hasError = Object.values(parsed).some((p) => p.error)
  const close = () => {
    setDraft(null)
    setTried(false)
    actions.clearRefusal()
  }
  const required = (requirements?.attributes ?? []).filter((a) => a.level === 'required')
  const editing = draft !== null

  /** No value here, and none on the variants either. */
  const missing = (r: (typeof rows)[number]) => r.value === undefined && !setOnVariants(r)
  const missingRequired = rows.filter((r) => r.requirement?.level === 'required' && missing(r)).length
  const needed = (r: (typeof rows)[number]) => r.requirement?.level === 'required' || r.requirement?.level === 'conditional'
  const about = (k: string) => props.findings.filter((f) => fieldKey(f.field) === `attributes.${k}`)
  /** Not set, not needed for approval, nothing wrong with it: folded into one row. A needed one never is. */
  const optional = (r: (typeof rows)[number]) =>
    missing(r) && !needed(r) && about(r.key).every(isRecommendation) && (r.requirement?.level === 'recommended' || about(r.key).length > 0)

  /** One attribute row: label with its level, the value (or its input), what is allowed, notes. */
  const row = (r: (typeof rows)[number], i: number) => {
    const k = r.key
    const req = r.requirement
    const level = req ? LEVEL_LABEL[req.level] : undefined
    const allowed = allowedText(req)
    const id = `${base}-${i}`
    const present = r.value !== undefined
    const canEdit = editing && present && !fromProduct.has(k)
    const kind = present ? attributeKind(r.value as AttributeValue) : 'text'
    const err = tried ? parsed[k]?.error : undefined
    const refused = !!actions.refusal && fieldKey(actions.refusal.path) === `attributes.${k}`
    // The rule beside the value only while it helps: editing, something to fix, or a needed value to add.
    const ruled = editing || refused || about(k).some((f) => !isRecommendation(f)) || (missing(r) && needed(r))
    return (
      <div key={k} className="grid gap-1 border-b border-line py-2 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:items-start sm:gap-3" data-testid={`section-attributes-row-${k}`}>
        <div className={cn('flex flex-wrap items-center gap-1.5 text-small text-ink-2', canEdit && 'pt-2')}>
          {canEdit ? <label htmlFor={id}>{attributeLabel(k)}</label> : <span>{attributeLabel(k)}</span>}
          {level ? (
            <TagChip tone="plain" className={cn('text-caption', req?.level === 'required' && missing(r) && 'border-attention-line bg-attention-bg text-attention-ink')}>
              {level}
            </TagChip>
          ) : null}
        </div>
        <div className="min-w-0">
          {canEdit ? (
            kind === 'boolean' ? (
              <Select value={draft?.[k] ?? 'No'} onValueChange={(v) => setDraft((d) => ({ ...(d ?? {}), [k]: v }))}>
                <SelectTrigger id={id} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Yes">Yes</SelectItem>
                  <SelectItem value="No">No</SelectItem>
                </SelectContent>
              </Select>
            ) : (
              <SuggestInput
                id={id}
                value={draft?.[k] ?? ''}
                inputMode={kind === 'number' ? 'decimal' : undefined}
                // A suggestion replaces the whole text, so none are offered over several values.
                suggestions={kind === 'list' && draft?.[k]?.includes(',') ? [] : (req?.allowed_values ?? [])}
                aria-invalid={!!err || refused}
                aria-describedby={fieldHintId(id)}
                onChange={(e) => setDraft((d) => ({ ...(d ?? {}), [k]: e.target.value }))}
                data-testid={`section-attributes-input-${k}`}
              />
            )
          ) : present ? (
            <p className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 text-small break-words text-ink">
              {attributeText(r.value as AttributeValue)}
              {fromProduct.has(k) ? <span className="text-caption text-ink-3">· from your product</span> : null}
              {locked.has(`attributes.${k}`) ? <Icon name="lock" size={12} aria-label="Locked" /> : null}
            </p>
          ) : setOnVariants(r) ? (
            <p className="m-0 text-small text-ink-2">Set on each variant.</p>
          ) : (
            <p className="m-0 text-small text-ink-3">
              Not set.{' '}
              {optional(r) ? recommendedHelp(k) : `Add it on the product page, then check again.`}{' '}
              <Link
                {...addOnProductLink(listing.product_id, k)}
                className="focus-ring rounded-sm font-semibold whitespace-nowrap text-brand hover:underline"
                data-testid={`section-attributes-add-${k}`}
              >
                Add on the product
              </Link>
            </p>
          )}
          {canEdit ? <FieldError id={fieldHintId(id)}>{err}</FieldError> : null}
          {ruled && allowed ? <p className="mt-0.5 text-caption text-ink-3">Allowed: {allowed}.</p> : null}
          {ruled && req?.max_length && present ? <p className="mt-0.5 text-caption text-ink-3">Up to {fmt(req.max_length)} characters.</p> : null}
          {/* The row above already says "Not set": the missing finding would say it twice. */}
          {notes(`attributes.${k}`, `section-attributes-notes-${k}`, (f) => missing(r) && f.error_code === 'MISSING_ATTRIBUTE')}
        </div>
      </div>
    )
  }

  const shown = rows.filter((r) => !optional(r))
  const folded = rows.filter(optional)
  const list = (
    <>
      {shown.map(row)}
      {folded.length ? (
        <details id={RECOMMENDED_ID} className="scroll-mt-20 py-1 text-small md:scroll-mt-4" data-testid={RECOMMENDED_ID}>
          <summary className={SUMMARY}>{folded.length} recommended to add (optional)</summary>
          {folded.map((r, i) => row(r, shown.length + i))}
        </details>
      ) : null}
    </>
  )
  const ruled = rows.filter((r) => allowedText(r.requirement))

  return (
    <SectionShell
      section="attributes"
      {...props}
      actions={actions}
      placed={placed}
      counter={
        missingRequired
          ? `${keys.length} ${keys.length === 1 ? 'value' : 'values'} · ${missingRequired} required missing`
          : `${keys.length} ${keys.length === 1 ? 'value' : 'values'}`
      }
      warning={null}
      editing={editing}
      editState={editable.length ? props.editState : { show: props.editState.show, enabled: false, reason: 'These values come from your product. Change them on the product page.' }}
      onEdit={() => setDraft(Object.fromEntries(editable.map((k) => [k, attributeText(attributes[k] as AttributeValue)])))}
      onCancel={close}
      onSave={() => {
        setTried(true)
        if (hasError) return
        const next: Record<string, AttributeValue> = { ...attributes }
        for (const k of touched) next[k] = parsed[k]!.value as AttributeValue
        actions.save(sectionPatch(canonical, { section: 'attributes', attributes: next }), close)
      }}
      // Never opens by itself: while editing, or with something to fix, each row carries its own rule.
      rules={() =>
        requirements === undefined ? (
          <RulesLoading />
        ) : required.length || ruled.length ? (
          <RulesFold section="attributes" mp={mp} open={false}>
            {required.length ? (
              <p>
                {mp} needs {required.map((a) => attributeLabel(a.key).toLowerCase()).join(', ')} for this category.
              </p>
            ) : null}
            {ruled.length ? (
              <ul className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
                {ruled.map((r) => (
                  <li key={r.key} className="break-words">
                    {attributeLabel(r.key)}: {allowedText(r.requirement)}.
                  </li>
                ))}
              </ul>
            ) : null}
          </RulesFold>
        ) : null
      }
      editor={
        <div className="flex flex-col">
          {list}
          {fromProduct.size ? <p className="mt-2 text-caption text-ink-3">Values from your product are changed on the product page.</p> : null}
        </div>
      }
    >
      {rows.length ? (
        <div className="flex flex-col" data-testid="section-attributes-value">
          {list}
        </div>
      ) : (
        <p className="text-small text-ink-2">No attributes yet.</p>
      )}
    </SectionShell>
  )
}
