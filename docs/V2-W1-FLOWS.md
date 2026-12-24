# V2 Week 1 flows: listing health, bulk review, draft score

The flows for the Week 1 screens (tech lead plan, section 7: FE-W1-02 to FE-W1-06), built to
[DESIGN.md](DESIGN.md). Calm, honest statuses, never colour alone. Scores, bands, coverage,
confidence and the fix order all come from the server; the browser only words them.

## Who sees it

Every V2 screen, link and card is behind one switch: `GET /tenants/me`
`capabilities.listing_health_enabled` (backend `LISTING_HEALTH_ENABLED`, `on` or `pilot` with the
brand in the pilot list). The same switch gates the bulk draft run, the batch reads, the XLSX read
and the listing health routes (they answer 501 while it is off). A brand without it sees V1
exactly as before: no health link, no score card, CSV only, drafts sent from the browser.

Roles come from `OP_ACTION` (unit-tested against the contract): scanning needs `product:import`,
Fix with Kuinn `listing:regenerate`, the bulk draft and its retry `listing:generate`, approve
`listing:approve`, publish `listing:publish`. A control the role can never use is hidden.

## Flow 1: listing health page (`/listings/$listingId/health`, FE-W1-05)

Entry: the "Health" link on the Review screen's score card, and on the bulk review rows.

```
open page ─► latest finished scan (GET /listing-health/scans?listing_id, newest first)
   │             │
   │       none ─┴─► "Not scanned yet" + Scan now
   │
   └─► scan detail (GET /listing-health/scans/{id}) ─► report
            │
            ├─ Critical band or hard gates ─► Critical banner (first, says what was found)
            ├─ Content Quality: ScoreRing + band word, coverage and confidence in words, then
            │     "Scanned <date>" and the server's `score_change` ("Up 8 since the last scan")
            │     Marketplace data over 7 days old now ─► "Data as of <date>"
            │     Low confidence ─► score reads "Provisional", asks for a re-scan
            ├─ Compliance & Status panel apart: Clear / Issues / Serious problem
            ├─ Dimensions T S A K as bars, each with coverage; Images "Not scored in V2"
            ├─ Fixes in the server's order (issue cards); none at Medium or above ─► "No change needed"
            └─ History: earlier scans (score, band, reason) and the fix timeline
```

Scan now: `POST /listing-health/scans` (Idempotency-Key) answers one queued scan; the page polls
`GET /listing-health/scans/{id}` with the job backoff (1 s, 2 s, then 5 s; paused in a hidden tab;
429 waits Retry-After) until `succeeded`, `unavailable` or `failed`. `unavailable` is a calm state
("Kuinn could not read this listing now"), not an error. A `failed` scan says why in words when its
`error_code` has them (`scanFailure`, also used by Scan selected), else it shows the code.

The scan in flight sits in the URL (`?scan=`), because `GET /listing-health/scans` lists only finished
ones: a reload, or a link from Scan selected to a scan still running, keeps following it. It leaves the
URL once the scan ends, is gone or is another listing's.

Fix with Kuinn: `POST /listing-health/scans/{scan_id}/fix` (Idempotency-Key).

- 202 with a fix: the change-state stepper (Proposed, Checked, Approved, Published, Live) follows
  `GET /listing-health/fixes/{fix_id}`; the four safety checks (deterministic, marketplace,
  re-score, regression) and their reasons come from `GET /listing-health/fixes/{fix_id}/history`.
  Before and after: the before and after scores, then each changed field with its old and new text
  (`changes` on the single-fix read), also after the listing has moved on. A field without them (an
  older backend, or a version that could not be read) shows its current text while the fix's version
  is still the listing's current one, else a line that the new text can't be shown here. The page
  also says the earlier text can't be shown.
- 202 with no fix: "Nothing to fix yet", with the questions sent to the Inbox and the skipped
  issues in plain words. A calm state.
- 501: "Fixes are not available yet". A calm state.
- Other refusals that are states, not faults, are calm too: a stale scan or busy listing (409),
  a listing that is not Kuinn's, paused, archived or in a status that can't be rewritten (409),
  today's AI allowance (429) and AI paused (503).
- A fix that stopped (rejected, not seen live) shows a stopped step on the stepper. Its events say
  why: a reviewer rejected it, it failed its safety checks, the listing changed (`superseded`) or
  Kuinn could not finish it (`job_failed`). With no event for it, the line names the causes it could be.
- "Not marketplace-validated" says why: no dry run on this marketplace, or the check was skipped
  because the listing already had a problem to solve first.
- A `published` fix is re-read every 45 s (visible tab) until the live check settles it.
- A validated fix goes into V1's approval: the page links to Review ("Open Review to approve" only
  for a role that can approve). It never shows Approve or Publish itself (maker-checker stays on
  the Review screen).

Put the earlier text back: `POST /listing-health/fixes/{fix_id}/rollback` (Idempotency-Key,
`listing:regenerate`, so the roles that may ask for a fix).

- A quiet secondary button on the shown fix once it was sent and its live check ended
  (`verified_live`, `verify_failed`). While Kuinn still checks it (`published`) the server refuses
  (`still_checking`), so a line says it can be asked for after that check. The button asks first, in one
  sentence: what comes back, that a person approves it, and that nothing is sent until then. Hidden
  while fixes are off, for other roles, and for a backend that sends no `rollback_of`; unavailable with
  its reason while AI is paused (the text is scored again).
- 202: a new fix (`rollback_of`). The panel follows it through the same steps, worded as "the earlier
  text", and focus moves to its status. The undone fix keeps its state whatever happens to this one,
  and the page never says the text is back before this one is sent.
- A rollback that was turned down or stopped says the text was not put back, and offers the button
  again for the fix it was undoing. One that was sent offers nothing more.
- When the newest fix was dropped by its safety checks, the button is about the last change that was sent
  (`lastSentFix`, from the listing's newest 100 fixes): a line names that change, and so does the
  question. Known limit: it is not offered over a draft a reviewer turned down, because the server may
  start the undo from that draft and carry its other changes along. Lift the limit once the server
  starts every rollback from the live text.
- Refusals are calm lines by the button (`rollbackRefusal`): 409 INVALID_STATUS_TRANSITION by the cause
  in `details.loc` (`fix`, then `not_sent`, `still_checking`, `already_back`, `text_changed`,
  `was_empty`, `locked`, `unreadable`; or `listing`, `unpublished_edit`: send the newest version first),
  a scan that no longer fits, a busy, paused or archived listing, not available, not found, today's
  allowance and AI paused. Anything else is an error with its reference id.
- The history says which change undid which (`historyRows`), and calls a change undone only once its
  rollback was sent.

History: 20 scans at a time ("Show older scans" follows the cursor). A finished scan opens its own
report in place, marked "You are looking at a past report", with "Back to the latest" and without Fix
with Kuinn. Each scan row shows the overall band in its own slot, then the Content Quality score
with its coverage and confidence (Provisional on Low); without coverage or confidence the number
is left out. Compliance & Status shows its state and coverage, never a bare number, because the
contract gives it no confidence of its own.

## Flow 2: draft score on Review (FE-W1-06)

On `/listings/$listingId/review`, above Quality gates: the scan of the current version (else the
newest) as a compact card: ScoreRing, band word, coverage and confidence in words, when it was
scanned (and "Data as of" once the marketplace data is over 7 days old), and "Open health". Hidden when the switch is off and on 404, 501 or any failed read, so V1 is unchanged.
With no finished scan it is one quiet line, "No health score yet. Open health". Nothing shows while it
loads, so Quality gates never jump. The Live screen has a "Listing health" link behind the same
switch.

## Flow 3: bulk upload and server drafting (FE-W1-03)

```
template ─► upload (CSV, or XLSX when on) ─► check rows ─► Send N to the agent
                 │                                              │
  XLSX: POST /imports/sheet-read                POST /imports/{import_id}/draft (Idempotency-Key)
  (sheet picker when 2+ sheets;                  │
   the columns are matched on its CSV)          ▼
                                     batch progress (GET /batches/{id}, every 3 s or more)
                                     the batch id rides in the URL, so a reload or a later
                                     visit resumes the progress; the run keeps going with the
                                     tab closed
                                                │
                              outcome partial / failed ─► partial-failure report:
                              "180 drafted, 20 need attention", each failed row with its reason
                              and next step (GET /batches/{id}/failed-items), Download CSV
                              (GET .../failed-items.csv), Retry failed rows
                              (POST /batches/{id}/retry-failed)
```

A stopped run (`budget`, `ai_paused`) says why and that the rest waits; it never reads as failed.
Nothing continues it by itself, so it offers "Draft the remaining N" (the same retry-failed call,
which also puts the failed rows back to waiting; the page says so and points to the CSV first).
After a `budget` stop it asks to start again after 5:30 am IST: started sooner, the call is usually
accepted (202), drafts nothing and stops again.
A finished run splits its drafts with `items.drafted_blocked`: "167 ready for review, 33 need
attention". "Review the drafts" opens the bulk list on All, "See blocked listings" on Blocked.
A run saved with the import (URL or history) is used only while the switch is on: switched off,
the import drafts the V1 way and no `/batches` read is made. Refusals that are states (nothing
left to draft, another run going, today's allowance, AI paused) read calm.

## Flow 4: bulk review, approve and publish (`/listings/bulk`, FE-W1-02)

```
filter (status, marketplace) ─► multi-select (page of up to 200) ─► Approve N / Publish N
                                                                   │
                                     V1 rules decide who is eligible (approveEligibility,
                                     publishEligibility): the rest are listed as skipped with
                                     the reason before anything is sent
                                                                   │
                                     POST /listings/approve or /listings/publish, at most 200
                                     items per call (Idempotency-Key per call)
                                                                   │
                                     honest per-item results: done, refused with the reason
                                     (maker-checker, stale version, paused), never a total that
                                     hides a refusal
```

Each row shows its newest health scan as Products does (score, band, Provisional, "Not scanned").
Approve shows only for a role with `listing:approve`; the server still refuses an item the same
person made (`MAKER_CHECKER_VIOLATION`) and the result says so. Publish shows only for a role with
`listing:publish` and only for marketplaces whose publishing is open (`publishGate`: Amazon
paused hides it). Publish asks first, naming the count and the marketplaces. The approval rule
(two-person or owner approval) shows above the list for approvers. A role that can do neither has
no selection.

## States checklist (every screen)

| State | What it shows |
|---|---|
| Loading | Skeletons shaped like the content, `aria-busy` |
| Switch off | Nothing new (no link, no card) |
| Not scanned / nothing to fix / fixes not available | Calm empty card with the one next action |
| Scan unavailable | Neutral banner, "Scan again" |
| Error | `ErrorState` with the reference id and Retry |
| Low confidence | "Provisional" on the score, the reasons, "Scan again" |
| Partial bulk | Counts per outcome, the failed rows, CSV, retry failed |

Accessibility: every status has a glyph and a word; the score ring has an accessible name with the
score, band and coverage; bars are `meter`s with labels; steppers are ordered lists with
`aria-current`; focus rings on every control; motion respects `prefers-reduced-motion`; below
1024px the bulk table renders as cards and the health page stacks to one column.
