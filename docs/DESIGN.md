# Kuinn design system

The system that screen builders work from. Source of truth:
`docs/design-reference/listing-agent-hifi-handoff.html` (tokens, components, 19 frames plus 15b, "Notes for the
build", "Not designed yet"). Screenshots of the frames are in `docs/design-reference/pdf-pages/p01..p18.png`. The
landing page takes only its structure and product truths from `ux_hi_fidelity.html` ("Aisle"), and none of its visual style.

**Product rules (non-negotiable).** Every working control calls the real API. No fake data, hardcoded counts or demo
records. Approval is always required (maker-checker). There is no autonomous or approval-off path. If the design
shows something the backend cannot do yet, render an honest state in the place the design puts it (see
"Not in the API yet"). Never add a dead button that looks live.

## Tokens (`src/index.css`)

Fixed light theme. There is no dark theme, because the hi-fi product kit has none. Never write a raw hex or px value
in a component. Use these Tailwind names:

| Token | Tailwind | Use |
|---|---|---|
| canvas `#EDF0F5` | `bg-canvas` | App background, sidebar, top bar, settings sub-nav, tint cards (matte tinted canvas) |
| surface `#FBFCFD` | `bg-surface` | Cards, panels, popovers, raised buttons, active nav tile (matte off-white) |
| field `#EEF1F6` | `bg-field` | Inset fields: inputs, textareas, select triggers, search, unchecked checkbox |
| sunken `#F4F6F9` | `bg-sunken` | Table header and row hover inside a raised container |
| subtle `#E8ECF3` | `bg-subtle` | Chips, inset tracks (segmented, progress), disabled inputs |
| hover / pressed | `bg-hover` / `bg-pressed` | Quiet hover and pressed fills for ghost buttons, nav rows, menu items |
| line / line-strong / edge-hover | `border-line` / `border-line-strong` / `hover:border-edge-hover` | Hairline edges (cards, rows) / field and button edges / field hover |
| ink / ink-2 / ink-3 | `text-ink` / `text-ink-2` / `text-ink-3` | Text 13.8:1 / secondary 6.5:1 / hints and placeholders `#586280` (4.9:1 or more on canvas, subtle, field and tinted chips) |
| brand `#2F46D6`, brand-hover, brand-bg, brand-line | `bg-brand`, `hover:bg-brand-hover`, `bg-brand-bg`, `border-brand-line` | One primary action, selected state, in progress |
| scrim | `bg-scrim` | Dialog, sheet and alert overlays (flat, never blurred) |
| success, attention, danger (+ `-bg`, `-line`, `-tint`, `-ink`) | `text-success`, `bg-attention-bg`, `border-danger-line`, `bg-attention-tint` … | Live and passed / needs you and blocked / error and destructive |
| risk `#A83A00` (+ `-bg`, `-line`, `-ink`) | `text-risk`, `bg-risk-bg`, `border-risk-line` | V2 health: the "At risk" band and High severity only. An orange between attention (Needs work) and danger (Critical), 6.2:1 on surface |
| photo `#EBE9E5` | `bg-photo` | The soft neutral behind the landing's product photos, seen only while a photo loads |
| hero-field, hero-field-corner | `hero-field`, `hero-field-corner` utilities | The landing's light field: surface fading into canvas from the top left. Hero (full bleed) and final call to action only. See **Landing hero** |

- Type: `font-display` (Bricolage Grotesque) for page and card titles, `font-sans` (DM Sans) for everything else.
  Both are self-hosted with `@fontsource-variable` (CSP `font-src 'self'`). Scale: `text-display` 34/38,
  `text-h1` 26/32, `text-h2` 20/26, `text-h3` 16/22 (all bold), `text-body` 14/20, `text-small` 13/18,
  `text-caption` 12/16. `h1`–`h4` get the display font automatically.
- Spacing: only 4, 8, 12, 16, 20, 24, 32, 48 (`1 2 3 4 5 6 8 12`). Card padding 20 (`p-5`). Page padding 28 (`p-7`,
  16 on mobile). Gap between cards 16. Gap between form fields 16.
- Radius: controls 8 (`rounded-control`/`rounded-lg`), cards 12 (`rounded-card`/`rounded-xl`), the landing hero tray
  and final call-to-action panel 24 (`rounded-stage`, nowhere else), banners 10
  (`rounded-banner`), md tiles, nav rows and inner rows 10 (`rounded-tile`), small marks `rounded-xs`/`-sm`/`-md`
  (4/5/7), chips and toggles pill. Never an arbitrary `rounded-[Npx]`. Nested corners: inner radius = outer radius
  minus the padding between them (a 12 well with 8 padding holds 4 fields; a 12 track with 4 padding holds 8 cells).
- Elevation: see **Matte surfaces** below. The old names still work and map onto the matte scale:
  `shadow-sm` = `shadow-raised-sm`, `shadow-md` = `shadow-raised-md`, `shadow-lg`/`shadow-pop` =
  `shadow-raised-lg`, `shadow-primary` = `shadow-raised-brand`, `shadow-elev-1/2/3` = raised sm/md/lg.
- Sizes: control 40 (`h-10`), button 36/30/44, sidebar 232/72, top bar 56. On touch and below 768px every `input`,
  `select` and `textarea` is 16px (one rule in `index.css`, over any text utility), or iOS zooms the page on focus.
- Focus: controls get a brand border plus the ring (a 2px surface gap, then 2px of 60% brand) via the `focus-ring` utility, so it reads on raised, inset and brand-filled controls alike. The ring is
  drawn on top of the control's resting depth, read from `--focus-rest` (inset fields and raised buttons set
  it), so focus never flattens a control. Everything else gets the global 2px brand outline. Every interactive
  element shows one.

## Matte surfaces (soft neumorphism, accessible)

A matte layer on top of the hi-fi: soft, non-glossy surfaces lit from the top left. Layout, type, copy and
colour roles stay as in the hi-fi. Tokens live in `src/index.css`.

**No** gradients, glass (`backdrop-blur`), glow halos, gloss highlights or coloured light. The one exception is the
landing's neutral light field (`--hero-field`, see **Landing hero**): never coloured, and flat under
`prefers-contrast: more`. **Always** a hairline
edge on every card, field and raised control (classic neumorphism's edgeless shapes fail contrast), the gap-plus-brand
focus ring, text at 4.5:1 or more, and status chips with a glyph plus a word.

| Depth | Token / utility | Use |
|---|---|---|
| Raised sm | `shadow-raised-sm` (or `raised` utility = surface + hairline + shadow) | Buttons (secondary, danger), brand switcher, active nav tile, icon tiles, monogram tiles, the "what Kuinn is doing" card, chips that are controls |
| Raised md | `shadow-raised-md` | Cards (`LaCard`, `Card`), DataTable container, mobile row cards |
| Raised lg | `shadow-raised-lg` | Floating things on the page: popover, dropdown, select list, toast, `BulkBar`, `StickyActions` on desktop |
| Overlay | `shadow-overlay` | A box on the dark page cover: dialog, alert dialog, sheet. Raised lg without its light part, which would glow there |
| Raised up | `shadow-raised-up` | Bars pinned to the bottom edge (`FooterBar`, `StickyActions` on mobile) |
| Raised brand / warn | `shadow-raised-brand`, `shadow-raised-warn` | Filled primary and warn buttons, logo mark, avatar, checked checkbox, current stepper dot |
| Inset sm / md | `shadow-inset-sm`, `shadow-inset-md`; utilities `inset-field` (field fill + strong hairline + inset) and `inset-track` | Inputs, textareas, select triggers, top-bar search, segmented and progress tracks, switch track, unchecked checkbox, todo stepper dot |
| Pressed | `shadow-pressed` (neutral), `shadow-pressed-fill` (brand/warn) | `:active` on every button and nav row, an open menu trigger (`aria-expanded`) |
| Thumb | `shadow-thumb` | The raised thumb in an inset track (segmented, tabs default variant, switch) |
| Flat | no shadow | Dashed cards (not connected, not listed), `tint` cards, banners (tinted), table rows, chips and badges, disabled controls |

Rules:

- **Raised vs inset vs flat.** Things you act on or that hold content sit raised. Things you type into or that
  show a level sit inset. Status, information and anything unavailable stays flat. A raised element never sits
  inside another raised element of the same size (no nested cards). Inside a raised card, use inset fields and
  raised-sm buttons only.
- **Canvas.** The shell (sidebar, top bar, settings sub-nav) shares the canvas tone, separated by hairlines, so
  the active nav tile and the cards read as raised. This is the one intentional change from the hi-fi's white
  sidebar and top bar.
- **Motion.** `tactile` (160ms, transform, opacity, shadow and colour only) on interactive surfaces; `lift`
  adds a 1px rise on hover to raised buttons and never applies to disabled or `aria-disabled` ones. `:active`
  sits back down and goes inset. `prefers-reduced-motion` removes the lift and all transitions.
- **Disabled is flat.** Disabled buttons drop their shadow (plus 45% opacity); disabled fields are flat with a
  dashed edge on `bg-subtle`. The honest "not available yet" controls (`UnavailableButton`) keep this look.
- **Tints.** Attention and success cards keep their tinted fill and coloured hairline and are raised like any
  card. Banners are flat tinted strips with a tone icon tile.
- **Never write a raw shadow value or hex in a component** (composing tokens, e.g.
  `shadow-[var(--focus-ring),var(--shadow-inset-sm)]`, is fine). Add a token in `index.css` if one is
  missing.

## Icons

One system, one weight: the hi-fi set (`Icon name="…"`, 24 grid, 1.75 stroke, round caps) first, then
lucide-react only for concepts it lacks. lucide's default stroke 2 is redrawn at 1.75 globally (`index.css`), so
never pass `strokeWidth`. The one exception: a check or x inside a small filled status circle (stepper dots, job
dots) uses 2.5, with a comment at the use. No emoji, no icon CDN, no other icon package.

- Sizes: **14** inline with 12–13px text (meta lines, chips, helper text, copy buttons), **16** inside controls
  (buttons, inputs, menu items, tabs, settings nav, toasts), **18** main nav rows, banners and card heads, **20** top
  bar. Tiles set their own icon size: sm 28/16, md 36/18, lg 44/22. Never 11 or 12.
- Colour: an icon takes its label's colour. Leading icons on neutral rows (settings nav, menu items, meta lines)
  are `ink-3`. Brand blue on a non-interactive icon only on the active nav item and Kuinn's `spark`.
- Alignment: single-line labels use `inline-flex items-center gap-2`. Next to text that can wrap, use `items-start`
  and give the icon `mt-[calc((1lh-16px)/2)]` (its own size) so it centres on the first line.
- `IconGlyph icon={…}` renders a hi-fi name or a lucide component; `IconSource` is the type. A lucide icon is
  always rendered through `IconGlyph`, `IconTile` or `CardHead icon=`, never as a bare component.
- `CONCEPT_ICON` (`la/concept-icons.ts`) is the one map from meaning to glyph for everything below that is not
  a plain hi-fi name. Use it instead of importing lucide in a feature.
- `IconTile icon tone size`: card heads, task rows, banners, empty and coming-soon states, landing feature rows.
  Never in nav rows, buttons, table cells or chips. Its tone matches the callout (warn callout, warn tile;
  `brand` only for Kuinn and landing feature tiles). `flat` inside a tinted banner or card.
- Marketplaces are `MarketplaceTile` monograms: a neutral tile with the letter in the marketplace's own colour
  (`--mp-amazon`, `--mp-flipkart`, `--mp-myntra`, `--mp-ajio`, `--mp-meesho`, `--mp-nykaa`, each ≥ 4.5:1 on
  `--surface`), so A/A and M/M read apart. The name always prints beside it. Unsupported marketplaces get a flat
  tile with a solid hairline and an `ink-3` letter on `subtle`; the card or chip around it carries the dashed edge, so
  the tile never doubles it. Sizes xs 24, sm 28, md 36, big 44, xl 64 (`rounded-card`, the landing's call-to-action
  lockup only). The icon files are 128px, so 64 CSS px is the largest crisp size: never scale a tile past it, and never
  filter, crop or recolour a live marketplace's logo.
- Icons are decorative (`aria-hidden`); the label, or an icon-only button's `aria-label` naming action and object
  (plus a tooltip with the same words), carries the meaning.

Concept map. Each meaning has one glyph, and each glyph one meaning family.

| Meaning | Glyph |
|---|---|
| Home / Products, catalog / Add / Inbox / Marketplaces / Activity | `home` / `box` / `plus` / `inbox` / `store` / `activity` |
| Settings (main nav) | `CONCEPT_ICON.settings` (gear) |
| Approvals and auto-fix, what Kuinn may do by itself | `sliders` (its only use) |
| Brand profile | `CONCEPT_ICON.brandProfile` (Tag) |
| Legal details, trust, brand authorisation, "never does" | `shield` (this family only) |
| Approval gate, approve step | `CONCEPT_ICON.approval` (BadgeCheck) |
| Validate, rules, checks | `CONCEPT_ICON.rules` (ListChecks); rule dry run `CONCEPT_ICON.dryRun` (FlaskConical) |
| Kuinn at work: Write, Write again | `spark` (Kuinn only) |
| Info, neutral explanation | `info` |
| Time, history, coming soon | `clock` |
| Warning / error | `alert` in a warn / fail tone (the tone carries severity) |
| Success, live, passed / approve button | `check` |
| Reject, close, remove / delete | `x` / `trash` |
| Edit | `CONCEPT_ICON.edit` (PenLine) |
| Missing data / image problem | `CONCEPT_ICON.missingData` (FileWarning) / `image` — `issueIcon()` picks by field; a rules-engine or compliance finding is a violation and takes `alert` |
| Critical fact (never filled by Kuinn) | `CONCEPT_ICON.critical` (Star), 14, attention |
| Connect, reconnect | `link` (never `refresh`) |
| Revoke, disconnect | `CONCEPT_ICON.revoke` (Unplug), 16 |
| Retry, resubmit, refresh data | `refresh` |
| Upload, import / download, export | `upload` / `download` |
| Spreadsheet / guided form / PIM or ERP | `table` / `CONCEPT_ICON.guidedForm` / `CONCEPT_ICON.pim` |
| Variants / column mapping | `grid` / `CONCEPT_ICON.columns` |
| Review, preview / open outside / next step | `eye` / `external` (trailing) / `arrow` (trailing, "Next: …" only) |
| Expand | `chev`, rotating 180° when open |
| Sign-up requests, invite a teammate | `CONCEPT_ICON.signups` (UserPlus) |
| Brands on the platform (platform admins) | `CONCEPT_ICON.brands` (Building2) |
| Account / team / security, forbidden | `user` / `users` / `lock` |
| Roles: owner, admin, operator, reviewer | `CONCEPT_ICON.owner`, `.admin`, `.operator`, `.reviewer` |
| Audit log / shipping / pricing / reports | `CONCEPT_ICON.auditLog` / `.shipping` / `.pricing` / `.reports` |
| Log out / diagnostics / offline | `CONCEPT_ICON.logOut` / `.diagnostics` / `.offline` |

Status glyphs in `StatusChip` (● ◐ ▲ ■ ✕ ○ –) are a separate typographic system, not icons.

Health glyphs (`la/health-model.ts`, V2) reuse the same set and the same meaning families:

| Glyph | Family | StatusChip | Health |
|---|---|---|---|
| ● | good, done | Live | Healthy, Clear, check Passed |
| ◐ | partway | Writing, Sending, Waiting (brand) | Needs work, Medium severity (attention) |
| ▲ | look at this | Needs you | At risk (risk token), High severity, Issues, check Not checked with the marketplace |
| ■ | blocked | Blocked (attention) | Critical band (danger), status and rules Blocked (attention, the same as StatusChip) |
| ✕ | failed | Failed | check Failed; a stopped step on a Stepper (neutral) |
| ○ | light, empty | Draft | Low severity |
| – | did not happen | Not listed | check Not run or Could not run, Photos Not scored yet |

A word always sits next to the glyph. Among the health states only Critical (band, severity and banner) uses the danger tone.

## Words

One word per thing, in every text a seller reads: labels, buttons, messages, tooltips and screen-reader text. The list
does not govern ids, routes, component names, API fields or test ids. New and changed text follows it from the first
line; screens that still use an older word change when they are next worked on.

| Say | For | Not |
|---|---|---|
| Kuinn | Whoever does the work: reads, writes, checks, sends. "AI" stays only in "AI spend" and where AI itself is paused, limited or made the photo | the agent, the AI, the system, the engine, we |
| Write, Write again | Making a listing's text, and making it anew | generate, regenerate, draft (as a verb) |
| Write for {marketplace} | The button that has Kuinn write a listing for one more marketplace | draft for, list on |
| Send to {marketplace} | Putting an approved listing on a marketplace. Beside a button that only writes: "Nothing goes to {marketplace} until you approve" | publish, submit, push |
| Draft, Writing, Ready to approve, Has warnings, Approved, not sent, Sending, Waiting for {marketplace}, In marketplace review, Live, Partly live, Live but cannot be bought, Needs you, Blocked, Paused, Rejected, Failed, Removed | A listing's status. The words live once, in `STATUS_WORD` and `waitingFor` (`lib/listing-chip`), and every status map takes them from there | working, processing, submitting, ready to list, error |
| Needs you · N to fix | A listing that waits for the seller, with its one headline number. Any other number on the listing carries its own noun ("2 checks", "8 open issues") | needs your info, action required, open issues |
| Has warnings | A listing that passed its checks with warnings to read before approving | needs review |
| Blocks a listing, Improves a listing | What an open Inbox item holds back; first on its card. What Kuinn has says so instead ("Kuinn is fixing"), and a listing buyers cannot find or buy says "Needs you", never "optional" | error, warning |
| Missing: {field} | The title of a missing fact. Other issues: the kind of problem, then the field ("Photo problem: Image 1") | the error code in words |
| Checks before sending | What Kuinn looks at before a listing is sent. The product tab and short labels say "Checks" | quality gates, validation, rules engine |
| Legal details | The legal facts of a product, such as who makes, packs or imports it and its country of origin: the check's name and the Settings page's | compliance (it stays as a document type and a spreadsheet column group) |
| Health score | The 0 to 100 score of a listing. "Rough score" when its confidence is low, "Not scored yet" for a part with no score, "Breaks a marketplace rule" for a rule problem | quality score, content score, draft score, readiness, provisional, confirmed violation |
| {marketplace} status and rules | The Health page's panel beside the score | compliance and status |
| Mark as seen, Seen | A monitoring alert someone has looked at. It is not fixed yet | acknowledge, acknowledged |
| Listings on Amazon | The page of the seller's own Amazon listings (`lib/page-names`). Only Amazon is read today | marketplace listings |
| Photos | Product pictures | images, media, assets |
| Key features | The short points under a listing's title, in every place Kuinn names them. The marketplace preview keeps the marketplace's own heading | bullets, bullet points |
| Sizes and colours | The versions of one product | variants, variations, children |
| Upload a spreadsheet | Adding many products from a file | bulk upload, bulk import, CSV import, intake |
| Uploads | The history of those files, in Settings and at `/imports` | imports, imports history |
| Passed first time | Listing reports: passed every rule on the first check. "First-pass rate" in Listing quality is another number (approved with no correction and no edit) and keeps its name | first-pass validation, first rule checks |
| Set aside for work in progress | AI spend held for jobs that have not finished. Days are said in IST: "5:30 am to 5:30 am IST" | held by running jobs, UTC days |
| Needed to save, Needed for {marketplace} | What a form still has to have | required, mandatory, critical input |

- **Helper text is 12 words or fewer**: one line that says what the seller does or gets.
- **No code, id, field path, UTC time or release name** in text a seller reads. A marketplace's name comes from data,
  never a fixed "Amazon". The seller's own SKU and a reference id for support are fine. Codes our support asks for sit
  in a closed "Details for support" line on their card (`components/la/support-details.tsx`). MRP, SKU, HSN and GST are
  always in capitals.
- **Say only what is true.** No waiting time, email or result the product does not deliver.

Pending, the owner decides. Keep today's words until then: the score band names (Healthy, Needs work, At risk,
Critical) and the coverage line ("Based on X% of the checks").

"Sending to {marketplace} is paused" and "Sending paused" are the only words for a marketplace Kuinn has switched off.
"AI is paused" is the only phrase for the AI pause. A server run of many listings is "writing", never "drafting".
A spreadsheet row is "imported", never "added": a row with a known SKU updates that product.

## Components

The shadcn kit in `src/components/ui` is restyled to the tokens. The Kuinn pieces are in
`src/components/la` (`import { StatusChip, Banner, … } from '@/components/la'`).

| Component | Where | Notes |
|---|---|---|
| `Button` | `ui/button` | `variant`: `primary` (= `default`), `secondary` (= `outline`), `ghost`, `danger` (= `destructive`), `warn` (attention fill, e.g. "Open Inbox"), `subtle`, `link`. `size`: `md` 36, `sm` 30, `lg` 44, `xs`, `icon*`. One primary button per view. Primary, secondary, danger and warn are raised with a 1px hover lift and press inset; ghost is quiet until pressed; disabled is flat. |
| `Input`, `Textarea`, `Select`, `Checkbox` | `ui/*` | 40px, inset (`inset-field`: field fill, line-strong hairline, inset shadow), `aria-invalid` shows the danger ring over the inset. Checkbox is 18px, inset when empty, raised brand when checked. |
| `SuggestInput` | `ui/suggest-input` | A text box with `suggestions`, for a value the seller may also type in their own words (fibres, attribute names, a category code). The list opens under the box at its width on a click, a key or an arrow, up to 16rem high with its own scroll, and goes above when there is no room over a pinned footer. A fixed choice, Yes or No too, is a `Select`. Never a list the browser draws: `src/test/browser-lists.test.ts` fails on one. |
| `LaField` | `la/field` | Label 13 bold, hint 12 ink-3, error replaces the hint. `source` puts a badge on the hint line. `needsInput` adds the attention border and tint. `critical` adds the critical-fact star icon. `hintAction` is for the inline Confirm button. A form for a new product passes `quiet` to its fields (`ChipProps`): an empty field is then no warning, only a quiet mark beside the label ("Needed to save", "Needed for Amazon"). |
| `StatusChip` | `la/status-chip` | A key per state, not the seller's words (those come from `listingChip`): `draft working ready live partly-live needs-you blocked error paused not-listed`. Each has a glyph and a word, never colour alone. Pass `iconOnly` with `label` for dense cells (24px, tooltip). `TagChip` is for "Recommended" and "Later". |
| `listingChip(listing)` | `lib/listing-chip` | The only mapping from `ListingStatus` and `MarketplaceState` to a chip. **Live is shown only when `marketplace_state` is `live`.** |
| `SourceBadge` | `la/source-badge` | `you`, `brand-profile`, `rule`, `agent` (Kuinn's own value; always shows confidence), `photo` ("From photo", until confirmed), `confirmed`, `needed`. A value from Kuinn on a critical fact needs a Confirm action. Photo confidence is said in words before the value ("Looks like V-neck"), never as a bare percent. |
| `Banner` | `la/banner` | `tone` info, success, attention, danger or neutral; optional `action`. Copy says what happened and the one next action. |
| `MarketplaceTile`, `MarketplaceName`, `MarketplaceCell`, `VariantCell`, `MARKETPLACES` | `la/marketplace` | All six marketplaces from the design. Only `supported` ones (amazon, flipkart) exist in the API. The cell is an icon-only chip with the listing id in 12px ink-3 under it. The variant cell is 34px, and "not made" cells are dashed. |
| `LaCard`, `CardHead`, `AttentionCard`, `DashedCard`, `TaskRow`, `MetricTile` | `la/cards` | `emphasis` default, attention, success, selected (raised md), dashed or tint (flat). `CardHead icon=… iconTone=…` adds a 36px icon tile. Never nest cards. |
| `Tabs` | `ui/tabs` | `variant="line"` is the hi-fi tabs (42px, 2px brand underline). The default variant is the segmented look. A row that does not fit swipes, with no scrollbar, and the side that has more fades (`scroll-row` with `ref={scrollRow}`). `overflow-x-auto` is for wide data tables only. |
| `RouteTabs`, `Segmented` | `la/tabs` | Link tabs (product detail). The status filter is a radio group, and its counts come from the API and sum to the total. With a mouse it wraps when it does not fit; `fill` shares a narrow column, as in the Inbox. On touch each choice is 44px high, as are menu and select rows. |
| `Stepper`, `ProgressBar`, `ProgressRing` | `la/progress` | Use the stepper only for real sequences (setup, bulk). The ring is 56px with a 7px stroke and shows "3/4". |
| `DataTable` | `components/data-table` | Raised md container, 38px sunken header (sticky), quiet rows (hairline, `bg-sunken` hover), rows 48 or `density="tall"` 68, `bg-brand-bg` selection. `renderCard` turns rows into cards below 1024px (required for catalog tables). `bulkBar` renders a `BulkBar` (sticky, raised lg, floating) while rows are selected. |
| `FooterBar` | `la/footer-bar` | Pinned footer for setup and bulk screens: save state on the left, Back and the primary action on the right. `statusRow` (Review only) gives the text its own full row above the buttons below lg. `tallOnPhone` keeps the page and the toasts clear of a bar with a long note. The add form draws its own bar inside its card, with the same `data-slot="footer-bar"`. |
| `Fold` | `components/app/fold` | A closed row with its title and what is inside in view, for settings and help a seller rarely needs. `keepOpen` holds it open while something inside has a value, an error or an edit. |
| `SettingsNavItems` | `components/app/settings-nav` | The settings sub-nav's rows. The Advanced group is one closed row from lg, and opens by itself on a page inside it. |
| `OptionalGroup` | `features/products-add/optional-group` | The add form's optional fields behind one line that says what is inside. It opens by itself on a value, an error, a field a chosen marketplace needs, or when Check and finish sends the person to it, and an error inside keeps it open. |
| Add form screens | `features/products-add/guided-steps`, `steps/*`, `use-move-on`, `use-late-press` | One small topic per screen in one calm card (`max-w-xl`): a thin progress line, one short question as the title, then Back, Skip, Next. No side panels, no "needed" marks on fields: Check and finish lists what is still needed. A screen goes on by itself 400 ms after the person finishes its last open question by choosing, or with Enter or Tab in the last box; any key, tap or focus stops it. Never from typing, never on sizes, never on a screen opened again, and the last screen only saves on its button. For a moment after a screen opens its bar ignores a press that was meant for the one before (`use-late-press`: 0.6 s after a press, 1 s after going on by itself, 1.5 s on the last screen); a key always counts. Chosen photos stay in this tab's memory when the form is left (`kept-photos`); only a reload or a closed tab loses them, so only the browser asks. A save goes on when the form is left: opened again, the form shows how far it is and waits for its end before it says that anything is missing (`running-save`). |
| Toast | `lib/toast` | 360px wide, radius 12, raised lg. Success toasts auto-dismiss after 6s, error toasts after 10s. Toasts sit above pinned footer bars (`--toast-clear`). |
| `UnavailableButton`, `ComingSoon`, `UnavailableHint`, `NOT_YET` | `la/unavailable` | The honest states. They stay focusable, a tap shows the reason (`TapTooltip` in `ui/tooltip`), and the reason is the tooltip and the accessible description. Reuse the `NOT_YET` sentences. |
| `BeingBuilt` | `la/being-built` | A placeholder for an unbuilt route. Delete it when you replace the route. |
| `Icon`, `IconGlyph`, `IconTile`, `MonogramTile`, `LogoMark`, `Wordmark` | `la/icons` | See **Icons**. The hi-fi icon paths (24 grid, 1.75 stroke), any-source glyph, matte icon tiles and monogram tiles. |
| `ScoreSummary`, `CompliancePanel`, `DimensionBars`, `IssueCard`, `BandChip`, `ComplianceChip`, `NotScoredInV2` | `la/health` | V2 Health Report. The Health score ring is only reachable through `ScoreSummary`, so a Health score always shows with its coverage and confidence in words; Low confidence adds "Rough score". Bands: ● Healthy, ◐ Needs work, ▲ At risk (risk token), ■ Critical. "{marketplace} status and rules" is its own panel (● Clear, ▲ Issues, ■ Serious problem), state and coverage only (no confidence, so no bare number). `ScanScoreLine` is the one way to show a scan in a list. The four content bars wait behind "See the four parts", and in the status panel only the checks with a problem stay in view. Evidence is closed by default ("See the checks" per dimension, "See the evidence" on the panel, "More about this fix" on an issue card); a "Not checked" check shows its reason beside the chip. Checks are named through `HEALTH_CHECK_NAME`, never a bare id. Words in `la/health-model.ts`; the server computes every number and the fix order. See docs/V2-W1-FLOWS.md and **Health glyphs** below. |
| States | `components/states` | `ErrorState` (with reference id), `EmptyState`, `Forbidden`, `NotFound`, `RequireAction`. Loading uses skeletons shaped like the content. |

## Landing hero

The landing's one bold moment. Everything else on the page stays quiet.

- **Light field.** `hero-field` on the full-bleed hero section, `hero-field-corner` on the final call-to-action
  panel: `radial-gradient(110% 80% at 12% 0%, surface 0%, canvas 58%)`. The corner variant is a raised surface
  with canvas only in its far corner (`radial-gradient(120% 110% at 100% 100%, canvas 0%, surface 60%)`), so the
  closing panel lifts off the page. Neutral, lit from the top left like the matte shadows. It is the only
  gradient in the product and falls back to flat under `prefers-contrast: more`.
- **Grid.** Two columns on one row from lg. The copy column is one group centred against the stage, so every gap
  in it keeps its own step (the trust line sits 32px under the buttons, never stretched to meet the rail). From md
  the stage spans the full content width. Spacing stays on the 4/8 scale; cards are `rounded-card`, nothing else
  in the stage has its own radius.
- **Stage** (`features/public/hero-stage.tsx`, data in `hero-story.ts`). Three products play one after another,
  each led by its real, original photo (no cut-outs or white-background versions anywhere on the landing):
  an indigo kurta set, an oversized cotton t-shirt and a pastel pink linen shirt. The record card holds the photo in
  one 3:4 frame with the same headroom for all three (the kurta set and the t-shirt head to toe, the shirt, a studio
  shot cut at the shins, head to below the hem), with nothing laid over it, and its facts
  underneath (two from the seller's sheet, one read from the photo that turns from "From photo" to "Confirmed").
  The Amazon card overlaps the photo's right edge on a fixed offset (32px down, 40px from xl, 6% over it; the
  facts keep clear of the overlap) and reads as a real listing: logo and one status pill, title (two lines at
  most; a longer one shows whole phrases and an ellipsis, never a mid-word cut), one line under the title, two
  bullets, price with the M.R.P. struck through and the variant count, the size chips, three key attributes on
  one line, the three checks and one fix line. While the checks and the fix hold the eye, the written rows rest at
  42% opacity, so only the header, title, checks and fix line read at once; they come back for "Ready to
  approve". Every status glyph sits in one 14px box on a 28px header row, so the pill never moves between states. On phones the cards stack on the same edges. Nothing is labelled "Example". The figure
  has an accessible name and an `sr-only` summary; the cards are `aria-hidden`. No card is a control.
- **What each product shows.** Only live features. Kurta set: written in the brand's voice (a "Brand voice" tag
  under the title), "Best" flagged and removed ("Fixed for you", "Removed “Best” from the title"), then "Ready to
  approve" and "Approved by Meera" (maker-checker). T-shirt: six size variants (the strip staggers in), a counter
  under the title ("210/200 characters", red once flagged, then "192/200" in green) and "Title trimmed from 210 to
  192 characters" ("Fixed for you"), then approved, "Sent to Amazon" and "Live on Amazon" (the rail's live dot
  rings once). Linen shirt: colour read from the photo and confirmed ("Colour from your photo" under the title),
  the size chart from the seller's sheet in brand blue, not the green of a Kuinn fix ("Added from your sheet",
  "Size chart attached, nothing guessed"), every check ticked, "Ready to approve". Never shown: auto-resend after a rejection,
  Flipkart publishing, invented data.
- **No layout shift, whole pixels.** Every row, chip, check and fix line has its room reserved from the first
  frame (a skeleton bar sits in each row until the listing is written), so text only fades and rises in place.
  The hero's copy column, both card widths and the photo frame's height are rounded down to 1px with CSS
  `round()`, so x, width and height land on whole pixels and the stage, both cards and every row keep one box
  through the whole loop (verified with a frame trace at 375, 768, 1024, 1440 and 1920). The stage's y offset is
  not rounded: it inherits fluid type and vertical centring above it, so it lands on .5 at 1440 and 1920 and on
  a third of a pixel at 375 and 768 (whole device pixels at 2x and 3x; Chrome snaps borders and backgrounds).
- **Images.** WebP from the original JPEGs (quality 86-88): 420w and 840w (2x the largest display size) with
  `srcset` and `sizes`, each hero photo under 140KB, slips 48x64 with a 96x128 2x under 15KB. The first photo is
  never lazy and gets `fetchpriority="high"` from md, where the stage is above the fold; the other two mount
  with low priority once the stage has been on screen. The loop never moves to a product whose photo has not
  loaded (it holds the current product instead), so it never shows a blank frame or the old photo under new
  facts. The new photo fades in on top of the old one, which stays put underneath. No preload in `index.html`: it is served for every route and
  the CSP forbids an inline script to scope it.
- **Photo sources.** The kurta set is by IMANA, an Indian fashion brand that publishes on Unsplash; the t-shirt is
  by an independent Unsplash photographer (Unsplash License, not Unsplash+); the linen shirt is a plain studio shot
  with no logo from Pexels (Pexels License). Both licenses allow commercial use and editing with no attribution
  required; credits stay in `public/landing/CREDITS.md` and no brand is named
  in visible copy or alt text. If a source ever objects, swap the photo; the beats do not depend on it.
- **Rail** (`marketplace-rail.tsx`). A real list in three levels: Amazon full colour with ● Live, Flipkart half lit
  (`NEXT_LOGO`) with ◐ Next, the roadmap cell with the Myntra and AJIO marks at the same 28px as the others in one
  muted but legible grey (`MUTED_LOGO`) and ◌ On the roadmap, drawn as a 7px ring in the same 10px glyph box as ●
  and ◐ so the three status lines align.
  Only logo images are dimmed. Every name is one line ("Myntra, AJIO and more" on screen, the full list for
  screen readers), so the three cells share a baseline. It lays out by the tray's width (container queries): one
  column, two, then one row of three.
- **Motion.** Transform and opacity only, `--ease-out-calm`, `--dur-enter` 560, `--stagger-hero` 70. The h1 never
  waits; the copy lines rise 12px at 60/130/200ms. The stage enters once showing the kurta set finished, holds
  4.2s, then plays each product for 10.6s (a 31.8s cycle): photo in (with the listing's contents, one 700ms
  crossfade, no slide or scale), the photo fact confirmed, the listing written (rows fade and rise 6px on a
  no-overshoot spring, 70ms apart), checks ticking in order (180ms apart), the finding, the fix swapped in
  place, "Ready to approve", then the product's ending. One spotlight (a soft tint) at a time, and it settles
  before the next beat. No play, pause or replay controls, and no hold for hover or focus: the loop holds only
  while less than 40% of it is on screen or the tab is hidden (both save CPU), and resumes from the same beat.
  How it works keeps its own hover and focus hold (`use-loop-hold.ts`).
- **WCAG 2.2.2, accepted trade-off.** The user asked for no visible pause control and no hover or focus hold, so
  only reduced motion stops the loop. Recorded as a deliberate product decision; the loop is calm (transform and
  opacity, no flashing) and stops off screen and in hidden tabs. Pointer parallax from lg with a fine pointer, at
  most 6px. No `aria-live`. Reduced motion shows one still frame (the kurta set, finished) with no loop, parallax
  or ring.
- **Final call to action** (`final-cta.tsx`). `rounded-stage` raised panel in the corner light field, led by the real
  Amazon logo at 64px with a Live chip. From lg a column of three listing slips, the hero's three products, each with
  its real 48x64 photo (1x and 2x) and the status it ends on in the hero (Approved by Meera, Live on Amazon, Ready
  to approve), on shared left and right edges with no well behind them, spreads once vertically after the panel's
  reveal (`cta-fan`); with reduced motion they rest spread.
- **Sections.** One reveal for every section below the hero (`use-reveal.ts`): the H2, the lede, then top-level
  items, never nested ones, and no scale ("pop") variant.

## Shell and layouts

- **App shell** (`components/app/app-shell.tsx`) covers every `/_app` route. It has a 232px sidebar with the mark,
  brand switcher (memberships from `/auth/me`, `POST /auth/switch-tenant`), nav (Home, Products, Add products,
  Inbox with an open-items count hidden at zero — a corner badge on the icon in the collapsed rail — then, while they
  are on for the brand, Monitoring and Listings on Amazon, then Marketplaces, Activity, Settings, and a "Platform" section with Sign-up requests for `is_platform_admin`), a card for what Kuinn is doing (listings in `generating` or `publishing`, otherwise "Idle") and a collapse
  control. The 56px top bar holds the page title and the avatar menu (Account, Diagnostics in dev, Contact support,
  Sign out). Product search and notifications have no API, so the bar does not show them. Below 768px the sidebar
  becomes a drawer.
- Route metadata goes in `staticData`: `{ title }` is the top-bar title, `{ navCollapsed: true }` starts on the 72px
  rail (Products and Inbox, as in p07 and p15), and `{ solo: true }` uses the setup frame (logo header and
  "Save and exit", no sidebar).
- Pages: `<Page>` (padding 28, 16 on mobile) and `<PageHeader title description actions>` (H1 26 display, ink-2 line).
- Text beside buttons: the text keeps a floor (`basis-64`, `min-w-32`) in a `flex-wrap` row and the buttons are never
  `shrink-0`, so they go under it. The sidebar takes 232px: columns inside a page answer to the page's width (`@container`)
  or start at `xl`, never at `lg` beside a fixed column. `narrow-layouts.spec.ts` checks the pages at 1024, 768 and 390.
- Settings (`routes/_app/_settings.tsx`) is a pathless layout with a sub-nav, each item with a 16px icon: Brand
  profile `/brand`, Legal details `/settings/compliance`, Approvals and auto-fix `/settings`, Team and brands `/team`,
  Account, Security, then the Advanced group: Marketplace rules `/rules`, Fee tables (while on), Uploads
  `/settings/imports`, Notifications (soon), Audit log (soon). From 1024px it is a 200px column with Advanced closed
  until pressed, or open on a page inside it; below it is a horizontal scroller with every item in the row and a
  right-edge fade that keeps the active item in view. Group headings use sentence case, like the sidebar's. Sign-up requests (`/admin/signups`) is a platform page in the main nav only, outside
  this layout.
- Public pages use `PublicLayout` (`components/app/public-layout.tsx`): a white header with the mark, Sign in and
  one primary "Request access" (sign-up is reviewed by a person, ADR-0019), and a footer with the Privacy policy
  link.
- Responsive: no horizontal page scroll at 390px. Tables become cards below 1024px. Touch targets are 52px on
  mobile task screens.

## Route ownership

Files marked "placeholder" render `BeingBuilt` and are replaced by the owner area. The other routes are working
features. The owner restyles them to this system.

| Route | File | Owner | State |
|---|---|---|---|
| `/` landing (signed out; signed in → `/home`) | `routes/index.tsx` → `features/public/landing.tsx` | public | built |
| `/privacy` | `routes/privacy.tsx` → `features/public/privacy-policy.tsx` | public | built |
| `/terms` | `routes/terms.tsx` → `features/public/terms.tsx` | public | built |
| `/privacy-policy` | `routes/privacy-policy.tsx` (redirects to `/privacy`) | public | built |
| `/login`, `/signup`, `/signup/status` | `routes/login.tsx`, `routes/signup*` → `features/public/*` (`AuthFrame`) | public | built (p01) |
| `/setup/brand`, `/setup/manufacturer`, `/setup/marketplaces` | `routes/_app/setup/*` (solo), `features/onboarding` | setup | built (step 1 saves name + tone; step 2 the brand manufacturer; `/setup/compliance` redirects) |
| `/settings/compliance` (Legal details) | `routes/_app/_settings/settings/compliance.tsx` | setup | built (the brand manufacturer in view; the marketer, packer and importer in one closed row that opens on a saved value) |
| `/home` | `routes/_app/home.tsx` → `features/home-inbox/home-page.tsx` | home-inbox | built (p05 first run when there are no listings, p06 otherwise: Needs you, Live and In progress, then what waits for you beside what Kuinn did, then Monitoring while on, then the marketplaces) |
| `/analytics` (listing reports, linked from Home) | `routes/_app/analytics.tsx` | home | working |
| `/products` | `routes/_app/products/index.tsx` | products | built to p07 (`features/products-add`) |
| `/products/$productId` (tabs Overview, Variants, Photos, Marketplaces, Content, Checks, Activity via `?tab=`; Photos is `media` and Checks is `validation` in the URL) | `routes/_app/products/$productId.tsx` | products-detail | built to p17 (`features/products-add`) |
| `/listings/$listingId/mapping` (p18, on the listing's own marketplace) | `routes/_app/listings/$listingId/mapping.tsx` → `features/listing-flow/mapping-view.tsx` | listing-flow | built |
| `/add` (chooser) | `routes/_app/add/index.tsx` | add | built to p08 |
| `/add/guided`, `/add/variants` | `routes/_app/add/*` | add | one topic per screen (`?step=`), p10 (`/products/new` redirects to `/add/guided`) |
| `/add/bulk` (Upload a spreadsheet: Template, Upload, Check and add) | `routes/_app/add/bulk.tsx` | add | built to p11 (`/imports/*` is Uploads, its history; `/jobs/$jobId` still works) |
| `/runs/$runId` (p12; the run id is the listing job id, GET /jobs/{id}) | `routes/_app/runs/$runId.tsx` → `features/listing-flow/agent-run.tsx` | listing-flow | built |
| `/listings/$listingId/health` (V2, behind `capabilities.listing_health_enabled`) | `routes/_app/listings/$listingId/health.tsx` → `features/listing-health/health-page.tsx` | listing-health | built (FE-W1-05; flows in docs/V2-W1-FLOWS.md) |
| `/listings/bulk` (V2, same switch) | `routes/_app/listings/bulk.tsx` → `features/bulk-review/bulk-review-page.tsx` | bulk-review | built (FE-W1-02) |
| `/listings/$listingId/review` (p13), `/listings/$listingId/live` (p14) | `routes/_app/listings/$listingId/*` → `features/listing-flow/review.tsx`, `live.tsx` | listing-flow | built |
| `/inbox` | `routes/_app/inbox.tsx` → `features/home-inbox/inbox-page.tsx` | home-inbox | built (p15, p15b; fact questions answered with `features/photo-facts/answer-card.tsx`; a refused publish's account tasks show the marketplace's words and real links, `home-inbox/account-task.tsx`; an MRP or selling price question opens that field on the product; other kinds disabled) |
| `/issues/$issueId` | `routes/_app/issues/$issueId.tsx` → `features/home-inbox/issue-detail-page.tsx` | home-inbox | built (p16; pass `?listing=<listing_id>` when linking, the API has no GET /issues/{id}) |
| `/marketplaces`, `/marketplaces/connected` | `routes/_app/marketplaces/*` | marketplaces | working, restyle to p04 |
| `/activity` | `routes/_app/activity.tsx` | activity | working (the history of each listing: the API has no tenant-wide feed) |
| `/settings` (Approvals and auto-fix) | `routes/_app/_settings/settings/index.tsx` | settings | working (the two switches in view, "What Kuinn does on its own" in a closed row; approval is always on) |
| `/brand`, `/team`, `/rules`, `/rules/check` | `routes/_app/_settings/*` | settings | working |
| `/account`, `/about`, `/admin/signups`, `/admin/brands` | `routes/_app/*` | settings / platform | working |
| `/invite`, `/reset-password` | `routes/invite.tsx`, `routes/reset-password.tsx` → `features/public/invite-page.tsx`, `reset-password-page.tsx` | public | built (SI5) |

## Not in the API yet (honest states)

Use `NOT_YET.*` sentences from `la/unavailable`.

- **Not shown, because it has no API and no V1 value:** "Read my site" and the brand fields that cannot be saved
  (p02), compliance defaults (p03; the brand manufacturer is setup step 2), pickup locations and shipping defaults
  (p04), URL, catalog-export and PIM intake (p08), product search, export, pause, archive and resubmit (p07, p12,
  p17), skipping and assigning questions (p15), and the notifications bell.
- **Disabled with a reason, where the design puts the control:** brand-authorisation upload (p04), Flipkart drafts
  until Flipkart is connected (its connector is off for brands), answering tasks other than fact questions (p15; a missing barcode or price instead gets one working button to
  the field on the product, never a disabled answer box),
  "Choose category" on issues (p16), and the Notifications and Audit log settings.
- **"Join waitlist" disabled, reading "On the roadmap":** Myntra, AJIO, Meesho and Nykaa (p04, p17). The
  waitlist API does not exist, so the waitlist cannot capture interest yet. Home (p06) names them on one line, "On the
  roadmap", that links to Marketplaces. On Marketplaces, set-up step 3 and
  `/add` they are folded into one closed line, "4 more on the roadmap" (`la/roadmap-fold`), one click from the same
  rows. It opens by itself when one of them is the selected row. A product shows that line on its Marketplaces tab
  only, and every "List on" picker shows the same fold as one chip.
- **Hidden because showing it would mislead:** the autonomous or approval-mode toggle (p19 shows approval as the
  only mode with a one-line explanation), "Change in Settings" on p13, Kuinn's confidence when the API returns none,
  and "Live" without `marketplace_state: live`.
- Counts such as the segmented filters and Home tiles must come from API responses. If the API cannot give a total,
  show what is loaded and say so ("Filter loaded rows"), or omit the number.

## Rules for every frame

Status is never colour alone. Live means confirmed. Every important value has a source. Marketplace fields come from
the live schemas or rules and are never a hard-coded list. Controls are 40px high on desktop and touch targets 52px
on mobile. Essential text is at least 4.5:1. Every element has the visible focus ring. Copy is in sentence case: a
button names its action, an error names the problem and the next step, and loading text ends with "…".

`cn()` (`src/lib/utils.ts`) knows the custom type scale (`text-h3`, `text-small`, …) and matte shadows. Without that,
tailwind-merge reads `text-h3 text-ink` as two colours and drops the size. Add new `--text-*` or `--shadow-*` names there.
