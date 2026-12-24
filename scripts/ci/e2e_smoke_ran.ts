/**
 * Did the smoke run test what it is for? Playwright exits 0 when a test skips itself, so a green
 * run could hold no seller journey at all. e2e_smoke.sh runs this after a green `--grep @smoke` run:
 *
 *   node scripts/ci/e2e_smoke_ran.ts <results.json> <spec file that may skip>...
 *
 * It prints every skipped test with its reason, and exits 1 when a test outside the named files was
 * skipped, or when the run holds no journey test.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

type Note = { type: string; description?: string }
type Spec = { title: string; file: string; tests: { status: 'expected' | 'unexpected' | 'flaky' | 'skipped'; annotations: Note[] }[] }
type Suite = { specs?: Spec[]; suites?: Suite[] }

const JOURNEY = 'v2-journey.spec.ts'
const [results, ...maySkip] = process.argv.slice(2)
if (!results) throw new Error('usage: e2e_smoke_ran.ts <results.json> <spec file that may skip>...')

const specsOf = (s: Suite): Spec[] => [...(s.specs ?? []), ...(s.suites ?? []).flatMap(specsOf)]
const specs = specsOf(JSON.parse(readFileSync(results, 'utf8')) as Suite)
const fileOf = (s: Spec) => path.basename(s.file)
// On GitHub these lines are also shown on the pull request.
const say = (level: 'warning' | 'error', text: string) => console.log(process.env.GITHUB_ACTIONS ? `::${level} title=E2E smoke::${text}` : `e2e_smoke: ${level.toUpperCase()}: ${text}`)

let missing = 0
for (const spec of specs) {
  for (const test of spec.tests.filter((t) => t.status === 'skipped')) {
    const line = `${fileOf(spec)} "${spec.title}" did not run: ${test.annotations.find((a) => a.type === 'skip')?.description ?? 'no reason given'}`
    if (!maySkip.includes(fileOf(spec))) {
      missing++
      say('error', line)
    } else if (fileOf(spec) === JOURNEY) say('warning', line)
    else console.log(`e2e_smoke: ${line}`)
  }
}
if (!specs.some((s) => fileOf(s) === JOURNEY)) {
  missing++
  say('error', `no test of ${JOURNEY} is in the run`)
}
process.exitCode = missing ? 1 : 0
