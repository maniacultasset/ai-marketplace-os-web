/**
 * Category picker: a searchable list of the categories the agent can list, in plain names, grouped
 * as Topwear, Bottomwear, Ethnic, Home and Other. The slug is what is saved. A current value with
 * no template stays visible and says so. The list comes from the backend (`catalog`,
 * ./catalog-categories.ts) once it is read; until then, or when the read failed, the built-in list
 * (./category-options.ts) stands in. A category's availability shows as a quiet word beside it
 * (W3C-41); it never hides one. With `onNotListed`, the last item is "My category isn’t here":
 * it leaves the category empty, so the seller can still save the product. While the backend offers the
 * seller's own words (./own-words.ts), that item gives way to "Use ‘tank tops’", which saves the words.
 */
import { ChevronsUpDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { fieldHintId, LaField } from '@/components/la'
import { IconGlyph } from '@/components/la/icons'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { CATEGORY_KEYWORDS } from './categories'
import { brandCategoryChoices, groupedChoices, isMappedCategory, UNMAPPED_CATEGORY_HINT, type CategoryOption } from './category-options'
import { pickerChoices, useCatalogCategories, type CatalogCategory } from './catalog-categories'
import { categoryText, isExactCategory, offersOwnWords, OTHER_CLOTHING, OWN_WORDS_HINT, ownWordsText, squash } from './own-words'

export const NOT_LISTED_LABEL = 'My category isn’t here'
// No field holds the seller's own category yet (ProductCreate has none), so the note promises only what is true.
export const NOT_LISTED_NOTE = 'You can still save it now without a category, and choose one once it’s in the list.'
const NOT_LISTED_VALUE = '__not_listed__'
const OWN_WORDS_VALUE = '__own_words__'

/**
 * Whole-text match: "saree" finds nothing (cmdk's default fuzzy match found T-shirts). A name also
 * matches without its spaces and marks: "t shirts" and "track-pants" find T-shirts and Track pants.
 */
export function matchCategory(value: string, search: string, keywords?: string[]): number {
  const q = search.trim().toLowerCase()
  if (!q) return 1
  const names = [value, ...(keywords ?? [])]
  if (names.join(' ').toLowerCase().replace(/_/g, ' ').includes(q)) return 1
  const bare = squash(q)
  return bare && names.some((n) => squash(n).includes(bare)) ? 1 : 0
}

/** The searchable control alone (no label), for the add form, the editor and "Change category". */
export function CategoryCombobox({
  id,
  value,
  choices,
  onChange,
  onNotListed,
  notListed = false,
  words = '',
  onUseWords,
  disabled,
  invalid,
  describedBy,
  placeholder = 'Choose a category',
  testId,
}: {
  id: string
  value: string
  choices: readonly CategoryOption[]
  onChange: (slug: string) => void
  /** Offers "My category isn’t here" as the last item. */
  onNotListed?: () => void
  /** The seller picked "My category isn’t here" (the value is empty then). */
  notListed?: boolean
  /** The seller's own words, shown while the value is `other_clothing`. */
  words?: string
  /**
   * Offers "Use ‘tank tops’" for typed words that are no category's name, in place of "My category
   * isn’t here". Pass it only while the backend offers own words (`offersOwnWords`).
   */
  onUseWords?: (words: string) => void
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
  placeholder?: string
  testId?: string
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const typed = search.trim()
  const offerWords = !!onUseWords && typed !== '' && !isExactCategory(typed, choices)
  const own = value === OTHER_CLOTHING ? categoryText(value, words) : null
  const current = choices.find((c) => c.value === value)
  const shown = own ?? (current ? (current.mapped ? current.label : `${current.label} (no template)`) : notListed && !value ? NOT_LISTED_LABEL : null)
  const change = (on: boolean) => {
    setOpen(on)
    if (on) setSearch('')
  }
  const close = () => change(false)
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          className="w-full justify-between font-normal"
          data-testid={testId}
        >
          <span className={cn('min-w-0 truncate text-left', shown ? 'text-ink' : 'text-muted-foreground')}>{shown ?? placeholder}</span>
          <IconGlyph icon={ChevronsUpDown} size={16} className="text-ink-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-[min(18rem,calc(100vw-2rem))] p-0" align="start">
        <Command label="Categories" filter={matchCategory}>
          <CommandInput value={search} onValueChange={setSearch} placeholder={onUseWords ? 'Search or type your own' : 'Search categories'} />
          <CommandList className="max-h-72">
            {offerWords ? null : <CommandEmpty>{onNotListed ? 'No category matches.' : 'No category matches. Try another word.'}</CommandEmpty>}
            {groupedChoices(choices).map((g) => (
              <CommandGroup key={g.group} heading={g.label}>
                {g.items.map((c) => (
                  <CommandItem
                    key={c.value}
                    value={c.value}
                    keywords={[c.label, g.label, ...(CATEGORY_KEYWORDS[c.value] ?? [])]}
                    data-checked={c.value === value ? 'true' : undefined}
                    onSelect={() => {
                      onChange(c.value)
                      close()
                    }}
                  >
                    <span className="min-w-0 flex-1 break-words">{c.mapped ? c.label : `${c.label} (no template)`}</span>
                    {c.note ? (
                      <span className="shrink-0 text-caption text-ink-3" data-testid="category-option-note">
                        {c.note}
                      </span>
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            {offerWords ? (
              <CommandGroup forceMount>
                <CommandItem
                  value={OWN_WORDS_VALUE}
                  forceMount
                  onSelect={() => {
                    onUseWords(typed)
                    close()
                  }}
                  data-testid="category-own-words"
                >
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">Use ‘{typed}’</span>
                </CommandItem>
              </CommandGroup>
            ) : onUseWords && !typed ? (
              <>
                {own && ownWordsText(words) ? (
                  <CommandGroup>
                    <CommandItem value={OWN_WORDS_VALUE} data-checked="true" onSelect={close} data-testid="category-own-words-current">
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{own}</span>
                    </CommandItem>
                  </CommandGroup>
                ) : null}
                <p className="border-t border-line px-3 py-2.5 text-caption text-ink-2" data-testid="category-own-words-hint">
                  Not in the list? Type your own words.
                </p>
              </>
            ) : null}
            {onNotListed && !onUseWords ? (
              <>
                <CommandSeparator alwaysRender />
                <CommandGroup forceMount>
                  <CommandItem
                    value={NOT_LISTED_VALUE}
                    forceMount
                    data-checked={notListed && !value ? 'true' : undefined}
                    className="text-ink-2"
                    onSelect={() => {
                      onNotListed()
                      close()
                    }}
                    data-testid="category-not-listed"
                  >
                    {NOT_LISTED_LABEL}
                  </CommandItem>
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function CategorySelect({
  id,
  label = 'Category',
  showSource = true,
  placeholder,
  value,
  onChange,
  onBlur,
  lampsEnabled,
  error,
  hint = 'Pick the closest match. It decides which details the marketplace asks for.',
  submitCount,
  required = true,
  disabled,
  catalog,
  notListed = false,
  onNotListed,
  words = '',
  onUseWords,
}: {
  id: string
  label?: string
  /** The "You" badge under a chosen category. */
  showSource?: boolean
  placeholder?: string
  value: string
  onChange: (slug: string) => void
  onBlur?: () => void
  /** The backend's lamps switch (features/assist/flags.ts): lamps are offered only while it is on. */
  lampsEnabled: boolean
  error?: string
  hint?: ReactNode
  submitCount?: number
  /** False while the seller lets Kuinn suggest the category (SI14); a string replaces the word. */
  required?: boolean | string
  disabled?: boolean
  /** The backend's categories (`GET /catalog/categories`); null or absent: the built-in list. */
  catalog?: readonly CatalogCategory[] | null
  /** The seller picked "My category isn’t here": the note shows and nothing is required. */
  notListed?: boolean
  /** Offers "My category isn’t here" as the last item. */
  onNotListed?: () => void
  /** The seller's own words, shown while the value is `other_clothing`. */
  words?: string
  /** Takes the seller's own words; offered only while the catalog says the backend does. */
  onUseWords?: (words: string) => void
}) {
  const current = value.trim()
  const own = current === OTHER_CLOTHING
  const choices = pickerChoices(catalog, lampsEnabled, current)
  const unmapped = current !== '' && (catalog ? !catalog.some((c) => c.category === current) : !own && !isMappedCategory(current))
  const showNote = notListed && !current
  return (
    <LaField
      label={label}
      htmlFor={id}
      error={error}
      hint={unmapped ? UNMAPPED_CATEGORY_HINT : showNote ? <span data-testid={`${id}-not-listed-note`}>{NOT_LISTED_NOTE}</span> : own ? OWN_WORDS_HINT : hint}
      needsInput={unmapped && !error}
      source={current && showSource ? { kind: 'you' } : undefined}
      submitCount={submitCount}
      required={showNote ? false : required}
      confirmFix
    >
      <CategoryCombobox
        id={id}
        placeholder={placeholder}
        value={current}
        choices={choices}
        notListed={notListed}
        onNotListed={
          onNotListed
            ? () => {
                onNotListed()
                onBlur?.()
              }
            : undefined
        }
        words={words}
        onUseWords={
          onUseWords && offersOwnWords(catalog)
            ? (w) => {
                onUseWords(w)
                onBlur?.()
              }
            : undefined
        }
        onChange={(v) => {
          onChange(v)
          onBlur?.()
        }}
        disabled={disabled}
        invalid={!!error}
        describedBy={fieldHintId(id)}
        testId={`${id}-trigger`}
      />
    </LaField>
  )
}

/**
 * For spreadsheets: the value to put in the `category` column for each category the agent can
 * list. `lampsEnabled` null while the lamps switch is read (same-size placeholders).
 */
export function CategoryCodes({ lampsEnabled, className }: { lampsEnabled: boolean | null; className?: string }) {
  const choices = lampsEnabled === null ? null : brandCategoryChoices(lampsEnabled).filter((c) => c.mapped)
  return (
    <ul className={cn('flex flex-wrap gap-1.5', className)} aria-busy={choices ? undefined : true} data-testid="category-codes">
      {choices
        ? choices.map((c) => (
            <li key={c.value} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-subtle px-1.5 py-0.5 text-caption text-ink">
              {c.label}
              <code className="font-mono text-ink-2">{c.value}</code>
            </li>
          ))
        : [0, 1].map((i) => (
            <li key={i}>
              <Skeleton className="h-[22px] w-44 rounded-md" />
            </li>
          ))}
    </ul>
  )
}

/**
 * For spreadsheets, under the codes: how a row takes the seller's own words. Nothing while the
 * backend does not offer them to this brand.
 */
export function OwnWordsSheetHelp({ className }: { className?: string }) {
  const catalog = useCatalogCategories()
  if (!offersOwnWords(catalog.data?.items)) return null
  const code = 'font-mono text-ink'
  return (
    <p className={cn('text-small text-ink-2', className)} data-testid="own-words-sheet-help">
      Not in the list? Put <code className={code}>{OTHER_CLOTHING}</code> in <code className={code}>category</code> and your own words in{' '}
      <code className={code}>product_type</code>, for example tank tops.
    </p>
  )
}
