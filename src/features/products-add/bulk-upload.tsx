/**
 * Upload a spreadsheet (hi-fi p11, bulk upload) in three steps: Template → Upload → Check and add.
 *
 * Real calls:
 *   POST /products/bulk (multipart `file`, Idempotency-Key per chosen file)  → import + job
 *   GET  /jobs/{job_id} (polling), GET /imports/{id}, GET /imports/{id}/rows   → the check step
 *   POST /listings/generate per imported style/standalone x marketplace        → "Write listings for N products"
 * The import itself never starts generation (backend: T67), so asking Kuinn to write is a separate, explicit step.
 *
 * Column matching: with SI14 column maps (features/assist/column-map.ts) the backend matches each
 * header (exact, known name, close match, or Kuinn for leftovers) and the seller confirms every
 * match below 80% before the upload, which then carries `column_map_id`. This shows whenever a
 * column was matched by more than its exact name (`columnReviewOn`); a backend without column maps,
 * or a sheet of exact names, keeps the read-only table of what the server will do with each column
 * (./csv-header.ts). The check step shows what the upload used: the confirmed map read-only when
 * there was one, else that table.
 * V2 (GET /tenants/me `capabilities.listing_health_enabled`, else exactly as before):
 *   - the dropzone also takes .xlsx: POST /imports/sheet-read turns the chosen sheet into CSV text so
 *     the columns are matched as for a CSV (a sheet picker when the workbook has 2+), and the upload
 *     sends the XLSX with its `sheet`;
 *   - "Write listings for N products" drafts on the server (POST /imports/{import_id}/draft): the batch id rides
 *     in the URL (`batch`), so progress resumes after a reload and the run goes on with the tab
 *     closed; a partial run lists each failed row with its reason and next step, as a CSV too, and
 *     retries only those rows (features/bulk-draft).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useDropzone, type FileRejection } from 'react-dropzone'
import { api, unwrap } from '@/api/client'
import { describeError, isApiError, isNotFound, isPhotoClash } from '@/api/errors'
import { GoToPhotos } from '@/features/products/photo-clash-link'
import { idempotencyHeader, useIntentKey } from '@/api/idempotency'
import type { Schema } from '@/api/types'
import { startWork } from '@/api/work'
import { Fold } from '@/components/app/fold'
import { Page, PageHeader } from '@/components/app/page-header'
import { Banner, CardHead, FooterBar, Icon, IconTile, LaCard, ProgressBar, StatusChip, Stepper, UnavailableButton } from '@/components/la'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useBatch, useImportDraft, useSheetRead } from '@/features/bulk-draft/api'
import { BatchProgress, RunRefusal } from '@/features/bulk-draft/batch-progress'
import { batchView, isXlsx, XLSX_MIME } from '@/features/bulk-draft/model'
import { useBrandProfile } from '@/features/brand/api'
import { useListingHealthEnabled } from '@/features/listing-health/api'
import { openForDrafts } from '@/features/marketplaces/meta'
import { ErrorState } from '@/components/states/error-state'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { invalidateListingWork } from '@/features/listings/api'
import { downloadTemplate, formatBytes, MAX_FILE_BYTES, MAX_IMPORT_ROWS, REQUIRED_COLUMNS } from '@/features/imports/csv-template'
import { plainRowError, rowProblems } from '@/features/imports/row-errors'
import { sentenceCase } from '@/features/listing-flow/format'
import { useImportHistory } from '@/features/imports/history'
import { useImportReport } from '@/features/imports/import-report'
import { useSheetPhotos } from '@/features/imports/sheet-photos'
import { markJobLive, useImportJob } from '@/features/imports/use-import-job'
import { uploadLimitMessage } from '@/features/imports/upload-limit'
import { useLampsEnabled } from '@/features/assist/flags'
import { CategoryCodes, OwnWordsSheetHelp } from '@/features/products/category-select'
import { useCan } from '@/lib/permissions'
import { AI_PAUSED_REASON } from '@/features/ai-credit/model'
import { useAiPaused } from '@/features/ai-credit/use-ai-paused'
import { useKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAllListings, useAllProducts, walkPages } from './catalog'
import type { Marketplace } from './catalog-model'
import { analyzeCsv, csvSkuRows, isUsedMatch, matchCopy, parseCsv, type ColumnMatch, type HeaderAnalysis } from './csv-header'
import { csvSkuFindings, csvSkus, repeatedSkus, useTakenSkus, type CsvSkuRow } from './sku-batch'
import { acceptedSummary, generateMany, planGenerate, type ItemOutcome } from './generate'
import { defaultListOn, ListOnPicker, serializeListOn, useConnectedMarketplaces } from './list-on'
import { NeedsPhotosCard } from './needs-photos-card'
import { ColumnMapReview } from '@/features/assist/column-map-review'
import {
  columnReviewOn,
  confirmBody,
  columnFieldLabel,
  duplicatePositions,
  mappableHeaders,
  resolvedKey,
  unanswered,
  usedColumns,
  useColumnMap,
  useConfirmColumnMap,
  useCreateColumnMap,
  type Answers,
  type ColumnMap,
} from '@/features/assist/column-map'

type ImportRow = Schema<'ImportRowResult'>

/** Why an Excel file could not be read, in words (POST /imports/sheet-read refusals). */
function sheetProblem(e: unknown): string {
  if (isApiError(e)) {
    if (e.type === 'IMPORT_FAILED') return (e.errorReport?.errors ?? []).map((x) => sentenceCase(x.message)).join(' ') || sentenceCase(e.message)
    if (e.type === 'RATE_LIMITED') return 'Another Excel file is being read for this brand. Try again in a moment.'
    if (e.type === 'NOT_IMPLEMENTED') return 'Excel files are not accepted yet: save as CSV first.'
    if (e.type === 'PAYLOAD_TOO_LARGE') return 'The file is larger than 10 MB.'
  }
  return describeError(e)
}

const rowsLabel = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'row' : 'rows'}`

const STEPS = [{ label: 'Template' }, { label: 'Upload' }, { label: 'Check and add' }] as const

/** Header analysis of the file uploaded from this tab, and the column map the upload used, kept for its check step. */
const analyses = new Map<string, { name: string; analysis: HeaderAnalysis; map?: { map: ColumnMap; answers: Answers } }>()

const MATCH_CHIP: Record<ColumnMatch, Parameters<typeof StatusChip>[0]['status']> = {
  ok: 'live',
  alias: 'live',
  'not-stored': 'not-listed',
  'photo-link': 'not-listed',
  unknown: 'error',
  duplicate: 'error',
}

function ColumnTable({ analysis, sheetPhotos }: { analysis: HeaderAnalysis; sheetPhotos: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-small" aria-label="Column matching">
        <thead>
          <tr className="h-[38px] bg-sunken text-left text-caption font-bold text-ink-2">
            <th className="px-4">Your column</th>
            <th className="w-5" aria-hidden />
            <th className="px-2">Our field</th>
            <th className="w-[110px] px-4">Match</th>
          </tr>
        </thead>
        <tbody>
          {analysis.columns.map((c) => (
            <tr key={c.position} className="h-[46px] border-t border-line">
              <td className="max-w-48 truncate px-4 text-ink" title={c.raw}>
                {c.raw || <span className="text-ink-3">(blank)</span>}
              </td>
              <td aria-hidden className="text-ink-3">
                <Icon name="arrow" size={14} />
              </td>
              <td className="px-2 text-ink-2" title={c.field ?? undefined}>
                {c.field ? columnFieldLabel(c.field) : 'Not set'}
              </td>
              <td className="px-4">
                <StatusChip status={c.match === 'photo-link' && sheetPhotos ? 'live' : MATCH_CHIP[c.match]}>{matchCopy(c.match, { sheetPhotos })}</StatusChip>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {analysis.missing.length ? (
        <p className="border-t border-line px-4 py-3 text-small font-semibold text-danger">Missing required: {analysis.missing.join(', ')}</p>
      ) : null}
      {analysis.columns.some((c) => c.match === 'photo-link') ? (
        <p className="border-t border-line px-4 py-3 text-small text-ink-2" data-testid="photo-link-note">
          {sheetPhotos
            ? 'Photos are downloaded from these links after the upload. A link that is not https fails its row.'
            : 'Not used. Clear these columns: a bad link still fails the row.'}
        </p>
      ) : null}
    </div>
  )
}

/* ---------------------------------------------------------------------------------------------- */
/* Steps 1 and 2                                                                                   */
/* ---------------------------------------------------------------------------------------------- */

function UploadSteps({ listOn }: { listOn: Marketplace[] | null }) {
  const navigate = useNavigate()
  const history = useImportHistory()
  const intent = useIntentKey()
  const [step, setStep] = useState<0 | 1>(0)
  const [file, setFile] = useState<File | null>(null)
  const [analysis, setAnalysis] = useState<HeaderAnalysis | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const lamps = useLampsEnabled()
  // G2: photos are downloaded from the photo link columns (else they are kept, never fetched).
  const sheetPhotos = useSheetPhotos()
  // V2: Excel files, read on the server one sheet at a time (nothing is stored until the upload).
  const xlsxOn = useListingHealthEnabled()
  const sheetRead = useSheetRead()
  const [sheets, setSheets] = useState<string[] | null>(null)
  const [sheet, setSheet] = useState<string | null>(null)

  // SI14 column review: the backend matches the headers and the seller checks the weak matches.
  // `null` until a map exists; a backend without column maps leaves the old read-only table.
  const createMap = useCreateColumnMap()
  const [mapSeed, setMapSeed] = useState<ColumnMap | null>(null)
  const mapQ = useColumnMap(mapSeed)
  // True from the file being read until the backend has matched its headers. Until then the local
  // exact-name check would call every known name ("SKU", "Colour") Unknown and block the upload,
  // so the table and the button wait in a neutral state instead. Set with the analysis, in one render.
  const [matching, setMatching] = useState(false)
  const map = mapSeed ? (mapQ.data ?? mapSeed) : null
  const [answers, setAnswers] = useState<Answers>({})
  const confirmMap = useConfirmColumnMap()
  const confirmIntent = useIntentKey()
  // Item 3: the SKU check reads the columns the upload will use, the column map's when there is one.
  const hasMap = map !== null
  const records = useMemo(() => (hasMap && text !== null ? parseCsv(text) : null), [hasMap, text])
  const skuRows = useMemo(() => {
    if (!analysis) return []
    const at = (k: string) => map?.mappings.find((e) => resolvedKey(e, answers) === k)?.position
    const skuAt = at('seller_sku')
    return records && skuAt !== undefined ? csvSkuRows(records, skuAt, at('parent_style_id')) : analysis.skuRows
  }, [analysis, map, answers, records])
  const mapWaiting = map ? map.status === 'mapping' || unanswered(map, answers).length > 0 || duplicatePositions(map, answers).size > 0 : false

  const upload = useMutation({
    meta: { toast: false },
    mutationFn: async (f: File) => {
      const work = startWork()
      let used: ColumnMap | null = null
      if (map) {
        used = map.status === 'confirmed' ? map : await confirmMap.mutateAsync({ id: map.id, body: confirmBody(map, answers), key: confirmIntent.get() })
        confirmIntent.reset()
        setMapSeed(used)
      }
      const fd = new FormData()
      fd.append('file', f, f.name)
      if (used) fd.append('column_map_id', used.id)
      if (isXlsx(f) && sheet) fd.append('sheet', sheet)
      const res = await work.send(() => unwrap(api.POST('/products/bulk', { params: { header: idempotencyHeader(intent.get()) }, body: fd as never })))
      return { res, used }
    },
    onSuccess: ({ res, used }, f) => {
      intent.reset()
      markJobLive(res.job_id, res.import_id)
      if (analysis) analyses.set(res.import_id, { name: f.name, analysis, ...(used ? { map: { map: used, answers } } : {}) })
      history.add({ import_id: res.import_id, job_id: res.job_id, filename: f.name, size: f.size, created_at: new Date().toISOString() })
      const on = serializeListOn(listOn)
      void navigate({ to: '/add/bulk', search: { import: res.import_id, job: res.job_id, ...(on ? { on } : {}) } })
    },
    onError: (err) => {
      if (isApiError(err) && err.type === 'IDEMPOTENCY_KEY_REUSED') intent.reset()
    },
  })

  const clear = () => {
    intent.reset()
    confirmIntent.reset()
    upload.reset()
    // Drop the previous file's column match: its answer must not land on this file.
    createMap.reset()
    setMatching(false)
    setProblem(null)
    setAnalysis(null)
    setText(null)
    setMapSeed(null)
    setAnswers({})
  }

  /** Reads the file (an XLSX through the server, one sheet), then matches its columns. */
  const load = async (f: File, sheetName?: string) => {
    const work = startWork()
    let raw: string
    if (isXlsx(f)) {
      try {
        const read = await sheetRead.mutateAsync({ file: f, sheet: sheetName })
        raw = read.csv
        setSheets(read.sheets)
        setSheet(read.sheet)
      } catch (e) {
        setProblem(sheetProblem(e))
        return
      }
    } else {
      try {
        raw = await f.text()
      } catch {
        setProblem('This file could not be read as text.')
        return
      }
    }
    let next: HeaderAnalysis
    try {
      next = analyzeCsv(raw)
    } catch {
      setProblem('This file could not be read as text.')
      return
    }
    setAnalysis(next)
    setText(raw)
    const headers = next.columns.map((c) => c.raw)
    if (mappableHeaders(headers) && !work.isOver()) {
      // A refusal (an older backend, a header it rejects), or a map of exact names only, keeps the
      // read-only table below.
      setMatching(true)
      createMap.mutate(headers, {
        onSuccess: (m) => {
          if (columnReviewOn(m)) setMapSeed(m)
        },
        onSettled: () => setMatching(false),
      })
    }
  }

  const pick = async (f: File | null, rejected?: FileRejection) => {
    clear()
    setFile(null)
    setSheets(null)
    setSheet(null)
    if (rejected) {
      setProblem(
        rejected.errors[0]?.code === 'file-invalid-type'
          ? xlsxOn
            ? 'Choose a .csv or .xlsx file.'
            : 'Choose a .csv file. Excel files are not accepted yet: save as CSV first.'
          : 'Upload one file at a time.',
      )
      return
    }
    if (!f) return
    if (f.size === 0) return setProblem('The file is empty.')
    if (f.size > MAX_FILE_BYTES) return setProblem(`The file is larger than 10 MB (${formatBytes(f.size)}).`)
    if (isXlsx(f) && !xlsxOn) return setProblem('Choose a .csv file. Excel files are not accepted yet: save as CSV first.')
    setFile(f)
    await load(f)
  }

  /** Another sheet of the same workbook: read it and match its columns again. */
  const pickSheet = (name: string) => {
    if (!file || name === sheet) return
    clear()
    setSheet(name)
    void load(file, name)
  }

  const dz = useDropzone({
    onDrop: (ok, bad) => void pick(ok[0] ?? null, ok[0] ? undefined : bad[0]),
    multiple: false,
    accept: xlsxOn ? { 'text/csv': ['.csv'], [XLSX_MIME]: ['.xlsx'] } : { 'text/csv': ['.csv'] },
    disabled: upload.isPending || sheetRead.isPending,
  })

  const tooMany = (analysis?.rows ?? 0) > MAX_IMPORT_ROWS
  // A header and no rows: nothing to import, so the upload is never offered.
  const empty = analysis ? analysis.rows === 0 : false
  const serverErr = isApiError(upload.error) ? upload.error : null

  return (
    <div className="flex min-h-[calc(100svh-56px)] flex-col">
      <Page className="flex-1">
        <PageHeader title="Upload a spreadsheet" description={
            file
              ? `${file.name}${sheet ? ` · ${sheet}` : ''}${analysis ? ` · ${rowsLabel(analysis.rows)}` : ''}`
              : xlsxOn
                ? 'Fill the template, then upload it as a CSV or Excel file.'
                : 'Fill the template, then upload it as a CSV file.'
          } />
        <Stepper steps={STEPS} current={step} className="mb-6" />

        {step === 0 ? (
          <div className="flex flex-col gap-4">
            <LaCard>
              <CardHead title="Download the template" sub="One row per product. Each size or colour row names its style." />
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => downloadTemplate('minimal')}>
                  <Icon name="download" size={16} />
                  Required columns
                </Button>
                <Button variant="secondary" onClick={() => downloadTemplate('full', { sheetPhotos })}>
                  <Icon name="download" size={16} />
                  All columns
                </Button>
              </div>
              <p className="mt-3 text-small text-ink-2">
                Required: {REQUIRED_COLUMNS.join(', ')}. Up to {MAX_IMPORT_ROWS.toLocaleString('en-IN')} rows and 10 MB.
              </p>
              {/* In view: a row with any other code fails. */}
              <h3 className="mt-4 text-small font-bold text-ink">Category column</h3>
              <p className="mt-1 text-small text-ink-2">Use one of these codes. Rows with any other category fail.</p>
              <CategoryCodes className="mt-2" lampsEnabled={lamps.pending ? null : lamps.enabled} />
              <OwnWordsSheetHelp className="mt-2" />
            </LaCard>
            <Fold title="How columns are matched" text="by the names in the template" testId="columns-help">
              <ul className="flex list-disc flex-col gap-1.5 pr-4 pl-9 text-small text-ink-2">
                <li>By header name, exactly as in the template (any letter case).</li>
                <li>A size or colour row names its style in the parent_style_id column.</li>
                <li>A column Kuinn doesn’t recognise stops the whole file, so the upload step lists every column first.</li>
                <li>A SKU that already exists updates that product.</li>
                <li data-testid="photos-rule">
                  {sheetPhotos
                    ? 'Photos are downloaded from main_image and additional_images after the upload. Separate several links with |.'
                    : 'Photos are not read from the file. Add them on each product’s Photos tab after the upload.'}
                </li>
              </ul>
            </Fold>
            <Fold title="Package weight" text="in grams, or with a unit" testId="weight-help">
              <p className="px-4 text-small text-ink-2" data-testid="weight-format">
                Package weight in package_weight_g is whole grams (500). A package_weight column needs a unit (450 g or 0.45 kg).
              </p>
            </Fold>
          </div>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[1fr_1.25fr]">
            <LaCard>
              <div
                {...dz.getRootProps({
                  className: cn(
                    'focus-ring tactile flex min-h-52 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-[1.5px] border-dashed px-6 py-8 text-center shadow-inset-md [--focus-rest:var(--shadow-inset-md)]',
                    dz.isDragActive ? 'border-brand bg-brand-bg' : 'border-line-strong bg-sunken hover:border-ink-3',
                    problem && 'border-danger-line',
                  ),
                  'aria-label': xlsxOn ? 'CSV or Excel file drop zone' : 'CSV file drop zone',
                })}
                data-testid="csv-dropzone"
              >
                <input {...dz.getInputProps({ 'aria-label': xlsxOn ? 'CSV or Excel file' : 'CSV file' })} />
                <IconTile icon={file ? 'table' : 'upload'} tone="brand" size="lg" className="mb-1" />
                <p className="max-w-full font-semibold [overflow-wrap:anywhere] text-ink">{file ? file.name : xlsxOn ? 'Drop your CSV or Excel file here, or choose a file' : 'Drop your CSV here, or choose a file'}</p>
                <p className="text-small text-ink-2">
                  {file
                    ? `${formatBytes(file.size)} · ${sheetRead.isPending ? 'Reading the sheet…' : analysis ? rowsLabel(analysis.rows) : '…'}`
                    : xlsxOn
                      ? 'CSV or Excel (.xlsx), up to 10 MB'
                      : 'CSV only, up to 10 MB'}
                </p>
              </div>
              {sheets && sheets.length > 1 ? (
                <div className="mt-3 flex flex-wrap items-center gap-3" data-testid="sheet-picker">
                  <label htmlFor="bulk-sheet" className="text-small font-semibold text-ink">
                    Sheet
                  </label>
                  <Select value={sheet ?? undefined} onValueChange={pickSheet} disabled={sheetRead.isPending || upload.isPending}>
                    <SelectTrigger id="bulk-sheet" size="sm" className="min-w-48" aria-label="Sheet to read">
                      <SelectValue placeholder="Choose a sheet" />
                    </SelectTrigger>
                    <SelectContent>
                      {sheets.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span className="text-small text-ink-2">Only this sheet is read.</span>
                </div>
              ) : null}
              {problem ? (
                <p role="alert" className="mt-3 text-small font-semibold text-danger">
                  {problem}
                </p>
              ) : null}
              {tooMany ? (
                <p role="alert" className="mt-3 text-small font-semibold text-danger">
                  The file has {analysis!.rows.toLocaleString('en-IN')} rows; the limit is {MAX_IMPORT_ROWS.toLocaleString('en-IN')}.
                </p>
              ) : null}
              {empty && !analysis?.refused ? (
                <p role="alert" className="mt-3 text-small font-semibold text-danger" data-testid="csv-empty">
                  The file has no product rows. Add at least one row under the header.
                </p>
              ) : null}
            </LaCard>
            <LaCard pad="none" className="overflow-hidden">
              <div className="p-4">
                <CardHead
                  title="Column matching"
                  sub={
                    map
                      ? 'How each of your columns was matched. Check any match below 80% before the rows are read.'
                      : analysis
                        ? 'What Kuinn does with each column. Matching is by name; it can’t be changed here.'
                        : undefined
                  }
                />
              </div>
              {matching ? (
                <p className="flex items-center gap-2 border-t border-line px-4 py-6 text-small text-ink-2" role="status" data-testid="column-matching">
                  <Spinner className="size-4" aria-hidden />
                  Matching columns…
                </p>
              ) : map ? (
                <ColumnMapReview
                  map={map}
                  answers={answers}
                  headers={analysis?.columns.map((c) => c.raw)}
                  onAnswer={(position, key) => setAnswers((a) => ({ ...a, [position]: key }))}
                />
              ) : analysis ? (
                <ColumnTable analysis={analysis} sheetPhotos={sheetPhotos} />
              ) : (
                <p className="border-t border-line px-4 py-6 text-small text-ink-2">Choose a file to see its columns.</p>
              )}
            </LaCard>
          </div>
        )}

        {step === 1 && analysis && (analysis.photoLinkRows > 0 || analysis.linkProblems.length > 0) ? (
          <Banner
            tone={analysis.linkProblems.length ? 'danger' : sheetPhotos ? 'neutral' : 'attention'}
            role="status"
            className="mt-4"
            title={
              analysis.photoLinkRows > 0
                ? `${rowsLabel(analysis.photoLinkRows)} ${analysis.photoLinkRows === 1 ? 'has' : 'have'} photo links`
                : `${rowsLabel(analysis.linkProblems.length)} with a bad link`
            }
            data-testid="photo-links-notice"
          >
            {sheetPhotos ? (
              <p>
                {analysis.linkProblems.length ? 'A row with a bad link fails. Fix the link or clear it. ' : ''}
                The photos download after the upload. Each link’s result shows in the report.
              </p>
            ) : (
              <p>
                {analysis.photoLinkRows > 0 ? 'Photo links are not used. Clear these columns: a bad link still fails the row. ' : ''}
                Add photos on each product’s Photos tab after the upload.
              </p>
            )}
            {analysis.linkProblems.length ? (
              <ul className="mt-1.5 flex flex-col gap-0.5 text-small" aria-label="Rows that will fail for a link" data-testid="link-problems">
                {analysis.linkProblems.slice(0, 5).map((p) => (
                  <li key={p.row}>
                    Row {p.row}: {p.problem}
                  </li>
                ))}
                {analysis.linkProblems.length > 5 ? <li>{analysis.linkProblems.length - 5} more rows like this.</li> : null}
              </ul>
            ) : null}
          </Banner>
        ) : null}

        {step === 1 && skuRows.length ? <SkuCheck rows={skuRows} /> : null}

        {confirmMap.error && !upload.isPending ? (
          <Banner tone="danger" role="alert" className="mt-4" title="The columns could not be confirmed">
            {isApiError(confirmMap.error) && confirmMap.error.type === 'IMPORT_FAILED'
              ? (confirmMap.error.errorReport?.errors ?? []).map((e) => e.message).join('; ') || confirmMap.error.message
              : describeError(confirmMap.error)}
          </Banner>
        ) : serverErr ? (
          <Banner tone="danger" role="alert" className="mt-4" title="The file was refused">
            <p>
              {serverErr.type === 'IMPORT_FAILED'
                ? (serverErr.errorReport?.errors ?? []).map((e) => sentenceCase(e.message)).join(' ') || sentenceCase(serverErr.message)
                : serverErr.type === 'RATE_LIMITED'
                  ? uploadLimitMessage(serverErr.retryAfter)
                  : describeError(serverErr)}
            </p>
            <div className="mt-1">
              <ReferenceId id={serverErr.correlationId} />
            </div>
          </Banner>
        ) : upload.error ? (
          <Banner tone="danger" role="alert" className="mt-4">
            {describeError(upload.error)}
          </Banner>
        ) : null}
      </Page>
      <FooterBar status={step === 0 ? 'Already have a filled file? Go straight to upload.' : 'This saves products only. Nothing goes to a marketplace from here.'}>
        {step === 1 ? (
          <Button variant="ghost" onClick={() => setStep(0)} disabled={upload.isPending}>
            Back
          </Button>
        ) : (
          <Button variant="ghost" asChild>
            <Link to="/add">Back</Link>
          </Button>
        )}
        {step === 0 ? (
          <Button onClick={() => setStep(1)} data-testid="bulk-next">
            Next: Upload
            <Icon name="arrow" size={16} />
          </Button>
        ) : (
          <Button
            disabled={!file || !analysis || matching || (map ? mapWaiting : analysis.refused || createMap.isPending) || tooMany || empty || upload.isPending || sheetRead.isPending}
            onClick={() => file && upload.mutate(file)}
            data-testid="bulk-upload"
          >
            {upload.isPending ? <Spinner data-icon="inline-start" /> : null}
            {matching
              ? 'Matching columns…'
              : map && mapWaiting
                ? 'Check the columns first'
                : !map && analysis?.refused
                  ? 'Fix the columns first'
                  : empty
                    ? 'No product rows'
                    : analysis
                      ? `Upload ${rowsLabel(analysis.rows)}`
                      : 'Upload'}
          </Button>
        )}
      </FooterBar>
    </div>
  )
}

/** The file's SKUs, checked against the brand and against each other before the upload (item 3). */
function SkuCheck({ rows }: { rows: readonly CsvSkuRow[] }) {
  const skus = useMemo(() => csvSkus(rows), [rows])
  const check = useTakenSkus(skus)
  const repeats = useMemo(() => repeatedSkus(rows), [rows])
  const found = useMemo(() => (check.taken ? csvSkuFindings(rows, check.taken) : null), [rows, check.taken])
  const fails = [
    ...repeats.map((r) => ({ row: r.rows[1]!, sku: r.sku, message: `${r.sku} is on rows ${listRows(r.rows)}. Every row after the first fails, so change or remove them.` })),
    ...(found?.fails ?? []),
  ].sort((a, b) => a.row - b.row)
  // A row is counted once, whether it repeats a SKU, fails against the brand, or both.
  const failing = new Set([...repeats.flatMap((r) => r.rows.slice(1)), ...(found?.fails ?? []).map((p) => p.row)]).size
  const updates = found?.updates ?? []
  return (
    <div className="mt-4 flex flex-col gap-3" data-testid="csv-sku-check">
      {fails.length ? (
        <Banner tone="danger" role="status" title={`${rowsLabel(failing)} will fail for the SKU`}>
          <SkuList items={fails} label="Rows that will fail for the SKU" testId="csv-sku-fails" />
        </Banner>
      ) : null}
      {updates.length ? (
        <Banner tone="info" role="status" title={`${rowsLabel(updates.length)} use a SKU already in this brand`}>
          <p>These rows update the product that has the SKU. For a new product, give the row a new SKU.</p>
          <SkuList items={updates} label="Rows that update a product" testId="csv-sku-updates" />
        </Banner>
      ) : null}
      {check.failed ? (
        <p className="text-small text-ink-2" role="status" data-testid="csv-sku-unknown">
          Couldn’t check the SKUs against your products now. Each row is still checked after the upload.
        </p>
      ) : !check.taken ? (
        <p className="flex items-center gap-1.5 text-small text-ink-2" role="status" data-testid="csv-sku-checking">
          <Spinner className="size-3.5" aria-hidden />
          Checking the SKUs against your products
        </p>
      ) : !fails.length && !updates.length ? (
        <p className="flex items-center gap-1.5 text-small text-ink-2" role="status" data-testid="csv-sku-clear">
          <Icon name="check" size={14} className="text-success" aria-hidden />
          Every SKU is new to this brand and used once.
        </p>
      ) : null}
    </div>
  )
}

const listRows = (rows: readonly number[]) => (rows.length > 4 ? `${rows.slice(0, 3).join(', ')} and ${rows.length - 3} more` : rows.join(', '))

function SkuList({ items, label, testId }: { items: readonly { row: number; sku: string; message: string }[]; label: string; testId: string }) {
  return (
    <ul className="mt-1.5 flex flex-col gap-0.5 text-small" aria-label={label} data-testid={testId}>
      {items.slice(0, 5).map((p) => (
        <li key={`${p.row}-${p.sku}`}>
          Row {p.row}: {p.message}
        </li>
      ))}
      {items.length > 5 ? <li>{items.length - 5} more like this.</li> : null}
    </ul>
  )
}

/* ---------------------------------------------------------------------------------------------- */
/* Step 3                                                                                          */
/* ---------------------------------------------------------------------------------------------- */

function useImportRowsAll(importId: string, status: 'failed' | 'imported', enabled: boolean) {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.importRows.list(importId, status), 'all'] as const,
    enabled,
    queryFn: () =>
      walkPages<ImportRow>((cursor) =>
        unwrap(api.GET('/imports/{import_id}/rows', { params: { path: { import_id: importId }, query: { status, limit: 200, cursor } } })),
      ),
  })
}

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

function downloadErrorRows(name: string, rows: readonly ImportRow[]) {
  const lines = [['row', 'seller_sku', 'field', 'problem']]
  for (const r of rows) for (const e of rowProblems(r.errors)) lines.push([String(r.row_number), r.sku ?? '', e.field, plainRowError(e)])
  const blob = new Blob([lines.map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** A count tile. `pending`: the import is still running, so every tile shows the same placeholder. */
function Tile({ value, caption, tone, pending }: { value: ReactNode; caption: string; tone?: 'success' | 'attention' | 'tint'; pending?: boolean }) {
  return (
    <LaCard pad="sm" emphasis={pending ? 'default' : tone === 'success' ? 'success' : tone === 'attention' ? 'attention' : tone === 'tint' ? 'tint' : 'default'}>
      {pending ? (
        <Skeleton className="h-9 w-12" />
      ) : (
        <p className={cn('font-display text-h1 tabular-nums', tone === 'success' ? 'text-success' : tone === 'attention' ? 'text-attention' : 'text-ink')}>{value}</p>
      )}
      <p className="mt-0.5 text-small text-ink-2">{caption}</p>
    </LaCard>
  )
}

function CheckAndSend({
  importId,
  jobId,
  batchId,
  listOn: initialListOn,
}: {
  importId: string
  jobId: string | null
  /** V2: the server-side drafting run of this import, from the URL. */
  batchId: string | null
  /** The choice carried in `on`; null when none was made. */
  listOn: Marketplace[] | null
}) {
  const keys = useKeys()
  const navigate = useNavigate()
  // V2: drafts are made on the server for the whole import (else from this tab, as before).
  const serverDraft = useListingHealthEnabled()
  // Until the brand is read the V1 and V2 paths are both unknown: neither is offered yet.
  const brand = useBrandProfile()
  const brandKnown = !brand.isPending
  const importDraft = useImportDraft(importId)
  const draftIntent = useIntentKey()
  const qc = useQueryClient()
  const can = useCan()
  const aiPaused = useAiPaused()
  const history = useImportHistory()
  const polling = useImportJob(jobId, () => importId)
  const job = polling.job
  const jobKnown = !!jobId && !isNotFound(polling.error)
  const report = useImportReport(importId, { live: job?.status === 'running', final: polling.isTerminal, watch: !jobKnown })
  const done = polling.isTerminal || (!jobKnown && report.settled)
  const failedRows = useImportRowsAll(importId, 'failed', done)
  const importedRows = useImportRowsAll(importId, 'imported', done)
  const products = useAllProducts()
  const listings = useAllListings()
  const { connected, error: accountsError } = useConnectedMarketplaces()
  // Without a choice carried in `on` the default is ticked until the seller changes it, as on the
  // Add screen. `on=none` is a choice: it stays unticked.
  const [picked, setListOn] = useState<Marketplace[] | null>(initialListOn)
  const listOn = picked ?? (connected ? defaultListOn(connected) : [])
  const [sending, setSending] = useState<{ done: number; total: number } | null>(null)
  const [results, setResults] = useState<ItemOutcome[] | null>(null)

  const local = analyses.get(importId)
  const entry = history.entries.find((e) => e.import_id === importId)
  // The run of this import: from the URL, else remembered with the import (a reopened tab). Only
  // while the V2 switch is on: switched off (or rolled back), the import drafts the V1 way.
  const runBatch = serverDraft ? (batchId ?? entry?.batch_id ?? null) : null
  // The footer only observes the run; BatchProgress polls it and handles its end.
  const run = useBatch(runBatch, { observe: true })
  const runView = run.data ? batchView(run.data) : null
  const r = report.data

  // Both counts are read from the failed rows, so they wait for them: before, the first render
  // counted a repeated SKU as "need a fix" until the rows arrived (prod bulk test, 15 Nov).
  const failedList = failedRows.data?.rows
  const rowCounts = done && (!r || r.failed === 0 || !!failedList || failedRows.isError)
  const duplicates = (failedList ?? []).filter((row) => (row.errors ?? []).some((e) => e.error_code === 'DUPLICATE_SKU_IN_FILE')).length
  const needValue = r ? r.failed - duplicates : 0
  const usedMap = local?.map
  const sheetPhotos = useSheetPhotos()
  // G2: once the file's photos have all downloaded, read the products again for "needs photos".
  const photosWaiting = r?.photos?.waiting ?? 0
  const wasWaiting = useRef(false)
  useEffect(() => {
    if (photosWaiting > 0) wasWaiting.current = true
    else if (wasWaiting.current) {
      wasWaiting.current = false
      void qc.invalidateQueries({ queryKey: keys.products.list() })
    }
  }, [photosWaiting, qc, keys])

  /** Imported styles and standalones (variants are listed through their style). */
  const sendable = useMemo(() => {
    const ids = new Set((importedRows.data?.rows ?? []).flatMap((row) => (row.product_id ? [row.product_id] : [])))
    const byId = new Map((products.data?.rows ?? []).map((p) => [p.id, p]))
    const out = []
    const parents = new Set<string>()
    for (const id of ids) {
      const p = byId.get(id)
      if (!p) continue
      if (p.parent_product_id) parents.add(p.parent_product_id)
      else out.push(p)
    }
    for (const pid of parents) {
      const p = byId.get(pid)
      if (p && !ids.has(pid)) out.push(p)
    }
    return out
  }, [importedRows.data, products.data])

  const listingsOf = (id: string) => {
    const m: Partial<Record<Marketplace, { status: Schema<'ListingStatus'> }>> = {}
    for (const l of listings.data?.rows ?? []) if (l.product_id === id) m[l.marketplace] = l
    return m
  }
  const plan = planGenerate(sendable, listOn, listingsOf)
  const planProducts = new Set(plan.send.map((i) => i.product.id)).size

  const goToBatch = (id: string) => {
    // Remembered with the import too, so the run is found again without the URL (a closed tab).
    history.setBatch(importId, id)
    const on = serializeListOn(listOn)
    void navigate({ to: '/add/bulk', search: { import: importId, ...(jobId ? { job: jobId } : {}), batch: id, ...(on ? { on } : {}) } })
  }

  const send = async () => {
    if (serverDraft) {
      importDraft.mutate(
        { marketplaces: openForDrafts(listOn, connected), key: draftIntent.get() },
        {
          onSuccess: (out) => {
            draftIntent.reset()
            goToBatch(out.batch_id)
          },
          onError: (e) => {
            if (isApiError(e) && e.type === 'IDEMPOTENCY_KEY_REUSED') draftIntent.reset()
          },
        },
      )
      return
    }
    setSending({ done: 0, total: plan.send.length })
    const out = await generateMany(plan.send, (d) => setSending({ done: d, total: plan.send.length }))
    setSending(null)
    setResults(out)
    invalidateListingWork(qc, keys, out.flatMap((o) => (o.kind === 'accepted' && o.accepted.listing_id ? [o.accepted.listing_id] : [])))
  }

  if (report.isPending)
    return (
      <div className="flex min-h-[calc(100svh-56px)] flex-col" aria-busy="true">
        <Page className="flex-1">
          <PageHeader title="Upload a spreadsheet" description={<span aria-hidden className="skeleton inline-block h-4 w-56 max-w-full rounded-md bg-muted align-middle" />} />
          <Stepper steps={STEPS} current={2} className="mb-6" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-[88px] rounded-card" />
            ))}
          </div>
        </Page>
        <FooterBar status="Kuinn can write the listings once every row is checked.">
          <Button variant="ghost" asChild>
            <Link to="/products">Cancel</Link>
          </Button>
        </FooterBar>
      </div>
    )
  if (report.error && !r)
    return (
      <Page>
        <PageHeader title="Upload a spreadsheet" />
        <LaCard pad="none">
          <ErrorState error={report.error} title={isNotFound(report.error) ? 'This upload no longer exists' : 'Couldn’t load this upload'} onRetry={() => void report.refetch()} />
        </LaCard>
      </Page>
    )

  const accepted = results?.filter((o) => o.kind === 'accepted').length ?? 0
  const failedSends = results?.filter((o): o is Extract<ItemOutcome, { kind: 'failed' }> => o.kind === 'failed') ?? []
  const waiting = job?.status === 'queued'
  const name = local?.name ?? entry?.filename

  return (
    <div className="flex min-h-[calc(100svh-56px)] flex-col">
      <Page className="flex-1">
        <PageHeader
          title="Upload a spreadsheet"
          description={`${name ? `${name} · ` : ''}${r ? rowsLabel(r.total_rows) : ''}`}
          actions={
            <Button variant="ghost" size="sm" asChild>
              <Link to="/imports/$importId" params={{ importId }} search={jobId ? { job: jobId } : {}}>
                Full upload report
              </Link>
            </Button>
          }
        />
        <Stepper steps={STEPS} current={2} className="mb-6" />

        {!done ? (
          <Banner tone={waiting ? 'neutral' : 'info'} role="status" className="mb-4" title={waiting ? 'Queued: processing starts soon' : 'Checking your rows…'}>
            {waiting
              ? 'The upload is accepted and will run when processing resumes. This page updates by itself.'
              : `${job?.progress_pct ?? 0}% done. Counts show once every row is checked.`}
            {waiting ? null : <ProgressBar value={(job?.progress_pct ?? 0) / 100} label="Upload progress" className="mt-2" />}
          </Banner>
        ) : job && (job.status === 'failed' || job.status === 'dead_letter' || job.status === 'cancelled') ? (
          <Banner tone="danger" role="alert" className="mb-4" title="The upload did not finish">
            {job.error?.errors?.[0]?.message ?? 'Open the full report for details.'}
          </Banner>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="bulk-counts">
          <Tile pending={!done} value={r?.imported ?? 0} caption="rows imported, ready for Kuinn" tone="success" />
          <Tile pending={!rowCounts} value={needValue} caption="need a fix" tone={needValue ? 'attention' : undefined} />
          <Tile pending={!rowCounts} value={failedRows.isError && !failedList ? '–' : duplicates} caption="repeat a SKU in the file" />
          {usedMap ? (
            <Tile pending={!done} value={usedColumns(usedMap.map, usedMap.answers)} caption="columns matched" tone="tint" />
          ) : local ? (
            <Tile pending={!done} value={local.analysis.columns.filter((c) => isUsedMatch(c.match, { sheetPhotos })).length} caption="columns matched by name" tone="tint" />
          ) : (
            <Tile pending={!done} value={r?.total_rows ?? 0} caption="rows in the file" tone="tint" />
          )}
        </div>

        <div className={cn('mt-4 grid items-start gap-4', local && 'lg:grid-cols-[1fr_1.25fr]')}>
          {local ? (
            <LaCard pad="none" className="overflow-hidden">
              <div className="p-4">
                <CardHead title="Column matching" sub={usedMap ? 'The columns as you confirmed them for this upload.' : undefined} />
              </div>
              {usedMap ? (
                <ColumnMapReview map={usedMap.map} answers={usedMap.answers} headers={local.analysis.columns.map((c) => c.raw)} readOnly />
              ) : (
                <ColumnTable analysis={local.analysis} sheetPhotos={sheetPhotos} />
              )}
            </LaCard>
          ) : null}
          <LaCard pad="none" className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 p-4">
              <CardHead title="Rows that need you" />
              <Button
                variant="secondary"
                size="sm"
                disabled={!failedRows.data?.rows.length}
                onClick={() => downloadErrorRows(`${name?.replace(/\.csv$/i, '') ?? 'import'}-error-rows.csv`, failedRows.data?.rows ?? [])}
              >
                <Icon name="download" size={16} />
                Error rows
              </Button>
            </div>
            {!done ? (
              <p className="border-t border-line px-4 py-6 text-small text-ink-2">Rows appear here once every row is checked.</p>
            ) : failedRows.isPending ? (
              <div className="flex flex-col gap-2 border-t border-line p-4">
                <Skeleton className="h-5 w-full" />
                <Skeleton className="h-5 w-3/4" />
              </div>
            ) : failedRows.error ? (
              <ErrorState error={failedRows.error} compact onRetry={() => void failedRows.refetch()} />
            ) : failedRows.data.rows.length === 0 ? (
              <p className="border-t border-line px-4 py-6 text-small text-ink-2">Every row was imported.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-small" aria-label="Rows that need you">
                  <thead>
                    <tr className="h-[38px] bg-sunken text-left text-caption font-bold text-ink-2">
                      <th className="w-14 px-4">Row</th>
                      <th className="px-2">SKU</th>
                      <th className="px-4">What is wrong</th>
                    </tr>
                  </thead>
                  <tbody>
                    {failedRows.data.rows.slice(0, 50).map((row) => (
                      <tr key={row.row_number} className="h-[46px] border-t border-line align-middle">
                        <td className="px-4 tabular-nums">{row.row_number}</td>
                        <td className="px-2">{row.sku ?? <span className="text-ink-3">No SKU</span>}</td>
                        <td className="px-4 text-ink">{rowProblems(row.errors).map((e) => plainRowError(e)).join(' ') || 'Not imported'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {failedRows.data.rows.length > 50 ? (
                  <p className="border-t border-line px-4 py-3 text-small text-ink-2">
                    {failedRows.data.rows.length - 50} more in the error rows file and the full report.
                  </p>
                ) : null}
              </div>
            )}
          </LaCard>
        </div>

        {done && importedRows.data && products.data ? (
          <NeedsPhotosCard products={sendable} photosWaiting={sheetPhotos ? photosWaiting : 0} />
        ) : null}

        {done && brandKnown && !runBatch ? <ListOnPicker foldRoadmap className="mt-6" value={listOn} onChange={setListOn} connected={connected} connectedUnknown={!!accountsError} aiPaused={aiPaused} /> : null}

        {runBatch ? (
          <BatchProgress
            key={runBatch}
            batchId={runBatch}
            onRetried={goToBatch}
            filename={`${name?.replace(/\.(csv|xlsx)$/i, '') ?? 'import'}-failed-rows.csv`}
          />
        ) : null}

        {importDraft.error ? (
          <div className="mt-4">
            <RunRefusal
              error={importDraft.error}
              title="No listing was started"
              nothingLeft="Nothing is left to write: every product of this file already has a listing there."
            />
          </div>
        ) : null}

        {results ? (
          <div className="mt-4 flex flex-col gap-3">
            {accepted ? (
              <Banner tone="success" role="status" title={`${accepted} ${accepted === 1 ? 'listing' : 'listings'} queued`}>
                {acceptedSummary(results ?? []) ?? 'Kuinn writes each listing.'} A person approves every one before it is sent.
              </Banner>
            ) : null}
            {failedSends.length ? (
              <Banner tone="danger" role="alert" title={`${failedSends.length} not started`}>
                {failedSends.slice(0, 5).map((f) => (
                  <p key={f.item.key} className="text-small">
                    {f.item.product.sku} on {f.item.marketplace === 'amazon' ? 'Amazon' : 'Flipkart'}: {f.message} {isPhotoClash(f.error) ? <GoToPhotos productId={f.item.product.id} /> : null}
                  </p>
                ))}
              </Banner>
            ) : null}
          </div>
        ) : null}
      </Page>
      <FooterBar
        status={
          runBatch
            ? runView?.done
              ? runView.outcome === 'stopped'
                ? 'Writing stopped before the end. The rest waits until someone starts it again.'
                : runView.failed > 0
                  ? runView.drafted > 0
                    ? 'Writing finished. Review the listings, or fix the failed rows and retry them.'
                    : 'Writing finished. No listings were written. Fix the failed rows and retry them.'
                  : runView.drafted > 0
                    ? 'Writing finished. Review the listings.'
                    : 'Writing finished. No listings were written.'
              : 'Writing runs on the server. You can leave this page; come back here to see where it is.'
            : done
            ? `${planProducts} ${planProducts === 1 ? 'product' : 'products'} ready for Kuinn to write${
                sendable.length > planProducts && listOn.length ? ` (${sendable.length - planProducts} already written there)` : ''
              }. Nothing goes to a marketplace until a person approves. ${rowsLabel(r?.failed ?? 0)} ${r?.failed === 1 ? 'waits' : 'wait'} for you.`
            : 'Kuinn can write the listings once every row is checked.'
        }
      >
        {results || runBatch ? (
          <Button asChild variant={runBatch ? 'secondary' : undefined} data-testid="bulk-open-products">
            <Link to="/products">Open products</Link>
          </Button>
        ) : (
          <Button variant="ghost" asChild>
            <Link to="/products">Cancel</Link>
          </Button>
        )}
        {results || runBatch ? null : !can('listing:generate') ? (
          <UnavailableButton reason="Your role can’t ask for a listing. An owner or operator can.">Write listings</UnavailableButton>
        ) : aiPaused ? (
          <UnavailableButton reason={AI_PAUSED_REASON} data-testid="bulk-send">Write listings</UnavailableButton>
        ) : (
          <Button
            className="min-w-44"
            disabled={!done || !brandKnown || plan.send.length === 0 || !!sending || importDraft.isPending}
            onClick={() => void send()}
            data-testid="bulk-send"
          >
            {sending || importDraft.isPending ? <Spinner data-icon="inline-start" aria-hidden /> : null}
            {sending
              ? `Starting listings ${sending.done}/${sending.total}…`
              : listOn.length === 0
                ? 'Choose where to list'
                : `Write listings for ${planProducts} ${planProducts === 1 ? 'product' : 'products'}`}
          </Button>
        )}
      </FooterBar>
    </div>
  )
}

export function BulkUpload({
  listOn,
  importId,
  jobId,
  batchId = null,
}: {
  /** The choice carried in `on`; null when none was made. */
  listOn: Marketplace[] | null
  importId: string | null
  jobId: string | null
  batchId?: string | null
}) {
  if (importId) return <CheckAndSend key={importId} importId={importId} jobId={jobId} batchId={batchId} listOn={listOn} />
  return <UploadSteps listOn={listOn} />
}
