# Listing Agent — web

The dashboard for Listing Agent (Kuinn): one place for a brand to list on every Indian marketplace.
A brand's team adds each product once, the agent prepares a listing for each marketplace, the rules
engine checks it against that marketplace's rules, and a person approves it before anything is
published. Amazon is live, Flipkart is built but switched off, and Myntra, AJIO, Meesho and Nykaa
Fashion are on the roadmap.

Every screen reads from and writes to the backend API
([maniacultasset/ai-marketplace-os](https://github.com/maniacultasset/ai-marketplace-os)). There is no
mock layer and no demo data in the app.

## Stack

- Vite, React 19, TypeScript (strict)
- TanStack Router (file routes), TanStack Query, TanStack Table
- `openapi-fetch` with types generated from the backend's OpenAPI document
- react-hook-form and zod (limits mirror the backend; 422 details map onto fields)
- shadcn/ui on Radix, Tailwind CSS v4, Bricolage Grotesque + DM Sans (self-hosted), one light theme (docs/DESIGN.md)
- Vitest (unit) and Playwright (end to end, against a real backend)

## Getting started

Requires Node 24 and pnpm (`corepack enable`).

```sh
pnpm install
cp .env.example .env.local   # set DEV_API_PROXY_TARGET to a running backend
pnpm dev                     # http://localhost:5173
```

The dev server forwards `/api`, `/healthz` and `/readyz` to `DEV_API_PROXY_TARGET`, so the browser
talks to one origin. To run the backend itself, see its README.

## Connecting to the API

| Setting | Where | Purpose |
|---|---|---|
| `VITE_API_ORIGIN` | build time | Backend origin, e.g. `https://api.example.com`. Leave empty when the API is served on the same origin as the app, for example behind one load balancer with `/api/*` routed to the backend. |
| `DEV_API_PROXY_TARGET` | `pnpm dev` only | Backend the dev server proxies to. |

The backend must allow this app:

- `ALLOWED_ORIGINS` includes the app's origin (CORS, only needed when the origins differ).
- `DASHBOARD_BASE_URL` is the app's URL, because marketplace OAuth returns to
  `<DASHBOARD_BASE_URL>/marketplaces/connected`.

Auth uses bearer tokens. The access token is kept in memory and the refresh token in
`localStorage`. Refresh is single-flight across tabs, because the backend treats concurrent reuse of a
refresh token as theft.

## Scripts

| Command | |
|---|---|
| `pnpm dev` | Dev server |
| `pnpm build` | Type-check and production build to `dist/` |
| `pnpm preview` | Serve the production build |
| `pnpm typecheck` | `tsc -b` |
| `pnpm lint` | oxlint |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm e2e` | End-to-end tests (Playwright), see below |
| `pnpm e2e:v2` | Only the V2 end-to-end specs (tag `@v2`), see below |
| `BACKEND_DIR=<backend checkout> scripts/ci/e2e_smoke.sh` | The `@smoke` end-to-end specs on a stack of their own, as CI runs them, see below |
| `pnpm gen:api` | Refresh `src/api/openapi.json` and `src/api/schema.d.ts` from `OPENAPI_URL` (or copy the backend's committed `packages/schemas/jsonschema/openapi.json` and run `openapi-typescript`) |

## Deploying

`pnpm build` outputs a static single-page app in `dist/`. Serve it from any static host or CDN,
for example Cloud Storage behind a load balancer or Cloud Run with nginx. Rewrite unknown paths to
`index.html` so deep links like `/products/<id>` load. Set `VITE_API_ORIGIN` at build time unless
the API shares the app's origin.

## Features

Every working control calls the real API (contract v2.0.0, `src/api/schema.d.ts`). No sample
records, no hardcoded counts: numbers on Home, Inbox and Products are counted from API pages. The
design source is `docs/design-reference/listing-agent-hifi-handoff.html` (18 screens + Autonomy).

| Area | Screens | Backed by |
|---|---|---|
| Public | Landing, sign in (with the login-code, forced enrolment, recovery codes and forced password steps), request access, request status, privacy policy; Continue with Google and its return page `/auth/google` | `/auth/login`, `/auth/login/mfa*`, `/auth/password/expired`, `/signup`, `/signup/status`, `/auth/google/*`, `/signup/google` |
| Security (DPP-1) | Settings > Security: login codes status, set up or replace the authenticator, new recovery codes, change password; the step-up dialog on every sensitive action | `/auth/security`, `/auth/mfa/*`, `/auth/password` |
| Setup (02-04) | Brand name and voice, brand manufacturer, connect marketplaces (only steps that save) | `PATCH /tenants/me` (If-Match), `/brand-profile` (If-Match), `/marketplaces/*` |
| Home and Inbox (05, 06, 11, 16) | Home (first run with a checklist from real reads, including the brand manufacturer and a teammate who approves; working), Inbox with the answer box for fact questions, issue detail | `/listings`, `/tasks`, `/tasks/{id}/answer`, `/issues`, `/issues/{id}/dismiss`, submissions |
| Photo facts (SI3) | "From photos" on product details (confirm, reject); photo questions in the Inbox; Home counts them as not blocking | `PATCH /products/{id}` (`confirm_attributes`, `attributes: {key: null}`), `POST /tasks/{id}/answer` |
| Products and add (07-10, 17) | Products table/cards, product detail tabs with the product editor, add chooser, guided form (all ten seller inputs: style number, SKU, fabric type and composition, colour, size chart, manufacturer, MRP, selling price, photos), bulk upload, variants and media | `/products`, `PATCH /products/{id}` (If-Match), `/products/bulk`, `/imports/*`, `/jobs/{id}`, `/images/*`, `/brand-profile`, `POST /listings/generate` |
| Listing flow (12-15) | Agent run, review and approve, field mapping, live confirmation | `/jobs/{id}`, `/listings/{id}` (+ `/content`, `/regenerate`, `/preview`, `/history`, `/submissions`, `/status`, `/refresh-status`, `/publish/retry-fields`), `/listings/approve`, `/listings/validate`, `/listings/publish`, `/rules` |
| Marketplaces and settings (18, Autonomy) | Marketplaces, autonomy, brand profile (with the default manufacturer), compliance, team, rules, imports, account, activity, sign-up requests and brands (platform admins: activate, extend a trial) | `/marketplaces/*`, `/tenants/me`, `/brand-profile`, `/brand/documents`, `/members`, `/rules*`, `/admin/signup-requests*`, `/admin/tenants*` |
| Team access (SI5) | Team: invite a teammate (link shown once, open invites, cancel), a reset link per member; public `/invite` (new account with a password or Google, an existing account's own password, or sign in and join) and `/reset-password` | `/invites*`, `/members/{id}/password-reset`, `/auth/password/reset` |
| Truth screens (SI8-SI10) | Audience and brand on the guided form, editor and detail; variant colour and size; "Live, not buyable yet" with its next step and the ASIN link; photo read status; approve refusals listed as blocking issues; Change category; Mark done on account tasks; the AI pause banner (generate buttons disabled with the reason); trial chip; the paused-brand screen after sign-in; approve hints; admin AI credit with Resume. Each one hides itself when the backend does not send its field yet | `PATCH /products/{id}` (`gender`, `brand_name`), `POST /products/{id}/recategorize`, `POST /tasks/{id}/close`, `GET /auth/me` (`ai_paused`, `trial_ends_at`), `/admin/ai-credit*` |
| Extras | Listing reports, diagnostics | `/analytics*`, `/readyz` |

Approval is always on (maker-checker): nothing is sent to a marketplace until a person approves it.

### Routes

Public: `/`, `/login`, `/signup`, `/signup/status`, `/privacy`, `/invite`, `/reset-password`.
Setup frame: `/setup/brand`, `/setup/manufacturer`, `/setup/marketplaces` (`/setup/compliance` redirects to `/setup/manufacturer`).
App: `/home`, `/inbox`, `/issues/$issueId`, `/products`, `/products/$productId`, `/products/new` (redirects to `/add/guided`),
`/add`, `/add/guided` (`?start=photos` opens on Images), `/add/bulk`, `/add/variants`, `/runs/$runId`, `/listings/$listingId/review`,
`/listings/$listingId/mapping`, `/listings/$listingId/live`, `/marketplaces`, `/marketplaces/connected`,
`/activity`, `/analytics`, `/about`, `/imports`, `/imports/new`, `/imports/$importId`, `/jobs/$jobId`.
Settings: `/settings`, `/settings/compliance`, `/settings/imports`, `/brand`, `/team`, `/rules`,
`/rules/check`, `/account`, `/settings/security`, `/admin/signups`, `/admin/brands`.

### Sign in with Google

"Continue with Google" on `/login` and "Sign up with Google" on `/signup` show only when
`GET /auth/google/config` answers `enabled: true` (the backend's `GOOGLE_OAUTH_ENABLED`; any other
answer hides them). Both start
the same full-page flow; the intent only picks the copy on the way back.

- Before leaving, the page keeps a random secret in `sessionStorage` (this tab only) and sends only
  the SHA-256 of its base64url text to `/api/v1/auth/google/start`. Google returns to `/auth/google?handle=…`, which strips
  the handle from the address bar, takes the secret out of storage and sends both to
  `POST /auth/google/complete`. No cookies, no Google script, no CSP change.
- Google is a first factor only. A sign-in then runs the same login-code, enrolment, recovery-code and
  password steps as a password sign-in (`SignInSteps`).
- An existing account links Google once, after its Kuinn password and then its login code.
- A Google account with no Kuinn account gets a short sign-up form, prefilled from what the API sends
  (name, verified email, `suggested_brand_name` from a company email domain). An admin still approves it.
- Settings > Security shows a linked Google account; Remove calls `POST /auth/google/unlink` behind a
  step-up, and is not offered while Google is the account's only way in.
- Every refusal reads the same, so the page never says which accounts exist.
- The button follows Google's sign-in branding: the standard multicolour mark on white, Google's
  wording, never recoloured, the 1px `#747775` outline and a medium-weight label.

### Shown but not in the API yet (honest disabled)

A control with no API and no V1 value is not shown at all. The few the design needs in place appear
as a disabled control with a reason tooltip (`UnavailableButton`, reasons in `NOT_YET` in
`src/components/la/unavailable.tsx`), a "Coming soon" tag, or a "Join waitlist" button that does nothing:

- Myntra, AJIO, Meesho, Nykaa Fashion (Join waitlist); brand authorisation upload; category/brand approvals
- Flipkart drafts until Flipkart is connected (its connector is off for brands; `DRAFTS_BEFORE_CONNECT` in `src/features/marketplaces/meta.ts`)
- Answering questions other than missing or conflicting facts (a refused publish's account tasks take no answer: they show the marketplace's words with Open listing, Edit product, Open issue and Generate again); "Choose category" on issues (a listing keeps its category)
- Autonomous submit and every auto-fix toggle, retry limit, notification channels (Autonomy shows approval mode only)
- Notifications and the audit log in the settings sub-nav

### Invite and reset links

Kuinn sends no email yet, so an owner or admin copies each link to the person. Links carry the token after `#`
(`/invite#token=…`, `/reset-password#token=…`), so it never reaches a server log. The page reads it once, takes it
out of the address bar and keeps it in this tab's `sessionStorage` until the link is used or refused (it survives a
reload, a sign-in and a Google round trip). An invite works once for 7 days, a reset link once for 24 hours. Reset
links need `MFA_ENFORCEMENT=all` and a member of this brand alone with an authenticator; anyone else is Kuinn support's.

Support has no in-app channel: "Contact support" (user menu), "Ask support" (issue detail) and the
sign-in and Security hints open an email to `support@kuinn.in` (`src/lib/support.ts`).

Categories are a dropdown of the ones with a listing template (`src/features/products/categories.ts` and `category-options.ts`:
kurta sets and t-shirts; lamps only for a brand that already sells them). There is no GET for them yet,
so keep that list in step with the backend templates.

## End-to-end tests

The suite runs against a real backend with its demo seed loaded (`make seed` in the backend
repo). Put these in `.env.local` or the environment:

| Variable | Required | |
|---|---|---|
| `E2E_API_URL` | yes | Backend base URL |
| `E2E_FAKE_MARKETPLACE_URL` | for marketplace and journey specs | The backend's fake Amazon/Flipkart OAuth server (`make fake-marketplace`). Start the API with `DASHBOARD_BASE_URL` set to `E2E_BASE_URL`: the connect flow comes back there |
| `E2E_BACKEND_DIR` | no | Path to a local backend checkout. It resets the local login rate limiter between runs, and enables the token-refresh test and the monitoring alert the V2 specs make. |
| `E2E_BASE_URL` | no | App URL, default `http://localhost:5173` |
| `E2E_WORKERS` | no | Default 1, because login is rate limited per user |
| `E2E_PASSWORD` | no | Seed users' password, default `devpassword123` |
| `E2E_RESET_RATE_LIMITS` | no | `0` skips the rate-limit reset |
| `E2E_MFA_SLOW` | no | `1` runs the login-code spec's 10-minute step-up test |
| `E2E_SHOTS_DIR` | no | A folder outside the repo: `v2-journey.spec.ts` and `v2-bulk-upload.spec.ts` save each step there at 1280 and 360 px |

### What CI runs

`.github/workflows/e2e-smoke.yml` runs the tests tagged `@smoke` on every pull request and on every
push to `main`, against the backend's `main` branch: sign-in, the guided form creates a product, a
draft on the Review screen, a health scan and a fix, the V2 switch states, and one seller journey
from an Excel file to Live, approval by a second person included (the Amazon connection, the
photos, the style and the size chart are made through the API). It uses no secret, and keeps the
report and the backend's logs for 7 days when it fails. It is not a required check: a red run does
not block a merge, so read it.

`scripts/ci/e2e_smoke.sh` does the work and runs the same on a developer's machine. It needs Docker,
uv and a backend checkout with a `.env` (`cp .env.example .env`) and its packages
(`uv sync --frozen --all-packages`):

```sh
BACKEND_DIR=../ai-marketplace-os scripts/ci/e2e_smoke.sh
BACKEND_DIR=../ai-marketplace-os scripts/ci/e2e_smoke.sh tests/e2e/v2-journey.spec.ts   # other tests on the same stack
```

The V2 switches are the ones the backend's `scripts/deploy/gcp/prod.env` names, so the run follows
production. A smoke run in which the journey or a health test skipped itself is red
(`scripts/ci/e2e_smoke_ran.ts`), unless production has Listing Health or its fixes off: it then
passes with a warning that names the test. With `CREATION_GATE_MODE=off` in production the journey
fails, because no draft is scored as it is written. The stack has its own ports and is removed at
the end; `WEB_PORT` (default 5273) is the app's port.

**The full suite stays a local run before each web release** (`pnpm e2e`, and the V2 runs below). A
green smoke run does not replace it.

### The full suite

The backend's job worker must be running for the import, listing flow, products and Inbox specs, with
the stub AI engine for the ones that draft. `home-inbox.spec.ts` drafts its own products, so it needs
no other spec to run first; `INBOX_GROUPS_ENABLED=true` covers the grouped Inbox (off, it checks one
row per item).

`tests/e2e/mfa.spec.ts` (login codes, DPP-1) needs `E2E_BACKEND_DIR`: it creates its own tenant and
users through the backend's staff CLI and never touches the seed users. It probes the API's
`MFA_ENFORCEMENT`: under `off` it checks the plain login still works; under `all` (with
`MFA_GRACE_UNTIL` in the future) it covers forced enrolment, the code step, recovery codes,
step-up, the grace notice, forced password changes and the lockout. The other specs need `off`,
because the seed users have no authenticator. Run it twice, once per mode:

```sh
pnpm e2e tests/e2e/mfa.spec.ts   # backend started with MFA_ENFORCEMENT=all, MFA_GRACE_UNTIL=<future, with offset>
pnpm e2e tests/e2e/mfa.spec.ts   # backend restarted with MFA_ENFORCEMENT=off
```

The V2 specs (`tests/e2e/v2-*.spec.ts`) carry the `@v2` tag, so they run alone with
`pnpm e2e:v2` (same as `pnpm e2e --grep @v2`). Each one reads the brand's switches from
`GET /tenants/me` first: while a switch is off it checks the calm "not on" state and the 501;
while it is on it checks the feature against the same API read the page makes. Two runs, with the
backend's API and worker restarted between them, cover every test but two
(the guided form's own words test needs `NEW_CATEGORIES_ENABLED` on, see below):

| Backend variable (API and worker) | Run 1, all on | Run 2, all off |
|---|---|---|
| `LISTING_HEALTH_ENABLED` | `on` | `off` |
| `LISTING_HEALTH_FIXES_ENABLED` | `on` | `off` |
| `LISTING_HEALTH_ADOPT_ENABLED` | `on` | `off` |
| `CATALOG_IMPORT_ENABLED` | `on` | `off` |
| `MONITORING_ENABLED` | `on` | `off` |
| `KEYWORDS_ENABLED` | `on` | `off` |
| `COMPETITORS_ENABLED` | `on` | `off` |
| `PROFIT_ENABLED` | `on` | `off` |
| `AI_SPEND_VIEW_ENABLED` | `on` | `off` |
| `CATEGORY_REQUESTS_ENABLED` | `on` | `off` |
| Expected | everything runs but the "off" tests and the Amazon import | the "off" tests run, the "on" tests skip |

- Use `on`, not `pilot`: one test reads Bharat Home's switches too. Leave `NEW_CATEGORIES_ENABLED` `off`
  in both runs: on, it replaces the request box, so the two request tests of
  `v2-category-request.spec.ts` skip and its own words test runs instead. Keywords, competitors, monitoring, import, fixes and adopt read as off while
  `LISTING_HEALTH_ENABLED` is off.
- Run 1 needs the job worker, the stub AI engine, `E2E_FAKE_MARKETPLACE_URL` (the API and the worker
  pointed at that fake, as `make dev` sets the API) and `E2E_BACKEND_DIR`. Load the evaluation checks
  and the marketplace capabilities once per database: `python -m app.cli checks load` and
  `python -m app.cli capabilities load`.
- The three alert tests in `v2-monitoring.spec.ts` share one alert that `tests/e2e/v2-alert.ts` makes:
  it connects Amazon on the fake for Acme Apparel, publishes a `KTEST-` listing, makes the fake stop
  selling it, imports the account again and runs the monitor pass once from `E2E_BACKEND_DIR`. That
  checkout's `.env`, or an exported `DATABASE_URL`, must name the database of the API under test. An
  open alert from an earlier run is used again.
- That fixture, `v2-competitors.spec.ts` and `v2-similar-products.spec.ts` replace Acme's Amazon connection and revoke it at the end,
  and refuse a backend that is not on this machine.
- The import test in `v2-marketplace-listings.spec.ts` stays a named skip: it needs a brand with a live
  Amazon account at that moment, and `marketplaces.spec.ts` revokes Bharat Home's when it ends. Connect
  one by hand on the fake to run it.
- `v2-journey.spec.ts` is the seller journey through the screens: an Excel file to Live with a fix by
  Kuinn on the way; a blocked draft and a listing Amazon refuses; and 50 drafts approved and sent in
  one flow, which takes about 7 minutes and prints its times. Made through the API, not on a
  screen: the Amazon connection, the photos, style and size chart of the uploaded products, and the
  products and drafts of the last two tests. It needs run 1's setup and
  `CREATION_GATE_MODE=score`, and `RATE_LIMIT_PER_TENANT_PER_MIN` and `RATE_LIMIT_PER_IP_PER_MIN` far
  above their defaults. It replaces Acme's Amazon connection and revokes it at the end.
- `v2-bulk-upload.spec.ts` is the bulk upload page on its own (about 30 seconds): an Excel file with one row Kuinn
  refuses and one it cannot write a listing for, both named with their reason; the count moving while
  the server writes; then the product fixed on its page and only the failed row retried. It connects no
  marketplace and deletes its 120 products at the end.
- `v2-keywords.spec.ts` adds terms from the set the stub engine's scan leaves. Its test for full search
  terms also needs `E2E_BACKEND_DIR` and an exported `ALEMBIC_DATABASE_URL` on this machine: it stores
  the byte limit a fresh database does not have (`tests/e2e/v2-search-limit.ts`). Without them it is a
  named skip.

Sign in with Google has unit tests for every state (`src/features/google/*.test.ts*`). A Playwright
spec needs the backend's fake Google provider (served next to the fake marketplace) and is not
added yet.

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): structure, API client, errors, permissions, query
  keys, tables, async jobs, test fixtures.
- [docs/DESIGN.md](docs/DESIGN.md): design system and visual rules.
